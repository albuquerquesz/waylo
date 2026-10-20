use crate::audio::{self, AudioDevice};
use crate::capture::{
    self, CaptureCapabilities, CaptureSource, CursorTelemetryPoint, RecordingConfig,
    RecordingStatus,
};
use crate::error::AppError;
use crate::hyprland::CursorPosition;
use crate::runtime::recovery::{self, RecoveryCandidate};
use crate::runtime::{
    self, MediaStore, RecordingArtifact, RecordingSession, RuntimeCapabilities, SessionManifest,
    SessionState, VideoValidation, MANIFEST_SCHEMA_VERSION,
};
use crate::screenshot;
use crate::state::{AppState, RecordingSessionData};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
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
            webcam_path: None,
            time_offset_ms: None,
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
) -> Result<(), AppError> {
    state.set_current_project_path(None)?;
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
) -> Result<(), AppError> {
    state.set_current_project_path(None)?;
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
pub fn get_cursor_telemetry(video_path: String) -> Result<CursorTelemetry, AppError> {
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
pub fn save_project_file(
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
pub fn save_project_file_named(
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
pub fn load_current_project_file(
    state: tauri::State<'_, AppState>,
) -> Result<ProjectFileResult, AppError> {
    let Some(path) = state.current_project_path()? else {
        return Ok(canceled_project_result());
    };
    load_project_from_path(&state, PathBuf::from(path))
}

#[tauri::command]
pub fn open_project_file_at_path(
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<ProjectFileResult, AppError> {
    load_project_from_path(&state, PathBuf::from(path))
}

#[tauri::command]
pub fn list_project_files(state: tauri::State<'_, AppState>) -> Result<ProjectLibrary, AppError> {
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
    fs::write(&path, serialized)?;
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

#[tauri::command]
pub fn save_exported_video(bytes: Vec<u8>, file_name: String) -> Result<SavedFile, AppError> {
    let directory = capture::recording_directory(None)?;
    let path = directory.join(safe_file_name(&file_name)?);
    fs::create_dir_all(&directory)?;
    fs::write(&path, bytes)?;
    Ok(SavedFile {
        success: true,
        path: path.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
pub fn write_exported_video_to_path(bytes: Vec<u8>, path: String) -> Result<SavedFile, AppError> {
    let path = PathBuf::from(path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&path, bytes)?;
    Ok(SavedFile {
        success: true,
        path: path.to_string_lossy().into_owned(),
    })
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

fn raw_png_body(request: &tauri::ipc::Request<'_>) -> Result<Vec<u8>, AppError> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err(AppError::InvalidConfig("expected raw PNG bytes".into())),
    }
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
    run_blocking(move || screenshot::copy_to_clipboard(&bytes)).await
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
