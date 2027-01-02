use crate::audio::{self, AudioDevice};
use crate::capture::{
    self, CaptureCapabilities, CaptureSource, CursorTelemetryPoint, RecordingConfig,
    RecordingStatus,
};
use crate::error::AppError;
use crate::hyprland::CursorPosition;
use crate::media::AudioWarning;
use crate::runtime::recovery::{self, RecoveryCandidate};
use crate::runtime::{
    self, MediaStore, RecordingArtifact, RecordingSession, RuntimeCapabilities, SessionManifest,
    SessionState, VideoValidation, MANIFEST_SCHEMA_VERSION,
};
use crate::screenshot;
use crate::screenshot_clipboard::{self, ClipboardUpdate};
use crate::state::{AppState, ExportStreamSession, RecordingSessionData};
use crate::wallpaper_backup::keep_original_with_removed_wallpaper;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

const PROJECT_FILE_EXTENSION: &str = "project";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrentVideoPath {
    pub success: bool,
    pub path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrentRecordingSession {
    pub success: bool,
    pub session: Option<RecordingSessionData>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioFallbackPaths {
    pub success: bool,
    pub paths: Vec<String>,
    pub start_delay_ms_by_path: std::collections::HashMap<String, u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMediaUrl {
    pub success: bool,
    pub url: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorTelemetry {
    pub success: bool,
    pub samples: Vec<CursorTelemetryPoint>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {
    pub success: bool,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub canceled: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportStreamOpenResult {
    pub success: bool,
    pub stream_id: Option<String>,
    pub temp_path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportStreamWriteResult {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportStreamCloseResult {
    pub success: bool,
    pub temp_path: Option<String>,
    pub bytes_written: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportTempDiscardResult {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptionSidecarCue {
    pub start_ms: f64,
    pub end_ms: f64,
    pub text: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptionSidecarPayload {
    pub format: String,
    pub cues: Vec<CaptionSidecarCue>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinalizeExportPayload {
    pub temp_path: String,
    pub file_name: String,
    pub output_path: Option<String>,
    pub caption_sidecar: Option<CaptionSidecarPayload>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFileResult {
    pub success: bool,
    pub path: Option<String>,
    pub project: Option<Value>,
    pub project_id: Option<String>,
    pub canceled: bool,
    pub message: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectLibrary {
    pub success: bool,
    pub projects_dir: String,
    pub entries: Vec<ProjectLibraryEntry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectLibraryEntry {
    pub path: String,
    pub name: String,
    pub updated_at: u128,
    pub thumbnail_path: Option<String>,
    pub is_current: bool,
    pub is_in_projects_directory: bool,
}

#[tauri::command]
pub fn get_platform() -> &'static str {
    "linux"
}

#[tauri::command]
pub fn focus_hyprland_window() -> Result<(), AppError> {
    crate::hyprland::focus_window_for_current_process()
}

#[tauri::command]
pub fn get_capture_capabilities() -> CaptureCapabilities {
    AppState::capabilities()
}

#[tauri::command]
pub fn get_runtime_capabilities() -> RuntimeCapabilities {
    runtime::capabilities::detect()
}

#[tauri::command]
pub fn get_recordings_directory() -> Result<String, AppError> {
    capture::recording_directory(None).map(|path| path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn get_local_media_url(
    path: String,
    state: tauri::State<'_, AppState>,
) -> Result<LocalMediaUrl, AppError> {
    let url = state
        .media_server
        .url_for(&path)
        .map_err(|error| AppError::Storage(format!("could not create local media URL: {error}")))?;
    Ok(LocalMediaUrl { success: true, url })
}

#[tauri::command]
pub fn list_audio_devices() -> Result<Vec<AudioDevice>, AppError> {
    audio::list_audio_devices()
}

#[tauri::command]
pub fn get_recording_status(state: tauri::State<'_, AppState>) -> Option<RecordingStatus> {
    state
        .recording
        .lock()
        .ok()
        .and_then(|recording| recording.as_ref().map(|session| session.status()))
        .or_else(|| {
            state
                .stopping_status
                .lock()
                .ok()
                .and_then(|status| status.clone())
        })
}

#[tauri::command]
pub fn take_pending_recording_toggles(state: tauri::State<'_, AppState>) -> u32 {
    state
        .pending_recording_toggles
        .swap(0, std::sync::atomic::Ordering::AcqRel)
}

#[tauri::command]
pub fn set_tray_recording_status(
    app: tauri::AppHandle,
    recording: bool,
    busy: bool,
    finalizing: bool,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        crate::tray::set_recording_status(&app, recording, busy, finalizing)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, recording, busy, finalizing);
        Ok(())
    }
}

#[tauri::command]
pub async fn start_recording(
    state: tauri::State<'_, AppState>,
    config: RecordingConfig,
) -> Result<RecordingStatus, AppError> {
    state.begin_start()?;
    // Perform the portal handshake before committing the state transition. This
    // ensures a denied picker never leaves the application in "recording" state.
    let portal_capture = match capture::negotiate_portal(&config).await {
        Ok(portal_capture) => portal_capture,
        Err(error) => {
            let _ = state.abort_start();
            return Err(error);
        }
    };
    state.start_session(config, portal_capture)
}

#[tauri::command]
pub async fn start_runtime_recording(
    state: tauri::State<'_, AppState>,
    config: RecordingConfig,
) -> Result<RecordingSession, AppError> {
    state.begin_start()?;
    let portal_capture = match capture::negotiate_portal(&config).await {
        Ok(portal_capture) => portal_capture,
        Err(error) => {
            let _ = state.abort_start();
            return Err(error);
        }
    };
    state.start_session(config, portal_capture)?;
    state.runtime_session()
}

#[tauri::command]
pub fn get_audio_warnings(state: tauri::State<'_, AppState>) -> Option<Vec<AudioWarning>> {
    state.audio_warnings()
}

#[tauri::command]
pub fn pause_recording(state: tauri::State<'_, AppState>) -> Result<RecordingStatus, AppError> {
    state.pause_session(None)
}

#[tauri::command]
pub fn resume_recording(state: tauri::State<'_, AppState>) -> Result<RecordingStatus, AppError> {
    state.resume_session(None)
}

#[tauri::command]
pub fn pause_runtime_recording(
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<RecordingSession, AppError> {
    state.ensure_session_id(&session_id)?;
    state.pause_session(Some(&session_id))?;
    state.runtime_session()
}

#[tauri::command]
pub fn resume_runtime_recording(
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<RecordingSession, AppError> {
    state.ensure_session_id(&session_id)?;
    state.resume_session(Some(&session_id))?;
    state.runtime_session()
}

#[tauri::command]
pub fn stop_recording(state: tauri::State<'_, AppState>) -> Result<RecordingStatus, AppError> {
    state.stop_session()
}

#[tauri::command]
pub fn stop_runtime_recording(
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<RecordingArtifact, AppError> {
    state.ensure_session_id(&session_id)?;
    match state.stop_session_with_artifact() {
        Ok((_, artifact)) => Ok(artifact),
        Err(_error) if state.is_stopping(&session_id)? => state.wait_for_artifact(&session_id),
        Err(AppError::InvalidState(_)) | Err(AppError::NoActiveRecording) => state
            .last_artifact()?
            .filter(|artifact| artifact.session_id == session_id)
            .ok_or(AppError::NoActiveRecording),
        Err(error) => Err(error),
    }
}

#[tauri::command]
pub fn release_failed_recording(
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<Option<RecordingArtifact>, AppError> {
    state.release_failed_session(&session_id)
}

#[tauri::command]
pub fn get_log_file_path() -> Option<String> {
    crate::logging::log_file_path().map(|path| path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn cancel_recording(state: tauri::State<'_, AppState>) -> Result<(), AppError> {
    state.cancel_session()
}

#[tauri::command]
pub fn cancel_runtime_recording(
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<(), AppError> {
    state.ensure_session_id(&session_id)?;
    state.cancel_session()
}

#[tauri::command]
pub fn get_runtime_recording_session(
    state: tauri::State<'_, AppState>,
) -> Result<RecordingSession, AppError> {
    state.runtime_session()
}

#[tauri::command]
pub fn scan_recording_recovery() -> Result<Vec<RecoveryCandidate>, AppError> {
    let root = capture::recording_directory(None)?;
    recovery::scan(&root)
}

#[tauri::command]
pub fn recover_recording(session_id: String) -> Result<RecordingArtifact, AppError> {
    let root = capture::recording_directory(None)?;
    let store = MediaStore::new(&root)?;
    let paths = store.existing_session_paths(&session_id)?;
    let mut manifest: SessionManifest = serde_json::from_slice(&fs::read(&paths.manifest)?)
        .map_err(|error| AppError::Storage(format!("invalid recovery manifest: {error}")))?;
    if manifest.session_id != session_id {
        return Err(AppError::RecoveryRequired(
            "recovery manifest does not match the requested session".to_owned(),
        ));
    }
    if manifest.schema_version != MANIFEST_SCHEMA_VERSION {
        return Err(AppError::RecoveryRequired(
            "recovery manifest schema version is not supported".to_owned(),
        ));
    }
    if manifest.state.is_final() {
        return Err(AppError::RecoveryRequired(
            "the recording session is already in a final state".to_owned(),
        ));
    }
    if !paths.video_final.is_file() {
        store.validate_video(&paths.video_temp)?;
        store.promote_video(&paths)?;
    } else {
        store.validate_video(&paths.video_final)?;
    }
    manifest.state = SessionState::Completed;
    manifest.finished_at = Some(unix_time_ms().to_string());
    manifest.artifacts.video = Some("capture.mp4".to_owned());
    manifest.diagnostics.push(MediaStore::diagnostic(
        "recovered",
        "Recording artifact recovered after an interrupted session.",
    ));
    store.write_manifest(&paths, &manifest)?;
    Ok(store.artifact_from_paths(
        &session_id,
        &paths,
        Some(&paths.microphone),
        Some(&paths.system_audio),
    ))
}

#[tauri::command]
pub fn discard_recording_recovery(session_id: String) -> Result<(), AppError> {
    let root = capture::recording_directory(None)?;
    let store = MediaStore::new(&root)?;
    let paths = store.existing_session_paths(&session_id)?;
    if paths.root.exists() {
        fs::remove_dir_all(paths.root).map_err(|error| AppError::Storage(error.to_string()))?;
    }
    Ok(())
}

#[tauri::command]
pub fn validate_recording_artifact(video_path: String) -> Result<VideoValidation, AppError> {
    let path = PathBuf::from(video_path);
    let root = path.parent().unwrap_or_else(|| Path::new("."));
    MediaStore::new(root)?.validate_video(&path)
}

#[tauri::command]
pub fn open_editor_window(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    artifact: Option<RecordingArtifact>,
) -> Result<(), AppError> {
    if let Some(artifact) = artifact {
        if !Path::new(&artifact.video_path).is_file() {
            return Err(AppError::ArtifactInvalid(
                "the completed recording file is no longer available".to_owned(),
            ));
        }
        if !Path::new(&artifact.manifest_path).is_file() {
            return Err(AppError::RecoveryRequired(
                "the recording manifest is no longer available".to_owned(),
            ));
        }
        state.set_current_project_path(None)?;
        state.set_current_session(RecordingSessionData {
            video_path: artifact.video_path,
            webcam_path: artifact.webcam_path,
            time_offset_ms: artifact.webcam_time_offset_ms,
            hide_overlay_cursor_by_default: None,
            show_overlay_cursor_by_default: None,
        })?;
    }

    let (window, existing_editor) = if let Some(window) = app.get_webview_window("editor") {
        (window, true)
    } else {
        tauri::WebviewWindowBuilder::new(
            &app,
            "editor",
            tauri::WebviewUrl::App("index.html?windowType=editor".into()),
        )
        .title("Waylo Editor")
        .inner_size(1440.0, 900.0)
        .min_inner_size(960.0, 640.0)
        .resizable(true)
        .decorations(true)
        .transparent(false)
        .always_on_top(false)
        .visible(true)
        .build()
        .map(|window| (window, false))
        .map_err(|error| AppError::Window(error.to_string()))?
    };
    if existing_editor {
        window
            .eval("window.location.reload()")
            .map_err(|error| AppError::Window(error.to_string()))?;
    }
    window
        .show()
        .map_err(|error| AppError::Window(error.to_string()))?;
    window
        .set_focus()
        .map_err(|error| AppError::Window(error.to_string()))?;
    Ok(())
}

#[tauri::command]
pub fn set_current_video_path(
    state: tauri::State<'_, AppState>,
    path: String,
    preserve_project_path: Option<bool>,
) -> Result<(), AppError> {
    if !preserve_project_path.unwrap_or(false) {
        state.set_current_project_path(None)?;
    }
    state.set_current_session(RecordingSessionData {
        video_path: path,
        webcam_path: None,
        time_offset_ms: None,
        hide_overlay_cursor_by_default: None,
        show_overlay_cursor_by_default: None,
    })
}

#[tauri::command]
pub fn get_current_video_path(
    state: tauri::State<'_, AppState>,
) -> Result<CurrentVideoPath, AppError> {
    Ok(CurrentVideoPath {
        success: true,
        path: state.current_session()?.map(|session| session.video_path),
    })
}

#[tauri::command]
pub fn get_current_project_path(
    state: tauri::State<'_, AppState>,
) -> Result<Option<String>, AppError> {
    state.current_project_path()
}

#[tauri::command]
pub fn set_current_recording_session(
    state: tauri::State<'_, AppState>,
    session: RecordingSessionData,
    preserve_project_path: Option<bool>,
) -> Result<(), AppError> {
    if !preserve_project_path.unwrap_or(false) {
        state.set_current_project_path(None)?;
    }
    state.set_current_session(session)
}

#[tauri::command]
pub fn get_current_recording_session(
    state: tauri::State<'_, AppState>,
) -> Result<CurrentRecordingSession, AppError> {
    Ok(CurrentRecordingSession {
        success: true,
        session: state.current_session()?,
    })
}

#[tauri::command]
pub fn get_video_audio_fallback_paths(video_path: String) -> Result<AudioFallbackPaths, AppError> {
    let video_path = PathBuf::from(video_path);
    let Some(stem) = video_path.file_stem().and_then(|value| value.to_str()) else {
        return Ok(AudioFallbackPaths {
            success: true,
            paths: Vec::new(),
            start_delay_ms_by_path: Default::default(),
        });
    };
    let parent = video_path.parent().unwrap_or_else(|| Path::new("."));
    let paths = [
        parent.join(format!("{stem}.system.wav")),
        parent.join(format!("{stem}.mic.wav")),
        parent.join("system-audio.wav"),
        parent.join("microphone.wav"),
    ]
    .into_iter()
    .filter(|path| path.is_file())
    .map(|path| path.to_string_lossy().into_owned())
    .collect();
    Ok(AudioFallbackPaths {
        success: true,
        paths,
        start_delay_ms_by_path: Default::default(),
    })
}

#[tauri::command]
pub fn delete_recording_file(path: String) -> Result<(), AppError> {
    let path = PathBuf::from(path);
    if path.is_file() {
        fs::remove_file(path)?;
    }
    Ok(())
}

#[tauri::command]
pub fn select_region() -> Result<CaptureSource, AppError> {
    let output = std::process::Command::new("slurp")
        .args(["-f", "%x,%y,%w,%h"])
        .output()
        .map_err(|error| AppError::Capture(format!("could not start slurp: {error}")))?;
    if !output.status.success() {
        return Err(AppError::Capture(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ));
    }
    let values = String::from_utf8_lossy(&output.stdout)
        .trim()
        .split(',')
        .map(str::parse::<i32>)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| AppError::Capture("slurp returned an invalid region".to_owned()))?;
    if values.len() != 4 || values[2] <= 0 || values[3] <= 0 {
        return Err(AppError::Capture(
            "slurp returned an invalid region".to_owned(),
        ));
    }
    Ok(CaptureSource::Region {
        x: values[0],
        y: values[1],
        width: values[2] as u32,
        height: values[3] as u32,
    })
}

#[tauri::command]
pub async fn get_cursor_telemetry(video_path: String) -> Result<CursorTelemetry, AppError> {
    let video_path = PathBuf::from(video_path);
    let adjacent_path = video_path.parent().map(|parent| parent.join("cursor.json"));
    let path = adjacent_path
        .filter(|path| path.is_file())
        .unwrap_or_else(|| video_path.with_extension("cursor.json"));
    if !path.is_file() {
        return Ok(CursorTelemetry {
            success: true,
            samples: Vec::new(),
        });
    }
    let data = fs::read(path)?;
    let samples = serde_json::from_slice(&data)
        .map_err(|error| AppError::Capture(format!("invalid cursor telemetry: {error}")))?;
    Ok(CursorTelemetry {
        success: true,
        samples,
    })
}

#[tauri::command]
pub async fn save_project_file(
    state: tauri::State<'_, AppState>,
    mut project: Value,
    suggested_name: Option<String>,
    existing_project_path: Option<String>,
) -> Result<ProjectFileResult, AppError> {
    let path = existing_project_path
        .filter(|path| !path.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or(projects_directory()?.join(project_file_name(
            suggested_name.as_deref().unwrap_or("project"),
        )?));
    save_project_to_path(&state, &mut project, path)
}

#[tauri::command]
pub async fn save_project_file_named(
    state: tauri::State<'_, AppState>,
    mut project: Value,
    project_name: String,
    mode: Option<String>,
) -> Result<ProjectFileResult, AppError> {
    let mut path = projects_directory()?.join(project_file_name(&project_name)?);
    if mode.as_deref() == Some("copy") && path.exists() {
        let base = path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("project");
        let mut index = 2;
        loop {
            let candidate =
                projects_directory()?.join(format!("{base}-{index}.{PROJECT_FILE_EXTENSION}"));
            if !candidate.exists() {
                path = candidate;
                break;
            }
            index += 1;
        }
    }
    save_project_to_path(&state, &mut project, path)
}

#[tauri::command]
pub async fn load_current_project_file(
    state: tauri::State<'_, AppState>,
) -> Result<ProjectFileResult, AppError> {
    if let Some(path) = state.current_project_path()? {
        let candidate = PathBuf::from(&path);
        if candidate.is_file() {
            return load_project_from_path(&state, candidate);
        }
    }
    if let Some(session) = state.current_session()? {
        if let Some(auto_path) = find_autosaved_project_for_video(&session.video_path) {
            return load_project_from_path(&state, auto_path);
        }
    }
    Ok(canceled_project_result())
}

fn find_autosaved_project_for_video(video_path: &str) -> Option<PathBuf> {
    let video = Path::new(video_path);
    if let Some(parent) = video.parent() {
        let sidecar = parent.join(format!("project.{PROJECT_FILE_EXTENSION}"));
        if sidecar.is_file() {
            return Some(sidecar);
        }
    }
    let stem = video.file_stem().and_then(|s| s.to_str())?;
    let parent_name = video
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str());
    let projects_dir = projects_directory().ok()?;
    for candidate_stem in [parent_name, Some(stem)].into_iter().flatten() {
        let candidate = projects_dir.join(format!("{candidate_stem}.{PROJECT_FILE_EXTENSION}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

#[tauri::command]
pub async fn open_project_file_at_path(
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<ProjectFileResult, AppError> {
    load_project_from_path(&state, PathBuf::from(path))
}

#[tauri::command]
pub async fn list_project_files(
    state: tauri::State<'_, AppState>,
) -> Result<ProjectLibrary, AppError> {
    let projects_dir = projects_directory()?;
    fs::create_dir_all(&projects_dir)?;
    let current = state.current_project_path()?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&projects_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !has_project_file_extension(&path) {
            continue;
        }
        let metadata = entry.metadata()?;
        let updated_at = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis())
            .unwrap_or_default();
        entries.push(ProjectLibraryEntry {
            path: path.to_string_lossy().into_owned(),
            name: path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("project")
                .to_owned(),
            updated_at,
            thumbnail_path: None,
            is_current: current.as_deref() == path.to_str(),
            is_in_projects_directory: true,
        });
    }
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.updated_at));
    Ok(ProjectLibrary {
        success: true,
        projects_dir: projects_dir.to_string_lossy().into_owned(),
        entries,
    })
}

fn projects_directory() -> Result<PathBuf, AppError> {
    Ok(capture::recording_directory(None)?.join("Projects"))
}

fn project_file_name(name: &str) -> Result<String, AppError> {
    let trimmed = name.trim();
    let suffix = format!(".{PROJECT_FILE_EXTENSION}");
    let without_extension = if trimmed.len() >= suffix.len()
        && trimmed[trimmed.len() - suffix.len()..].eq_ignore_ascii_case(&suffix)
    {
        &trimmed[..trimmed.len() - suffix.len()]
    } else {
        trimmed
    };
    let safe = safe_file_name(without_extension)?;
    if safe.is_empty() {
        return Err(AppError::InvalidState("project name is empty".to_owned()));
    }
    Ok(format!("{safe}.{PROJECT_FILE_EXTENSION}"))
}

fn save_project_to_path(
    state: &AppState,
    project: &mut Value,
    path: PathBuf,
) -> Result<ProjectFileResult, AppError> {
    if !has_project_file_extension(&path) {
        return Err(AppError::InvalidState(format!(
            "project path must end in .{PROJECT_FILE_EXTENSION}"
        )));
    }
    let object = project
        .as_object_mut()
        .ok_or_else(|| AppError::InvalidState("project data must be an object".to_owned()))?;
    let project_id = object
        .get("projectId")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| format!("project-{}", unix_time_ms()));
    object.insert("projectId".to_owned(), Value::String(project_id.clone()));
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let serialized = serde_json::to_vec_pretty(project)
        .map_err(|error| AppError::InvalidState(format!("could not serialize project: {error}")))?;
    let temporary = path.with_file_name(format!(
        ".{}.tmp-{}",
        path.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("project"),
        std::process::id()
    ));
    keep_original_with_removed_wallpaper(&path)?;
    if let Err(error) =
        fs::write(&temporary, &serialized).and_then(|()| fs::rename(&temporary, &path))
    {
        // A partial file would keep taking space on a full disk.
        let _ = fs::remove_file(&temporary);
        return Err(error.into());
    }
    if let Some(video_path) = project.get("videoPath").and_then(Value::as_str) {
        if let Some(video_parent) = Path::new(video_path).parent() {
            if video_parent.is_dir() {
                let sidecar = video_parent.join(format!("project.{PROJECT_FILE_EXTENSION}"));
                if sidecar != path {
                    let sidecar_tmp = sidecar.with_file_name(format!(
                        ".project.{PROJECT_FILE_EXTENSION}.tmp-{}",
                        std::process::id()
                    ));
                    if keep_original_with_removed_wallpaper(&sidecar).is_ok()
                        && fs::write(&sidecar_tmp, &serialized).is_ok()
                    {
                        let _ = fs::rename(&sidecar_tmp, &sidecar);
                    }
                }
            }
        }
    }
    let path_string = path.to_string_lossy().into_owned();
    state.set_current_project_path(Some(path_string.clone()))?;
    Ok(ProjectFileResult {
        success: true,
        path: Some(path_string),
        project: Some(project.clone()),
        project_id: Some(project_id),
        canceled: false,
        message: None,
    })
}

fn load_project_from_path(state: &AppState, path: PathBuf) -> Result<ProjectFileResult, AppError> {
    if !has_project_file_extension(&path) {
        return Err(AppError::InvalidState(format!(
            "project path must end in .{PROJECT_FILE_EXTENSION}"
        )));
    }
    let data = fs::read(&path)?;
    let project: Value = serde_json::from_slice(&data).map_err(|error| {
        AppError::InvalidState(format!("invalid .{PROJECT_FILE_EXTENSION} file: {error}"))
    })?;
    let project_id = project
        .get("projectId")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let path_string = path.to_string_lossy().into_owned();
    state.set_current_project_path(Some(path_string.clone()))?;
    Ok(ProjectFileResult {
        success: true,
        path: Some(path_string),
        project: Some(project),
        project_id,
        canceled: false,
        message: None,
    })
}

fn has_project_file_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case(PROJECT_FILE_EXTENSION))
}

fn canceled_project_result() -> ProjectFileResult {
    ProjectFileResult {
        success: false,
        path: None,
        project: None,
        project_id: None,
        canceled: false,
        message: None,
    }
}

fn unix_time_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn next_export_stream_id() -> String {
    static STREAM_COUNTER: AtomicU64 = AtomicU64::new(0);
    let count = STREAM_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!(
        "waylo-export-stream-{}-{}-{}",
        std::process::id(),
        unix_time_ms(),
        count
    )
}

fn validate_export_extension(extension: &str) -> Result<&str, AppError> {
    if extension.is_empty()
        || extension.len() > 8
        || !extension
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
    {
        return Err(AppError::InvalidConfig(format!(
            "invalid export stream extension: {extension}"
        )));
    }
    Ok(extension)
}

fn export_temp_directory() -> Result<PathBuf, AppError> {
    let dir = capture::recording_directory(None)?.join(".export-tmp");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn format_caption_timestamp(total_ms: f64, decimal_separator: char) -> String {
    let ms = total_ms.max(0.0).round() as u64;
    let hours = ms / 3_600_000;
    let minutes = (ms % 3_600_000) / 60_000;
    let seconds = (ms % 60_000) / 1000;
    let millis = ms % 1000;
    format!(
        "{hours:02}:{minutes:02}:{seconds:02}{decimal_separator}{millis:03}"
    )
}

fn write_caption_sidecars_best_effort(video_path: &Path, payload: Option<&CaptionSidecarPayload>) {
    let Some(payload) = payload else {
        return;
    };
    let valid_cues: Vec<&CaptionSidecarCue> = payload
        .cues
        .iter()
        .filter(|cue| {
            cue.start_ms.is_finite()
                && cue.end_ms.is_finite()
                && cue.end_ms > cue.start_ms
                && !cue.text.trim().is_empty()
        })
        .collect();
    if valid_cues.is_empty() {
        return;
    }
    let Some(stem) = video_path.file_stem().and_then(|s| s.to_str()) else {
        return;
    };
    let parent = video_path.parent().unwrap_or_else(|| Path::new("."));

    if payload.format == "srt" || payload.format == "both" {
        let srt = valid_cues
            .iter()
            .enumerate()
            .map(|(idx, cue)| {
                format!(
                    "{}\n{} --> {}\n{}",
                    idx + 1,
                    format_caption_timestamp(cue.start_ms, ','),
                    format_caption_timestamp(cue.end_ms, ','),
                    cue.text.replace("\r\n", "\n").trim()
                )
            })
            .collect::<Vec<_>>()
            .join("\n\n");
        let _ = fs::write(parent.join(format!("{stem}.srt")), srt);
    }

    if payload.format == "vtt" || payload.format == "both" {
        let body = valid_cues
            .iter()
            .map(|cue| {
                format!(
                    "{} --> {}\n{}",
                    format_caption_timestamp(cue.start_ms, '.'),
                    format_caption_timestamp(cue.end_ms, '.'),
                    cue.text.replace("\r\n", "\n").trim()
                )
            })
            .collect::<Vec<_>>()
            .join("\n\n");
        let _ = fs::write(parent.join(format!("{stem}.vtt")), format!("WEBVTT\n\n{body}"));
    }
}

fn move_file_across_filesystems(source: &Path, destination: &Path) -> Result<(), AppError> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)?;
    }
    match fs::rename(source, destination) {
        Ok(()) => Ok(()),
        Err(_) => {
            fs::copy(source, destination)?;
            let _ = fs::remove_file(source);
            Ok(())
        }
    }
}

#[tauri::command]
pub fn open_export_stream(
    state: tauri::State<'_, AppState>,
    extension: Option<String>,
) -> Result<ExportStreamOpenResult, AppError> {
    let ext = extension.unwrap_or_else(|| "mp4".to_owned());
    if let Err(error) = validate_export_extension(&ext) {
        return Ok(ExportStreamOpenResult {
            success: false,
            stream_id: None,
            temp_path: None,
            error: Some(error.to_string()),
        });
    }
    let stream_id = next_export_stream_id();
    let temp_dir = match export_temp_directory() {
        Ok(dir) => dir,
        Err(error) => {
            return Ok(ExportStreamOpenResult {
                success: false,
                stream_id: None,
                temp_path: None,
                error: Some(error.to_string()),
            });
        }
    };
    let temp_path = temp_dir.join(format!("{stream_id}.{ext}.part"));
    let file = match OpenOptions::new()
        .create_new(true)
        .write(true)
        .read(true)
        .open(&temp_path)
    {
        Ok(file) => file,
        Err(error) => {
            return Ok(ExportStreamOpenResult {
                success: false,
                stream_id: None,
                temp_path: None,
                error: Some(error.to_string()),
            });
        }
    };
    let temp_path_str = temp_path.to_string_lossy().into_owned();
    if let Ok(mut owned) = state.owned_export_paths.lock() {
        owned.insert(temp_path.clone());
    }
    if let Ok(mut streams) = state.export_streams.lock() {
        streams.insert(
            stream_id.clone(),
            ExportStreamSession {
                temp_path,
                file,
                highest_watermark: 0,
                aborted: false,
            },
        );
    }
    Ok(ExportStreamOpenResult {
        success: true,
        stream_id: Some(stream_id),
        temp_path: Some(temp_path_str),
        error: None,
    })
}

#[tauri::command]
pub async fn write_export_stream_chunk(
    state: tauri::State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<ExportStreamWriteResult, AppError> {
    let bytes = raw_binary_body(&request)?;
    let stream_id = request_header(&request, "x-waylo-stream-id")?;
    let position: u64 = request_header(&request, "x-waylo-position")?
        .parse()
        .map_err(|_| AppError::InvalidConfig("invalid stream position header".into()))?;
    let streams = state.export_streams.clone();
    run_blocking(move || {
        let mut guard = streams
            .lock()
            .map_err(|_| AppError::InvalidState("export streams lock poisoned".into()))?;
        let Some(session) = guard.get_mut(&stream_id) else {
            return Ok(ExportStreamWriteResult {
                success: false,
                error: Some(format!("Export stream not found: {stream_id}")),
            });
        };
        if session.aborted {
            return Ok(ExportStreamWriteResult {
                success: false,
                error: Some("Export stream was aborted".into()),
            });
        }
        session.file.seek(SeekFrom::Start(position))?;
        session.file.write_all(&bytes)?;
        let end = position.saturating_add(bytes.len() as u64);
        if end > session.highest_watermark {
            session.highest_watermark = end;
        }
        Ok(ExportStreamWriteResult {
            success: true,
            error: None,
        })
    })
    .await
}

#[tauri::command]
pub async fn close_export_stream(
    state: tauri::State<'_, AppState>,
    stream_id: String,
    abort: Option<bool>,
) -> Result<ExportStreamCloseResult, AppError> {
    let streams = state.export_streams.clone();
    let owned_paths = state.owned_export_paths.clone();
    let should_abort = abort.unwrap_or(false);
    run_blocking(move || {
        let session = {
            let mut guard = streams
                .lock()
                .map_err(|_| AppError::InvalidState("export streams lock poisoned".into()))?;
            guard.remove(&stream_id)
        };
        let Some(mut session) = session else {
            return Ok(ExportStreamCloseResult {
                success: false,
                temp_path: None,
                bytes_written: None,
                error: Some(format!("Export stream not found: {stream_id}")),
            });
        };
        if should_abort {
            session.aborted = true;
            if let Ok(mut owned) = owned_paths.lock() {
                owned.remove(&session.temp_path);
            }
            let _ = fs::remove_file(&session.temp_path);
            return Ok(ExportStreamCloseResult {
                success: true,
                temp_path: None,
                bytes_written: Some(0),
                error: None,
            });
        }
        let _ = session.file.flush();
        let _ = session.file.sync_data();
        Ok(ExportStreamCloseResult {
            success: true,
            temp_path: Some(session.temp_path.to_string_lossy().into_owned()),
            bytes_written: Some(session.highest_watermark),
            error: None,
        })
    })
    .await
}

#[tauri::command]
pub async fn finalize_exported_video(
    state: tauri::State<'_, AppState>,
    payload: FinalizeExportPayload,
) -> Result<SavedFile, AppError> {
    let owned_paths = state.owned_export_paths.clone();
    run_blocking(move || {
        let temp_path = PathBuf::from(&payload.temp_path);
        let is_owned = owned_paths
            .lock()
            .map(|owned| owned.contains(&temp_path))
            .unwrap_or(false);
        if !is_owned {
            return Err(AppError::InvalidState(
                "temp path is not an app-managed export temp".to_owned(),
            ));
        }
        if !temp_path.is_file() {
            return Err(AppError::InvalidState(format!(
                "exported video temp file is missing: {}",
                payload.temp_path
            )));
        }
        let target_path = if let Some(output_path) = payload
            .output_path
            .as_deref()
            .filter(|value| !value.trim().is_empty())
        {
            PathBuf::from(output_path)
        } else {
            let directory = capture::recording_directory(None)?;
            directory.join(safe_file_name(&payload.file_name)?)
        };
        move_file_across_filesystems(&temp_path, &target_path)?;
        if let Ok(mut owned) = owned_paths.lock() {
            owned.remove(&temp_path);
        }
        write_caption_sidecars_best_effort(&target_path, payload.caption_sidecar.as_ref());
        Ok(SavedFile {
            success: true,
            path: target_path.to_string_lossy().into_owned(),
            message: Some("Video exported successfully".to_owned()),
            canceled: Some(false),
        })
    })
    .await
}

#[tauri::command]
pub async fn discard_exported_temp(
    state: tauri::State<'_, AppState>,
    temp_path: String,
) -> Result<ExportTempDiscardResult, AppError> {
    let owned_paths = state.owned_export_paths.clone();
    run_blocking(move || {
        let candidate = PathBuf::from(&temp_path);
        let is_owned = owned_paths
            .lock()
            .map(| mut owned| owned.remove(&candidate))
            .unwrap_or(false);
        if is_owned && candidate.is_file() {
            let _ = fs::remove_file(&candidate);
        }
        Ok(ExportTempDiscardResult {
            success: true,
            error: None,
        })
    })
    .await
}

#[tauri::command]
pub async fn save_exported_video(request: tauri::ipc::Request<'_>) -> Result<SavedFile, AppError> {
    let bytes = raw_binary_body(&request)?;
    let file_name = request_header(&request, "x-waylo-file-name")?;
    let sidecar = request_header(&request, "x-waylo-caption-sidecar")
        .ok()
        .and_then(|raw| serde_json::from_str::<CaptionSidecarPayload>(&raw).ok());
    run_blocking(move || {
        let directory = capture::recording_directory(None)?;
        let path = directory.join(safe_file_name(&file_name)?);
        fs::create_dir_all(&directory)?;
        fs::write(&path, bytes)?;
        write_caption_sidecars_best_effort(&path, sidecar.as_ref());
        Ok(SavedFile {
            success: true,
            path: path.to_string_lossy().into_owned(),
            message: Some("Video exported successfully".to_owned()),
            canceled: Some(false),
        })
    })
    .await
}

#[tauri::command]
pub async fn write_exported_video_to_path(
    request: tauri::ipc::Request<'_>,
) -> Result<SavedFile, AppError> {
    let bytes = raw_binary_body(&request)?;
    let path = PathBuf::from(request_header(&request, "x-waylo-path")?);
    let sidecar = request_header(&request, "x-waylo-caption-sidecar")
        .ok()
        .and_then(|raw| serde_json::from_str::<CaptionSidecarPayload>(&raw).ok());
    run_blocking(move || {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&path, bytes)?;
        write_caption_sidecars_best_effort(&path, sidecar.as_ref());
        Ok(SavedFile {
            success: true,
            path: path.to_string_lossy().into_owned(),
            message: Some("Video exported successfully".to_owned()),
            canceled: Some(false),
        })
    })
    .await
}

fn safe_file_name(file_name: &str) -> Result<&str, AppError> {
    let path = Path::new(file_name);
    if path.file_name().and_then(|name| name.to_str()) != Some(file_name) || file_name.is_empty() {
        return Err(AppError::InvalidState(
            "invalid output file name".to_owned(),
        ));
    }
    Ok(file_name)
}

#[tauri::command]
pub fn sample_hyprland_cursor() -> Result<CursorPosition, AppError> {
    crate::hyprland::sample_cursor()
}

async fn run_blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| AppError::Io(error.to_string()))?
}

fn raw_binary_body(request: &tauri::ipc::Request<'_>) -> Result<Vec<u8>, AppError> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err(AppError::InvalidConfig("expected raw binary bytes".into())),
    }
}

fn raw_png_body(request: &tauri::ipc::Request<'_>) -> Result<Vec<u8>, AppError> {
    raw_binary_body(request)
}

fn request_header(request: &tauri::ipc::Request<'_>, name: &str) -> Result<String, AppError> {
    let value = request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| AppError::InvalidConfig(format!("missing {name} header")))?;
    urlencoding::decode(value)
        .map(|value| value.into_owned())
        .map_err(|error| AppError::InvalidConfig(error.to_string()))
}

#[tauri::command]
pub fn dismiss_screenshot_toast(
    app: tauri::AppHandle,
    image_path: String,
    open_editor: bool,
) -> Result<(), String> {
    if open_editor {
        screenshot::open_editor(&app, &image_path).map_err(|error| error.to_string())?;
    }
    if let Some(window) = app.get_webview_window("screenshot-toast") {
        window.close().map_err(|error| error.to_string())?;
    }
    if !open_editor {
        app.exit(0);
    }
    Ok(())
}

#[tauri::command]
pub async fn load_screenshot_document(path: String) -> Result<Value, AppError> {
    run_blocking(move || screenshot::load_document(Path::new(&path))).await
}

#[tauri::command]
pub async fn save_screenshot_document(path: String, document: Value) -> Result<(), AppError> {
    run_blocking(move || screenshot::save_document(Path::new(&path), &document)).await
}

#[tauri::command]
pub async fn copy_screenshot_background(
    sidecar_path: String,
    source_path: String,
) -> Result<String, AppError> {
    run_blocking(move || {
        screenshot::copy_background_asset(Path::new(&sidecar_path), Path::new(&source_path))
    })
    .await
}

#[tauri::command]
pub async fn copy_screenshot_png(request: tauri::ipc::Request<'_>) -> Result<(), AppError> {
    let bytes = raw_png_body(&request)?;
    let original = PathBuf::from(request_header(&request, "x-waylo-path")?);
    run_blocking(move || screenshot_clipboard::copy(&original, &bytes)).await
}

/// Swaps the copy of this capture for a covered one, unless something else was copied since.
#[tauri::command]
pub async fn replace_copied_screenshot_png(
    request: tauri::ipc::Request<'_>,
) -> Result<ClipboardUpdate, AppError> {
    let bytes = raw_png_body(&request)?;
    let original = PathBuf::from(request_header(&request, "x-waylo-path")?);
    run_blocking(move || Ok(screenshot_clipboard::replace_copy(&original, &bytes))).await
}

#[tauri::command]
pub async fn export_screenshot_png(request: tauri::ipc::Request<'_>) -> Result<String, AppError> {
    let bytes = raw_png_body(&request)?;
    let path = PathBuf::from(request_header(&request, "x-waylo-path")?);
    run_blocking(move || {
        screenshot::write_export(&path, &bytes)?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
}

#[tauri::command]
pub async fn prepare_screenshot_png(
    request: tauri::ipc::Request<'_>,
) -> Result<tauri::ipc::Response, String> {
    let bytes = raw_png_body(&request).map_err(|e| e.to_string())?;
    let width = request_header(&request, "x-waylo-width")
        .ok()
        .and_then(|value| value.parse::<u32>().ok());
    let prepared = tauri::async_runtime::spawn_blocking(move || {
        crate::screenshot_publication::prepare_png(bytes, width)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(prepared))
}

#[tauri::command]
pub async fn start_web_capture(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::web_capture::WebCaptureState>,
    url: String,
    profile: Option<crate::web_capture::CaptureProfile>,
) -> Result<crate::web_capture::WebCapturePreview, String> {
    state.start(&app, &url, profile.unwrap_or_default()).await
}

#[tauri::command]
pub async fn open_web_recapture(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::web_capture::WebCaptureState>,
    request: crate::web_capture::WebCaptureRequest,
) -> Result<(), String> {
    if app.get_webview_window("web-capture").is_some() {
        return Err("Close the current web capture window before recapturing".into());
    }
    state.prepare_recapture(request).await?;
    if let Err(error) = crate::web_capture::open_window(&app) {
        state.cancel().await;
        return Err(error);
    }
    Ok(())
}

#[tauri::command]
pub async fn get_web_capture_request(
    state: tauri::State<'_, crate::web_capture::WebCaptureState>,
) -> Result<Option<crate::web_capture::WebCaptureRequest>, String> {
    Ok(state.request().await)
}

#[tauri::command]
pub async fn capture_web_page(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::web_capture::WebCaptureState>,
) -> Result<crate::screenshot::ScreenshotCaptureResult, String> {
    let result = state.capture().await?;
    crate::web_capture::open_editor(&app, &result)?;
    Ok(result)
}

#[tauri::command]
pub async fn cancel_web_capture(
    state: tauri::State<'_, crate::web_capture::WebCaptureState>,
) -> Result<(), String> {
    state.cancel().await;
    Ok(())
}

#[derive(Serialize)]
pub struct RevealResult {
    success: bool,
}

#[tauri::command]
pub async fn reveal_in_folder(path: String) -> Result<RevealResult, AppError> {
    crate::reveal::reveal_in_folder(Path::new(&path)).await?;
    Ok(RevealResult { success: true })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_export_extension_rules() {
        assert!(validate_export_extension("mp4").is_ok());
        assert!(validate_export_extension("gif").is_ok());
        assert!(validate_export_extension("jpg").is_ok());
        assert!(validate_export_extension("").is_err());
        assert!(validate_export_extension("../mp4").is_err());
        assert!(validate_export_extension("MP4").is_err());
        assert!(validate_export_extension("toolongext").is_err());
    }

    #[test]
    fn writes_caption_sidecars_alongside_exported_video() {
        let dir = tempfile::tempdir().expect("tempdir should exist");
        let video_path = dir.path().join("demo.mp4");
        fs::write(&video_path, b"video").expect("video should write");
        let payload = CaptionSidecarPayload {
            format: "both".to_owned(),
            cues: vec![CaptionSidecarCue {
                start_ms: 0.0,
                end_ms: 1500.0,
                text: "Hello world".to_owned(),
            }],
        };
        write_caption_sidecars_best_effort(&video_path, Some(&payload));
        let srt = fs::read_to_string(dir.path().join("demo.srt")).expect("srt should exist");
        let vtt = fs::read_to_string(dir.path().join("demo.vtt")).expect("vtt should exist");
        assert!(srt.contains("00:00:00,000 --> 00:00:01,500"));
        assert!(srt.contains("Hello world"));
        assert!(vtt.starts_with("WEBVTT"));
        assert!(vtt.contains("00:00:00.000 --> 00:00:01.500"));
    }

    #[test]
    fn saves_project_and_sidecar_for_crash_recovery() {
        let dir = tempfile::tempdir().expect("tempdir should exist");
        let recording_dir = dir.path().join("recording-123");
        fs::create_dir_all(&recording_dir).expect("recording dir should exist");
        let video_path = recording_dir.join("capture.mp4");
        fs::write(&video_path, b"mp4").expect("video should exist");

        let state = AppState::default();
        let project_path = dir.path().join("Projects").join("recording-123.project");
        let mut project = serde_json::json!({
            "version": 2,
            "videoPath": video_path.to_string_lossy(),
            "editor": { "shadowIntensity": 0.5 }
        });

        let saved = save_project_to_path(&state, &mut project, project_path.clone())
            .expect("project should save");
        assert!(saved.success);
        assert!(project_path.is_file());
        assert!(recording_dir.join("project.project").is_file());
        assert_eq!(
            find_autosaved_project_for_video(&video_path.to_string_lossy()),
            Some(recording_dir.join("project.project"))
        );
    }
}
