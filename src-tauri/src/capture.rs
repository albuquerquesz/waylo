use crate::audio::AudioDeviceKind;
use crate::error::AppError;
use crate::media::{AudioWarning, MediaCaptureOptions, MediaFailure, MediaRecorder};
use crate::runtime::media_store::{MediaStore, SessionPaths};
use crate::runtime::{RecordingArtifact, RecordingSession, SessionManifest, SessionState};
use ashpd::desktop::screencast::{CursorMode, Screencast, SelectSourcesOptions, SourceType};
use ashpd::desktop::Session;
use enumflags2::BitFlags;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tracing::warn;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CaptureSource {
    Monitor,
    Window,
    Region {
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingConfig {
    pub source: CaptureSource,
    #[serde(default = "default_frame_rate")]
    pub fps: u32,
    #[serde(default = "default_cursor_mode")]
    pub cursor_mode: String,
    #[serde(default)]
    pub microphone_node: Option<String>,
    #[serde(default)]
    pub system_audio_node: Option<String>,
    #[serde(default)]
    pub output_directory: Option<String>,
    #[serde(default)]
    pub webcam_enabled: bool,
    #[serde(default)]
    pub webcam_device: Option<String>,
}

fn default_frame_rate() -> u32 {
    60
}

fn default_cursor_mode() -> String {
    "embedded".to_owned()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureCapabilities {
    pub platform: String,
    pub portal_available: bool,
    pub pipewire_available: bool,
    pub gstreamer_available: bool,
    pub hyprland: bool,
    pub monitor: bool,
    pub window: bool,
    pub region: bool,
    pub microphone: bool,
    pub system_audio: bool,
    pub cursor_polling: bool,
    pub cursor_metadata: bool,
    pub telemetry_plugin: bool,
}

impl CaptureCapabilities {
    pub fn detect() -> Self {
        let hyprland = std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some();
        let portal_available = portal_command_exists("xdg-desktop-portal")
            && portal_command_exists("xdg-desktop-portal-hyprland");
        let pipewire_available = command_exists("pw-dump") || command_exists("wpctl");
        let gstreamer_available =
            command_exists("gst-inspect-1.0") && command_exists("gst-launch-1.0");
        let audio_devices = crate::audio::list_audio_devices().unwrap_or_default();
        let microphone = audio_devices
            .iter()
            .any(|device| matches!(device.kind, AudioDeviceKind::Microphone));
        let system_audio = audio_devices
            .iter()
            .any(|device| matches!(device.kind, AudioDeviceKind::System));

        Self {
            platform: "linux".to_owned(),
            portal_available,
            pipewire_available,
            gstreamer_available,
            hyprland,
            monitor: portal_available,
            window: portal_available,
            region: portal_available && command_exists("slurp"),
            microphone: pipewire_available && microphone,
            system_audio: pipewire_available && system_audio,
            cursor_polling: hyprland,
            cursor_metadata: portal_available,
            telemetry_plugin: false,
        }
    }
}

/// Waylo is intentionally a Hyprland-only desktop application. The XDG
/// portal and the cursor telemetry path are both part of that contract; a
/// generic Wayland or X11 session is not a supported fallback.
pub fn is_supported_hyprland_session() -> bool {
    is_supported_hyprland_environment(
        std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").as_deref(),
        std::env::var_os("WAYLAND_DISPLAY").as_deref(),
    )
}

fn is_supported_hyprland_environment(
    hyprland_signature: Option<&std::ffi::OsStr>,
    wayland_display: Option<&std::ffi::OsStr>,
) -> bool {
    hyprland_signature.is_some() && wayland_display.is_some()
}

fn command_exists(command: &str) -> bool {
    std::env::var_os("PATH")
        .into_iter()
        .flat_map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
        .any(|directory| directory.join(command).is_file())
}

fn portal_command_exists(command: &str) -> bool {
    command_exists(command)
        || ["/usr/lib", "/usr/libexec"]
            .iter()
            .map(|directory| Path::new(directory).join(command))
            .any(|path| path.is_file())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RecordingState {
    // The public status is published only after portal/media negotiation; the
    // runtime session contract carries the externally visible starting state.
    #[allow(dead_code)]
    Starting,
    Recording,
    Paused,
    Stopping,
    Completed,
    Failed,
    Cancelling,
    Cancelled,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatus {
    pub session_id: String,
    pub state: RecordingState,
    pub video_path: String,
    pub microphone_path: Option<String>,
    pub system_audio_path: Option<String>,
    pub started_at_ms: u128,
    pub elapsed_ms: u128,
    pub frame_rate: u32,
    pub source: CaptureSource,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorTelemetryPoint {
    pub time_ms: u64,
    pub cx: f32,
    pub cy: f32,
    #[serde(default = "default_cursor_visibility")]
    pub visible: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub interaction_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor_type: Option<String>,
}

fn default_cursor_visibility() -> bool {
    true
}

pub struct CaptureSession {
    cursor_telemetry: Option<CursorTelemetryCapture>,
    status: RecordingStatus,
    config: RecordingConfig,
    store: MediaStore,
    paths: SessionPaths,
    manifest: SessionManifest,
    artifact: Option<RecordingArtifact>,
    _portal_session: Session<Screencast>,
    media: MediaRecorder,
    started: Instant,
    paused: Duration,
    paused_at: Option<Instant>,
    paused_unix_ms: Option<u128>,
    pauses_unix_ms: Vec<(f64, f64)>,
    stop_requested: AtomicBool,
    webcam: Option<crate::webcam::WebcamCapture>,
    screen_started_unix_ms: u128,
    webcam_result: Option<(String, i64)>,
}

impl CaptureSession {
    pub fn start(config: RecordingConfig, portal_capture: PortalCapture) -> Result<Self, AppError> {
        validate_config(&config)?;

        let capabilities = CaptureCapabilities::detect();
        if !capabilities.portal_available {
            return Err(AppError::Portal(
                "xdg-desktop-portal-hyprland is not available".to_owned(),
            ));
        }

        let recordings_dir = recording_directory(config.output_directory.as_deref())?;
        let session_id = make_session_id();
        let store = MediaStore::new(recordings_dir)?;
        let paths = store.session_paths(&session_id)?;
        let mut manifest = store.initial_manifest(&session_id, &config, &paths)?;
        store.write_manifest(&paths, &manifest)?;
        let started_at_ms = unix_time_ms();
        let cursor_geometry = resolve_cursor_geometry(&config.source, &portal_capture.selection);
        // Start the webcam first so it always covers the first screen frame;
        // the editor skips the lead-in through a negative timeOffsetMs.
        let mut webcam = None;
        if config.webcam_enabled {
            match crate::webcam::resolve_device(config.webcam_device.as_deref()) {
                Some(device) => {
                    match crate::webcam::WebcamCapture::start(&device, &paths.root.join("webcam.mp4")) {
                        Ok(capture) => webcam = Some(capture),
                        Err(error) => manifest
                            .diagnostics
                            .push(MediaStore::diagnostic("webcam_start_failed", error)),
                    }
                }
                None => manifest.diagnostics.push(MediaStore::diagnostic(
                    "webcam_unavailable",
                    "No V4L2 webcam was found".to_owned(),
                )),
            }
        }
        let media = match MediaRecorder::start(
            portal_capture.selection,
            &config.source,
            config.fps,
            MediaCaptureOptions {
                output_path: &paths.video_temp,
                microphone_path: config
                    .microphone_node
                    .as_deref()
                    .filter(|value| !value.trim().is_empty())
                    .map(|_| paths.microphone.as_path()),
                system_audio_path: config
                    .system_audio_node
                    .as_deref()
                    .filter(|value| !value.trim().is_empty())
                    .map(|_| paths.system_audio.as_path()),
                microphone_node: config.microphone_node.as_deref(),
                system_audio_node: config.system_audio_node.as_deref(),
            },
        ) {
            Ok(media) => media,
            Err(error) => {
                if let Some(webcam) = webcam.take() {
                    webcam.cancel();
                }
                mark_manifest_failed(
                    &store,
                    &paths,
                    &mut manifest,
                    "capture_start_failed",
                    &error.to_string(),
                );
                return Err(error);
            }
        };
        let screen_started_unix_ms = unix_time_ms();
        let cursor_telemetry = cursor_geometry.and_then(|geometry| {
            CursorTelemetryCapture::start(
                paths.cursor_telemetry.clone(),
                geometry,
                capabilities.cursor_polling,
                media.timeline(),
            )
        });

        if cursor_telemetry.is_none() {
            manifest.diagnostics.push(MediaStore::diagnostic(
                "cursor_telemetry_unavailable",
                "Cursor telemetry could not start for the selected capture source".to_owned(),
            ));
        }

        transition_manifest_state(&mut manifest, SessionState::Recording)?;
        manifest.started_at = Some(timestamp());
        manifest.artifacts.microphone = media
            .microphone_path()
            .map(|path| relative_path(&paths, path));
        manifest.artifacts.system_audio = media
            .system_audio_path()
            .map(|path| relative_path(&paths, path));
        store.write_manifest(&paths, &manifest)?;

        Ok(Self {
            config: config.clone(),
            status: RecordingStatus {
                session_id,
                state: RecordingState::Recording,
                video_path: paths.video_final.to_string_lossy().into_owned(),
                microphone_path: media
                    .microphone_path()
                    .map(|path| path.to_string_lossy().into_owned()),
                system_audio_path: media
                    .system_audio_path()
                    .map(|path| path.to_string_lossy().into_owned()),
                started_at_ms,
                elapsed_ms: 0,
                frame_rate: config.fps,
                source: config.source.clone(),
            },
            cursor_telemetry,
            store,
            paths,
            manifest,
            artifact: None,
            _portal_session: portal_capture.session,
            media,
            started: Instant::now(),
            paused: Duration::ZERO,
            paused_at: None,
            paused_unix_ms: None,
            pauses_unix_ms: Vec::new(),
            stop_requested: AtomicBool::new(false),
            webcam,
            screen_started_unix_ms,
            webcam_result: None,
        })
    }

    pub fn status(&self) -> RecordingStatus {
        let mut status = self.status.clone();
        status.elapsed_ms = self.elapsed().as_millis();
        status
    }

    pub fn audio_warnings(&self) -> Vec<AudioWarning> {
        self.media.audio_warnings()
    }

    pub fn pause(&mut self) -> Result<RecordingStatus, AppError> {
        if self.paused_at.is_some() {
            return Err(AppError::InvalidState(
                "recording is already paused".to_owned(),
            ));
        }
        ensure_state(&self.status.state, RecordingState::Recording)?;
        self.media.pause()?;
        if let Some(cursor_telemetry) = self.cursor_telemetry.as_ref() {
            cursor_telemetry.pause();
        }
        self.paused_at = Some(Instant::now());
        self.paused_unix_ms = Some(unix_time_ms());
        self.status.state = RecordingState::Paused;
        transition_manifest_state(&mut self.manifest, SessionState::Paused)?;
        self.store.write_manifest(&self.paths, &self.manifest)?;
        Ok(self.status())
    }

    pub fn resume(&mut self) -> Result<RecordingStatus, AppError> {
        let Some(paused_at) = self.paused_at else {
            return Err(AppError::InvalidState("recording is not paused".to_owned()));
        };
        ensure_state(&self.status.state, RecordingState::Paused)?;
        self.media.resume()?;
        if let Some(cursor_telemetry) = self.cursor_telemetry.as_ref() {
            cursor_telemetry.resume();
        }
        self.paused_at = None;
        self.paused += paused_at.elapsed();
        self.close_webcam_pause();
        self.status.state = RecordingState::Recording;
        transition_manifest_state(&mut self.manifest, SessionState::Recording)?;
        self.store.write_manifest(&self.paths, &self.manifest)?;
        Ok(self.status())
    }

    pub fn stop(&mut self) -> Result<RecordingStatus, AppError> {
        if self.artifact.is_some() {
            return Ok(self.status());
        }
        if self.stop_requested.load(Ordering::Acquire) {
            return Ok(self.status());
        }
        let retrying_failed_stop = matches!(self.status.state, RecordingState::Failed);
        if !retrying_failed_stop {
            ensure_state(&self.status.state, RecordingState::Recording)
                .or_else(|_| ensure_state(&self.status.state, RecordingState::Paused))?;
        }
        self.stop_requested.store(true, Ordering::Release);
        self.status.state = RecordingState::Stopping;
        if retrying_failed_stop {
            self.manifest.finished_at = None;
        }
        transition_manifest_state(&mut self.manifest, SessionState::Stopping)?;
        let _ = self.store.write_manifest(&self.paths, &self.manifest);

        if let Some(cursor_telemetry) = self.cursor_telemetry.as_ref() {
            cursor_telemetry.request_stop();
        }

        // Stopping while paused: the pause runs until the capture ends.
        self.close_webcam_pause();
        let media_stop = self.media.stop();
        if let Some(webcam) = self.webcam.take() {
            if let Some(result) = webcam.stop() {
                let offset_ms = result.align_to_screen(
                    self.screen_started_unix_ms as f64,
                    &self.pauses_unix_ms,
                );
                tracing::info!(offset_ms, path = %result.path.display(), "native webcam capture finished");
                self.webcam_result = Some((result.path.to_string_lossy().into_owned(), offset_ms));
            }
        }
        let media_report = match media_stop {
            Ok(report) => {
                for warning in &report.warnings {
                    self.manifest.diagnostics.push(MediaStore::diagnostic(
                        warning.code.clone(),
                        warning.message.clone(),
                    ));
                }
                report
            }
            Err(error) => {
                if let Some(cursor_telemetry) = self.cursor_telemetry.take() {
                    if let Err(cursor_error) = cursor_telemetry.finish(None) {
                        self.manifest.diagnostics.push(MediaStore::diagnostic(
                            "cursor_telemetry_failed",
                            cursor_error,
                        ));
                    }
                }
                self.mark_stop_failed("finalization_failed", &error);
                return Err(error);
            }
        };

        let validation = match self.store.validate_video(&self.paths.video_temp) {
            Ok(validation) => validation,
            Err(error) => {
                if let Some(cursor_telemetry) = self.cursor_telemetry.take() {
                    if let Err(cursor_error) = cursor_telemetry.finish(None) {
                        self.manifest.diagnostics.push(MediaStore::diagnostic(
                            "cursor_telemetry_failed",
                            cursor_error,
                        ));
                    }
                }
                self.mark_stop_failed("artifact_invalid", &error);
                return Err(error);
            }
        };
        if let Some(cursor_telemetry) = self.cursor_telemetry.take() {
            if let Err(error) = cursor_telemetry.finish(Some(validation.duration_ms)) {
                self.manifest
                    .diagnostics
                    .push(MediaStore::diagnostic("cursor_telemetry_failed", error));
            }
        }
        if let Err(error) = self.store.promote_video(&self.paths) {
            self.mark_stop_failed("artifact_promotion_failed", &error);
            return Err(error);
        }

        let expected_duration_ms = self.elapsed().as_millis().min(u128::from(u64::MAX)) as u64;
        let duration_mismatch = expected_duration_ms >= 5_000
            && validation.duration_ms.saturating_add(1_500) < expected_duration_ms;
        let media_failure = media_report.failure.or_else(|| {
            duration_mismatch.then(|| MediaFailure {
                code: "media_duration_mismatch".to_owned(),
                message: format!(
                    "encoded video duration was {} ms, expected approximately {} ms",
                    validation.duration_ms, expected_duration_ms
                ),
            })
        });
        if let Some(failure) = media_failure {
            tracing::error!(
                session_id = %self.status.session_id,
                code = %failure.code,
                message = %failure.message,
                encoded_ms = validation.duration_ms,
                expected_ms = expected_duration_ms,
                "recording stopped early; partial video preserved"
            );
            self.mark_partial_failure(failure);
            return Err(AppError::FinalizationFailed(
                "the recording stopped early; the partial video was preserved for recovery"
                    .to_owned(),
            ));
        }

        transition_manifest_state(&mut self.manifest, SessionState::Completed)?;
        self.manifest.finished_at = Some(timestamp());
        self.manifest.artifacts.video = Some(relative_path(&self.paths, &self.paths.video_final));
        self.artifact = Some(self.store.artifact_from_paths(
            &self.status.session_id,
            &self.paths,
            self.status.microphone_path.as_deref().map(Path::new),
            self.status.system_audio_path.as_deref().map(Path::new),
        ));
        self.attach_webcam_to_artifact();
        self.status.state = RecordingState::Completed;
        self.stop_requested.store(false, Ordering::Release);
        self.store.write_manifest(&self.paths, &self.manifest)?;
        Ok(self.status())
    }

    pub fn cancel(&mut self) -> Result<(), AppError> {
        if matches!(self.status.state, RecordingState::Cancelled) {
            return Ok(());
        }
        ensure_state(&self.status.state, RecordingState::Recording)
            .or_else(|_| ensure_state(&self.status.state, RecordingState::Paused))?;
        self.status.state = RecordingState::Cancelling;
        transition_manifest_state(&mut self.manifest, SessionState::Cancelling)?;
        let _ = self.store.write_manifest(&self.paths, &self.manifest);
        if let Some(cursor_telemetry) = self.cursor_telemetry.as_ref() {
            cursor_telemetry.request_stop();
        }
        if let Some(webcam) = self.webcam.take() {
            webcam.cancel();
        }
        let result = self.media.stop();
        if let Some(cursor_telemetry) = self.cursor_telemetry.take() {
            if let Err(error) = cursor_telemetry.finish(None) {
                self.manifest
                    .diagnostics
                    .push(MediaStore::diagnostic("cursor_telemetry_failed", error));
            }
        }
        if let Err(error) = result {
            self.status.state = RecordingState::Failed;
            transition_manifest_state(&mut self.manifest, SessionState::Failed)?;
            self.manifest.finished_at = Some(timestamp());
            self.manifest
                .diagnostics
                .push(MediaStore::diagnostic("cancel_failed", error.to_string()));
            let _ = self.store.write_manifest(&self.paths, &self.manifest);
            return Err(error);
        }
        if let Err(error) = self.store.remove_temporary_files(&self.paths) {
            self.status.state = RecordingState::Failed;
            let _ = transition_manifest_state(&mut self.manifest, SessionState::Failed);
            self.manifest.finished_at = Some(timestamp());
            self.manifest.diagnostics.push(MediaStore::diagnostic(
                "cancel_cleanup_failed",
                error.to_string(),
            ));
            let _ = self.store.write_manifest(&self.paths, &self.manifest);
            return Err(error);
        }
        transition_manifest_state(&mut self.manifest, SessionState::Cancelled)?;
        self.manifest.finished_at = Some(timestamp());
        self.manifest.artifacts.video = None;
        self.store.write_manifest(&self.paths, &self.manifest)?;
        self.status.state = RecordingState::Cancelled;
        Ok(())
    }

    fn close_webcam_pause(&mut self) {
        if let Some(start) = self.paused_unix_ms.take() {
            self.pauses_unix_ms
                .push((start as f64, unix_time_ms() as f64));
        }
    }

    fn attach_webcam_to_artifact(&mut self) {
        if let (Some(artifact), Some((path, offset))) = (self.artifact.as_mut(), self.webcam_result.as_ref()) {
            artifact.webcam_path = Some(path.clone());
            artifact.webcam_time_offset_ms = Some(*offset);
        }
    }

    pub fn artifact(&self) -> Option<RecordingArtifact> {
        self.artifact.clone()
    }

    fn mark_partial_failure(&mut self, failure: MediaFailure) {
        self.status.state = RecordingState::Failed;
        let _ = transition_manifest_state(&mut self.manifest, SessionState::Failed);
        self.manifest.finished_at = Some(timestamp());
        self.manifest.artifacts.video = Some(relative_path(&self.paths, &self.paths.video_final));
        self.manifest
            .diagnostics
            .push(MediaStore::diagnostic(failure.code, failure.message));
        self.artifact = Some(self.store.artifact_from_paths(
            &self.status.session_id,
            &self.paths,
            self.status.microphone_path.as_deref().map(Path::new),
            self.status.system_audio_path.as_deref().map(Path::new),
        ));
        self.attach_webcam_to_artifact();
        let _ = self.store.write_manifest(&self.paths, &self.manifest);
        self.stop_requested.store(false, Ordering::Release);
    }

    fn mark_stop_failed(&mut self, code: &str, error: &AppError) {
        tracing::error!(
            session_id = %self.status.session_id,
            code,
            %error,
            "recording stop failed"
        );
        self.status.state = RecordingState::Failed;
        let _ = transition_manifest_state(&mut self.manifest, SessionState::Failed);
        self.manifest.finished_at = Some(timestamp());
        self.manifest
            .diagnostics
            .push(MediaStore::diagnostic(code, error.to_string()));
        let _ = self.store.write_manifest(&self.paths, &self.manifest);
        self.stop_requested.store(false, Ordering::Release);
    }

    pub fn runtime_session(&self) -> RecordingSession {
        RecordingSession {
            session_id: self.status.session_id.clone(),
            state: match self.status.state {
                RecordingState::Starting => SessionState::Starting,
                RecordingState::Recording => SessionState::Recording,
                RecordingState::Paused => SessionState::Paused,
                RecordingState::Stopping => SessionState::Stopping,
                RecordingState::Completed => SessionState::Completed,
                RecordingState::Failed => SessionState::Failed,
                RecordingState::Cancelling => SessionState::Cancelling,
                RecordingState::Cancelled => SessionState::Cancelled,
            },
            config: serde_json::to_value(&self.config).unwrap_or_else(|_| serde_json::json!({})),
            started_at: self.manifest.started_at.clone(),
            artifact: self.artifact.clone(),
            diagnostics: self.manifest.diagnostics.clone(),
        }
    }

    pub fn elapsed(&self) -> Duration {
        let end = self.paused_at.unwrap_or_else(Instant::now);
        end.saturating_duration_since(self.started)
            .saturating_sub(self.paused)
    }
}

const PORTAL_ATTEMPTS: u32 = 3;
const PORTAL_RETRY_DELAY: Duration = Duration::from_millis(400);

pub async fn negotiate_portal(config: &RecordingConfig) -> Result<PortalCapture, AppError> {
    if !is_supported_hyprland_session() {
        return Err(AppError::UnsupportedEnvironment(
            "Waylo requires a Hyprland Wayland session".to_owned(),
        ));
    }

    let mut attempt = 1;
    loop {
        match negotiate_portal_once(config).await {
            Ok(capture) => {
                if attempt > 1 {
                    tracing::info!(attempt, "portal negotiation succeeded after retry");
                }
                return Ok(capture);
            }
            Err(error) if attempt < PORTAL_ATTEMPTS && is_transient_portal_error(&error) => {
                tracing::warn!(attempt, %error, "portal negotiation failed; retrying");
                async_io_sleep(PORTAL_RETRY_DELAY * attempt).await;
                attempt += 1;
            }
            Err(error) => {
                tracing::error!(attempt, %error, "portal negotiation failed");
                return Err(error);
            }
        }
    }
}

/// A cancelled picker is the user's answer, not a fault worth retrying.
fn is_transient_portal_error(error: &AppError) -> bool {
    let AppError::Portal(message) = error else {
        return false;
    };
    !crate::error::is_denial(message)
}

async fn async_io_sleep(duration: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(duration)).await;
}

async fn negotiate_portal_once(config: &RecordingConfig) -> Result<PortalCapture, AppError> {

    let portal = Screencast::new()
        .await
        .map_err(|error| AppError::Portal(error.to_string()))?;
    let session = portal
        .create_session(Default::default())
        .await
        .map_err(|error| AppError::Portal(error.to_string()))?;

    let source_types: BitFlags<SourceType> = match config.source {
        CaptureSource::Window => SourceType::Window.into(),
        CaptureSource::Monitor | CaptureSource::Region { .. } => SourceType::Monitor.into(),
    };
    let cursor_mode = match config.cursor_mode.as_str() {
        "metadata" => CursorMode::Metadata,
        "hidden" => CursorMode::Hidden,
        _ => CursorMode::Embedded,
    };

    portal
        .select_sources(
            &session,
            SelectSourcesOptions::default()
                .set_cursor_mode(cursor_mode)
                .set_sources(source_types)
                .set_multiple(false),
        )
        .await
        .map_err(|error| AppError::Portal(error.to_string()))?;

    let response = portal
        .start(&session, None, Default::default())
        .await
        .map_err(|error| AppError::Portal(error.to_string()))?
        .response()
        .map_err(|error| AppError::Portal(error.to_string()))?;

    let stream = response
        .streams()
        .first()
        .ok_or_else(|| AppError::Portal("portal returned no streams".to_owned()))?;
    let position = stream.position();
    tracing::info!(
        source = ?config.source,
        node_id = stream.pipe_wire_node_id(),
        position = ?position,
        size = ?stream.size(),
        source_type = ?stream.source_type(),
        stream_id = ?stream.id(),
        mapping_id = ?stream.mapping_id(),
        "portal capture stream selected"
    );
    let remote_fd = portal
        .open_pipe_wire_remote(&session, Default::default())
        .await
        .map_err(|error| AppError::Portal(error.to_string()))?;

    Ok(PortalCapture {
        session,
        selection: PortalSelection {
            source_type: stream.source_type(),
            node_id: stream.pipe_wire_node_id(),
            remote_fd,
            x: position.map(|position| position.0).unwrap_or_default(),
            y: position.map(|position| position.1).unwrap_or_default(),
            position,
            width: stream.size().map(|size| size.0 as u32),
            height: stream.size().map(|size| size.1 as u32),
        },
    })
}

pub struct PortalCapture {
    pub session: Session<Screencast>,
    pub selection: PortalSelection,
}

#[derive(Debug)]
pub struct PortalSelection {
    pub source_type: Option<SourceType>,
    pub node_id: u32,
    pub remote_fd: std::os::fd::OwnedFd,
    pub x: i32,
    pub y: i32,
    pub position: Option<(i32, i32)>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Clone, Copy, Debug)]
struct CursorCaptureGeometry {
    origin_x: f64,
    origin_y: f64,
    width: f64,
    height: f64,
}

fn cursor_source_for_selection(
    source: &CaptureSource,
    selected: Option<SourceType>,
) -> CaptureSource {
    if matches!(source, CaptureSource::Region { .. }) {
        return source.clone();
    }
    match selected {
        Some(SourceType::Window) => CaptureSource::Window,
        Some(SourceType::Monitor) => CaptureSource::Monitor,
        _ => source.clone(),
    }
}

fn resolve_cursor_geometry(
    source: &CaptureSource,
    selection: &PortalSelection,
) -> Option<CursorCaptureGeometry> {
    match cursor_source_for_selection(source, selection.source_type) {
        CaptureSource::Region {
            x,
            y,
            width,
            height,
        } => Some(CursorCaptureGeometry {
            origin_x: f64::from(x),
            origin_y: f64::from(y),
            width: f64::from(width),
            height: f64::from(height),
        }),
        CaptureSource::Monitor => resolve_monitor_cursor_geometry(selection),
        CaptureSource::Window => resolve_window_cursor_geometry(selection),
    }
}

fn resolve_window_cursor_geometry(selection: &PortalSelection) -> Option<CursorCaptureGeometry> {
    let stream_width = selection.width?;
    let stream_height = selection.height?;
    let position = selection.position;

    // Window stream positions are optional and, on Hyprland's portal backend,
    // may be reported as (0, 0) even when the stream is a real compositor
    // window. Prefer a meaningful portal position when it is available.
    if let Some((origin_x, origin_y)) = position.filter(|(x, y)| *x != 0 || *y != 0) {
        return Some(CursorCaptureGeometry {
            origin_x: f64::from(origin_x),
            origin_y: f64::from(origin_y),
            width: f64::from(stream_width),
            height: f64::from(stream_height),
        });
    }

    let cursor = crate::hyprland::sample_cursor().ok()?;
    let all_candidates = crate::hyprland::window_geometries()
        .ok()?
        .into_iter()
        .filter(|window| dimensions_match(window.width, window.height, stream_width, stream_height))
        .collect::<Vec<_>>();
    let active_workspace = crate::hyprland::active_workspace_id().ok();
    let active_candidates = active_workspace
        .map(|workspace_id| {
            all_candidates
                .iter()
                .filter(|window| window.workspace_id == workspace_id)
                .cloned()
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let candidates = if active_candidates.is_empty() {
        all_candidates
    } else {
        active_candidates
    };
    let containing = candidates
        .iter()
        .filter(|window| {
            cursor.x >= f64::from(window.x)
                && cursor.y >= f64::from(window.y)
                && cursor.x <= f64::from(window.x) + f64::from(window.width)
                && cursor.y <= f64::from(window.y) + f64::from(window.height)
        })
        .collect::<Vec<_>>();
    let distinct_geometries = candidates
        .iter()
        .fold(Vec::new(), |mut geometries, window| {
            if !geometries
                .iter()
                .any(|known: &crate::hyprland::WindowGeometry| {
                    known.x == window.x
                        && known.y == window.y
                        && known.width == window.width
                        && known.height == window.height
                })
            {
                geometries.push(window.clone());
            }
            geometries
        });
    let window = match containing.as_slice() {
        [window] => (*window).clone(),
        _ => match distinct_geometries.as_slice() {
            [window] => window.clone(),
            _ => {
                warn!(
                    stream_width,
                    stream_height,
                    candidates = candidates.len(),
                    distinct_geometries = distinct_geometries.len(),
                    "cursor telemetry disabled because the selected window geometry was not resolved"
                );
                return None;
            }
        },
    };

    Some(CursorCaptureGeometry {
        origin_x: f64::from(window.x),
        origin_y: f64::from(window.y),
        width: f64::from(stream_width),
        height: f64::from(stream_height),
    })
}

fn resolve_monitor_cursor_geometry(selection: &PortalSelection) -> Option<CursorCaptureGeometry> {
    let stream_width = selection.width?;
    let stream_height = selection.height?;
    let monitors = crate::hyprland::monitor_geometries().ok()?;

    let positioned = selection.position.and_then(|(x, y)| {
        monitors
            .iter()
            .find(|monitor| !monitor.disabled && monitor.x == x && monitor.y == y)
    });
    if let Some(monitor) = positioned {
        return Some(monitor_cursor_geometry(monitor));
    }

    let matching = monitors
        .iter()
        .filter(|monitor| !monitor.disabled)
        .filter(|monitor| monitor_matches_stream(monitor, stream_width, stream_height))
        .collect::<Vec<_>>();
    if matching.len() == 1 {
        return Some(monitor_cursor_geometry(matching[0]));
    }

    if matching.len() > 1 {
        warn!(
            stream_width,
            stream_height,
            matches = matching.len(),
            "cursor telemetry disabled because the selected monitor is ambiguous"
        );
    } else {
        warn!(
            stream_width,
            stream_height,
            "cursor telemetry disabled because the selected monitor geometry was not resolved"
        );
    }
    None
}

fn monitor_cursor_geometry(monitor: &crate::hyprland::MonitorGeometry) -> CursorCaptureGeometry {
    CursorCaptureGeometry {
        origin_x: f64::from(monitor.x),
        origin_y: f64::from(monitor.y),
        width: f64::from(monitor.width),
        height: f64::from(monitor.height),
    }
}

fn monitor_matches_stream(
    monitor: &crate::hyprland::MonitorGeometry,
    stream_width: u32,
    stream_height: u32,
) -> bool {
    let (logical_width, logical_height) = if monitor.transform % 2 == 1 {
        (monitor.height, monitor.width)
    } else {
        (monitor.width, monitor.height)
    };
    let scaled_width = (f64::from(logical_width) * monitor.scale).round() as u32;
    let scaled_height = (f64::from(logical_height) * monitor.scale).round() as u32;

    dimensions_match(stream_width, stream_height, logical_width, logical_height)
        || dimensions_match(stream_width, stream_height, scaled_width, scaled_height)
}

fn dimensions_match(
    left_width: u32,
    left_height: u32,
    right_width: u32,
    right_height: u32,
) -> bool {
    left_width.abs_diff(right_width) <= 1 && left_height.abs_diff(right_height) <= 1
}

struct CursorTelemetryCapture {
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    buttons: Arc<Mutex<crate::cursor_buttons::CursorButtons>>,
    pause_generation: Arc<AtomicU64>,
    samples: Arc<Mutex<Vec<CursorTelemetryPoint>>>,
    output_path: PathBuf,
    handle: Option<JoinHandle<()>>,
}

const CURSOR_POLL_INTERVAL_MS: u64 = 16;

impl CursorTelemetryCapture {
    fn start(
        output_path: PathBuf,
        geometry: CursorCaptureGeometry,
        enabled: bool,
        timeline: crate::media::CaptureTimeline,
    ) -> Option<Self> {
        if !enabled {
            return None;
        }
        if geometry.width <= 0.0 || geometry.height <= 0.0 {
            return None;
        }
        let stop = Arc::new(AtomicBool::new(false));
        let paused = Arc::new(AtomicBool::new(false));
        let samples = Arc::new(Mutex::new(Vec::new()));
        let thread_stop = Arc::clone(&stop);
        let thread_paused = Arc::clone(&paused);
        let thread_samples = Arc::clone(&samples);
        let buttons = Arc::new(Mutex::new(crate::cursor_buttons::CursorButtons::default()));
        let thread_buttons = Arc::clone(&buttons);
        let pause_generation = Arc::new(AtomicU64::new(0));
        let thread_generation = Arc::clone(&pause_generation);
        let handle = std::thread::spawn(move || {
            while !thread_stop.load(Ordering::Acquire) {
                // Drain during pause too, so paused clicks never replay on resume.
                let generation = thread_generation.load(Ordering::Acquire);
                let presses = thread_buttons
                    .lock()
                    .map(|mut buttons| buttons.poll())
                    .unwrap_or_default();
                if thread_paused.load(Ordering::Acquire) || timeline.time_ms().is_none() {
                    std::thread::sleep(Duration::from_millis(CURSOR_POLL_INTERVAL_MS));
                    continue;
                }
                if let Ok(position) = crate::hyprland::sample_cursor() {
                    let (cx, cy, visible) = normalize_cursor_position(&position, geometry);
                    let Some(time_ms) = timeline.time_ms().filter(|_| {
                        !thread_paused.load(Ordering::Acquire)
                            && generation == thread_generation.load(Ordering::Acquire)
                    }) else {
                        continue;
                    };
                    if let Ok(mut samples) = thread_samples.lock() {
                        for press in presses {
                            samples.push(CursorTelemetryPoint {
                                time_ms,
                                cx,
                                cy,
                                visible,
                                interaction_type: Some(press.to_owned()),
                                cursor_type: Some("arrow".to_owned()),
                            });
                        }
                        samples.push(CursorTelemetryPoint {
                            time_ms,
                            cx,
                            cy,
                            visible,
                            interaction_type: Some("move".to_owned()),
                            cursor_type: Some("arrow".to_owned()),
                        });
                    }
                }
                std::thread::sleep(Duration::from_millis(CURSOR_POLL_INTERVAL_MS));
            }
        });
        Some(Self {
            stop,
            paused,
            samples,
            buttons,
            pause_generation,
            output_path,
            handle: Some(handle),
        })
    }

    fn pause(&self) {
        self.paused.store(true, Ordering::Release);
        self.pause_generation.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut buttons) = self.buttons.lock() {
            buttons.poll();
        }
    }

    fn resume(&self) {
        if let Ok(mut buttons) = self.buttons.lock() {
            buttons.poll();
        }
        self.pause_generation.fetch_add(1, Ordering::AcqRel);
        self.paused.store(false, Ordering::Release);
    }

    fn request_stop(&self) {
        self.stop.store(true, Ordering::Release);
    }

    fn finish(mut self, final_time_ms: Option<u64>) -> Result<(), String> {
        self.request_stop();
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
        let mut samples = self
            .samples
            .lock()
            .map(|samples| samples.clone())
            .unwrap_or_default();
        if samples.is_empty() {
            return Ok(());
        }
        if let Some(final_time_ms) = final_time_ms {
            if let Some(last_sample) = samples.last().cloned() {
                if final_time_ms > last_sample.time_ms {
                    let mut terminal_sample = last_sample;
                    terminal_sample.time_ms = final_time_ms;
                    samples.push(terminal_sample);
                }
            }
        }
        let result = serde_json::to_vec(&samples)
            .map_err(|error| error.to_string())
            .and_then(|data| atomic_write_cursor(&self.output_path, &data));
        if let Err(error) = &result {
            warn!(%error, "failed to persist cursor telemetry");
        }
        result
    }
}

fn normalize_cursor_position(
    position: &crate::hyprland::CursorPosition,
    geometry: CursorCaptureGeometry,
) -> (f32, f32, bool) {
    let local_x = position.x - geometry.origin_x;
    let local_y = position.y - geometry.origin_y;
    let visible =
        local_x >= 0.0 && local_y >= 0.0 && local_x <= geometry.width && local_y <= geometry.height;
    (
        (local_x / geometry.width).clamp(0.0, 1.0) as f32,
        (local_y / geometry.height).clamp(0.0, 1.0) as f32,
        visible,
    )
}

impl Drop for CursorTelemetryCapture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

fn atomic_write_cursor(path: &Path, data: &[u8]) -> Result<(), String> {
    let temporary = path.with_file_name(format!(
        ".{}.tmp-{}",
        path.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("cursor.json"),
        std::process::id()
    ));
    fs::write(&temporary, data).map_err(|error| error.to_string())?;
    fs::rename(&temporary, path).map_err(|error| error.to_string())
}

pub fn recording_directory(requested: Option<&str>) -> Result<PathBuf, AppError> {
    if let Some(path) = requested.filter(|value| !value.trim().is_empty()) {
        return Ok(PathBuf::from(path));
    }

    if let Some(path) = std::env::var_os("XDG_VIDEOS_DIR") {
        return Ok(PathBuf::from(path).join("ScreenRecorder"));
    }

    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| AppError::Io("HOME is not set".to_owned()))?;
    Ok(home.join("Videos").join("ScreenRecorder"))
}

fn validate_config(config: &RecordingConfig) -> Result<(), AppError> {
    if !matches!(config.fps, 30 | 60) {
        return Err(AppError::InvalidConfig(
            "fps must be either 30 or 60".to_owned(),
        ));
    }
    if !matches!(
        config.cursor_mode.as_str(),
        "embedded" | "metadata" | "hidden"
    ) {
        return Err(AppError::InvalidConfig(
            "cursor mode must be embedded, metadata, or hidden".to_owned(),
        ));
    }
    if let CaptureSource::Region { width, height, .. } = config.source {
        if width == 0 || height == 0 {
            return Err(AppError::InvalidConfig(
                "region dimensions must be greater than zero".to_owned(),
            ));
        }
    }
    Ok(())
}

fn ensure_state(state: &RecordingState, expected: RecordingState) -> Result<(), AppError> {
    if std::mem::discriminant(state) == std::mem::discriminant(&expected) {
        Ok(())
    } else {
        Err(AppError::InvalidState(format!(
            "expected {expected:?}, got {state:?}"
        )))
    }
}

fn mark_manifest_failed(
    store: &MediaStore,
    paths: &SessionPaths,
    manifest: &mut SessionManifest,
    code: &str,
    cause: &str,
) {
    let _ = transition_manifest_state(manifest, SessionState::Failed);
    manifest.finished_at = Some(timestamp());
    manifest
        .diagnostics
        .push(MediaStore::diagnostic(code, cause.to_owned()));
    let _ = store.write_manifest(paths, manifest);
}

fn transition_manifest_state(
    manifest: &mut SessionManifest,
    next: SessionState,
) -> Result<(), AppError> {
    manifest.state = crate::runtime::session::transition(&manifest.state, next)
        .map_err(|error| AppError::InvalidState(error.message))?;
    Ok(())
}

fn relative_path(paths: &SessionPaths, path: &Path) -> String {
    path.strip_prefix(&paths.root)
        .unwrap_or(path)
        .to_string_lossy()
        .into_owned()
}

fn timestamp() -> String {
    unix_time_ms().to_string()
}

fn make_session_id() -> String {
    static SESSION_COUNTER: AtomicU64 = AtomicU64::new(0);
    let counter = SESSION_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!(
        "recording-{}-{}-{}",
        std::process::id(),
        unix_time_ms(),
        counter
    )
}

fn unix_time_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

#[allow(dead_code)]
fn _path_exists(path: &Path) -> bool {
    path.is_file() || path.is_dir()
}

#[allow(dead_code)]
fn _probe_command(command: &str, args: &[&str]) -> bool {
    Command::new(command)
        .args(args)
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::{
        is_supported_hyprland_environment, is_transient_portal_error, monitor_matches_stream,
        normalize_cursor_position, CursorCaptureGeometry, CursorTelemetryPoint,
    };
    use crate::error::AppError;

    #[test]
    fn retries_portal_faults_but_not_user_cancellation() {
        assert!(is_transient_portal_error(&AppError::Portal(
            "org.freedesktop.DBus.Error.NoReply".to_owned()
        )));
        assert!(!is_transient_portal_error(&AppError::Portal(
            "request cancelled by the user".to_owned()
        )));
        assert!(!is_transient_portal_error(&AppError::Capture(
            "pipeline failed".to_owned()
        )));
    }
    use crate::hyprland::{CursorPosition, MonitorGeometry};

    #[test]
    #[ignore = "requires live Hyprland session"]
    fn mouse_clicks_share_capture_timeline_and_discard_paused_events() {
        use crate::cursor_buttons::{emit_test_event, test_device};
        use gstreamer::prelude::*;
        gstreamer::init().unwrap();
        let pipeline = gstreamer::parse::launch(
            "videotestsrc is-live=true ! identity name=video_encoder ! fakesink sync=true",
        )
        .unwrap()
        .downcast::<gstreamer::Pipeline>()
        .unwrap();
        let timeline = crate::media::CaptureTimeline::attach(&pipeline).unwrap();
        pipeline.set_state(gstreamer::State::Playing).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let geometry = CursorCaptureGeometry {
            origin_x: 0.0,
            origin_y: 0.0,
            width: 1920.0,
            height: 1200.0,
        };
        let capture = super::CursorTelemetryCapture::start(
            directory.path().join("cursor.json"),
            geometry,
            true,
            timeline.clone(),
        )
        .unwrap();
        let (buttons, mut writer) = test_device();
        *capture.buttons.lock().unwrap() = buttons;
        std::thread::sleep(std::time::Duration::from_millis(100));
        let before = timeline.time_ms().unwrap();
        emit_test_event(&mut writer, 1, 0x110, 1);
        std::thread::sleep(std::time::Duration::from_millis(100));
        capture.pause();
        pipeline.set_state(gstreamer::State::Paused).unwrap();
        emit_test_event(&mut writer, 1, 0x111, 1);
        std::thread::sleep(std::time::Duration::from_millis(150));
        pipeline.set_state(gstreamer::State::Playing).unwrap();
        capture.resume();
        emit_test_event(&mut writer, 1, 0x112, 1);
        std::thread::sleep(std::time::Duration::from_millis(100));
        let samples = capture.samples.lock().unwrap().clone();
        capture.finish(timeline.time_ms()).unwrap();
        pipeline.set_state(gstreamer::State::Null).unwrap();
        let clicks: Vec<_> = samples
            .iter()
            .filter(|sample| sample.interaction_type.as_deref() != Some("move"))
            .collect();
        assert_eq!(clicks.len(), 2);
        assert_eq!(clicks[0].interaction_type.as_deref(), Some("click"));
        assert_eq!(clicks[1].interaction_type.as_deref(), Some("middle-click"));
        assert!(clicks[0].time_ms >= before && clicks[0].time_ms < before + 100);
        assert!(
            clicks[1].time_ms - clicks[0].time_ms < 200,
            "pause leaked into click timeline"
        );
    }

    #[test]
    #[ignore = "requires live Hyprland session"]
    fn selected_window_generates_cursor_telemetry_on_hyprland() {
        gstreamer::init().unwrap();
        use super::{CaptureSource, CursorTelemetryCapture, PortalSelection, SourceType};
        let windows = crate::hyprland::window_geometries().unwrap();
        let workspace = crate::hyprland::active_workspace_id().unwrap();
        let window = windows
            .iter()
            .find(|window| window.workspace_id == workspace)
            .expect("live fixture needs a window on active workspace");
        let selection = PortalSelection {
            source_type: Some(SourceType::Window),
            node_id: 0,
            remote_fd: std::fs::File::open("/dev/null").unwrap().into(),
            x: 0,
            y: 0,
            position: Some((0, 0)),
            width: Some(window.width),
            height: Some(window.height),
        };
        let geometry = super::resolve_cursor_geometry(&CaptureSource::Monitor, &selection)
            .expect("portal-selected window should resolve despite requested monitor");
        assert_eq!(geometry.width, f64::from(window.width));
        assert_eq!(geometry.height, f64::from(window.height));
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("cursor.json");
        let pipeline = gstreamer::parse::launch(
            "videotestsrc is-live=true ! identity name=video_encoder ! fakesink sync=true",
        )
        .unwrap()
        .downcast::<gstreamer::Pipeline>()
        .unwrap();
        use gstreamer::prelude::*;
        let timeline = crate::media::CaptureTimeline::attach(&pipeline).unwrap();
        pipeline.set_state(gstreamer::State::Playing).unwrap();
        let capture =
            CursorTelemetryCapture::start(path.clone(), geometry, true, timeline).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(150));
        capture.finish(Some(150)).unwrap();
        pipeline.set_state(gstreamer::State::Null).unwrap();
        let samples: Vec<super::CursorTelemetryPoint> =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert!(!samples.is_empty());
        assert!(samples
            .iter()
            .all(|sample| (0.0..=1.0).contains(&sample.cx) && (0.0..=1.0).contains(&sample.cy)));
    }

    #[test]
    fn routes_cursor_geometry_by_actual_portal_source() {
        use super::{cursor_source_for_selection, CaptureSource, SourceType};
        assert!(matches!(
            cursor_source_for_selection(&CaptureSource::Monitor, Some(SourceType::Window)),
            CaptureSource::Window
        ));
        assert!(matches!(
            cursor_source_for_selection(&CaptureSource::Window, Some(SourceType::Monitor)),
            CaptureSource::Monitor
        ));
        assert!(matches!(
            cursor_source_for_selection(&CaptureSource::Monitor, None),
            CaptureSource::Monitor
        ));
        let region = CaptureSource::Region {
            x: 892,
            y: 31,
            width: 640,
            height: 480,
        };
        assert!(matches!(
            cursor_source_for_selection(&region, Some(SourceType::Window)),
            CaptureSource::Region {
                x: 892,
                y: 31,
                width: 640,
                height: 480
            }
        ));
    }

    #[test]
    fn requires_both_hyprland_and_wayland_environment_markers() {
        assert!(is_supported_hyprland_environment(
            Some(std::ffi::OsStr::new("hyprland")),
            Some(std::ffi::OsStr::new("wayland-1")),
        ));
        assert!(!is_supported_hyprland_environment(
            Some(std::ffi::OsStr::new("hyprland")),
            None,
        ));
        assert!(!is_supported_hyprland_environment(
            None,
            Some(std::ffi::OsStr::new("wayland-1"))
        ));
    }

    #[test]
    fn normalizes_global_cursor_coordinates_to_selected_monitor() {
        let position = CursorPosition {
            x: 3042.0,
            y: 271.0,
            sampled_at_ms: 0,
        };
        let (cx, cy, visible) = normalize_cursor_position(
            &position,
            CursorCaptureGeometry {
                origin_x: 2812.0,
                origin_y: 0.0,
                width: 1920.0,
                height: 1080.0,
            },
        );

        assert!((cx - 0.11979).abs() < 0.0001);
        assert!((cy - 0.25092).abs() < 0.0001);
        assert!(visible);
    }

    #[test]
    fn marks_cursor_outside_selected_monitor_as_hidden() {
        let position = CursorPosition {
            x: 1000.0,
            y: 271.0,
            sampled_at_ms: 0,
        };
        let (cx, cy, visible) = normalize_cursor_position(
            &position,
            CursorCaptureGeometry {
                origin_x: 2812.0,
                origin_y: 0.0,
                width: 1920.0,
                height: 1080.0,
            },
        );

        assert_eq!(cx, 0.0);
        assert!((cy - 0.25092).abs() < 0.0001);
        assert!(!visible);
    }

    #[test]
    fn matches_scaled_monitor_stream_dimensions() {
        let monitor = MonitorGeometry {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            scale: 1.5,
            transform: 0,
            disabled: false,
        };

        assert!(monitor_matches_stream(&monitor, 2880, 1620));
    }

    #[test]
    fn legacy_cursor_telemetry_defaults_to_visible() {
        let point: CursorTelemetryPoint = serde_json::from_str(r#"{"timeMs":0,"cx":0.5,"cy":0.5}"#)
            .expect("legacy telemetry should remain readable");

        assert!(point.visible);
    }
}
