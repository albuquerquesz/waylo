use crate::capture::{
    CaptureCapabilities, CaptureSession, PortalCapture, RecordingConfig, RecordingState,
    RecordingStatus,
};
use crate::runtime::{RecordingArtifact, RecordingSession, SessionState};
use serde::{Deserialize, Serialize};
use std::sync::atomic::AtomicU32;
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingSessionData {
    pub video_path: String,
    #[serde(default)]
    pub webcam_path: Option<String>,
    #[serde(default)]
    pub time_offset_ms: Option<i64>,
    #[serde(default)]
    pub hide_overlay_cursor_by_default: Option<bool>,
    #[serde(default)]
    pub show_overlay_cursor_by_default: Option<bool>,
}

#[derive(Clone, Default)]
pub struct AppState {
    pub media_server: crate::media_server::MediaServer,
    pub recording: Arc<Mutex<Option<CaptureSession>>>,
    pub starting: Arc<Mutex<bool>>,
    pub stopping: Arc<Mutex<Option<String>>>,
    pub stopping_status: Arc<Mutex<Option<RecordingStatus>>>,
    pub last_artifact: Arc<Mutex<Option<RecordingArtifact>>>,
    pub current_session: Arc<Mutex<Option<RecordingSessionData>>>,
    pub current_project_path: Arc<Mutex<Option<String>>>,
    pub pending_recording_toggles: Arc<AtomicU32>,
    pub export_streams: Arc<Mutex<std::collections::HashMap<String, ExportStreamSession>>>,
    pub owned_export_paths: Arc<Mutex<std::collections::HashSet<std::path::PathBuf>>>,
}

pub struct ExportStreamSession {
    pub temp_path: std::path::PathBuf,
    pub file: std::fs::File,
    pub highest_watermark: u64,
    pub aborted: bool,
}

impl AppState {
    pub fn capabilities() -> CaptureCapabilities {
        CaptureCapabilities::detect()
    }

    pub fn begin_start(&self) -> Result<(), crate::error::AppError> {
        self.reserve_start()
    }

    pub fn abort_start(&self) -> Result<(), crate::error::AppError> {
        self.clear_starting()
    }

    pub fn start_session(
        &self,
        config: RecordingConfig,
        portal_capture: PortalCapture,
    ) -> Result<RecordingStatus, crate::error::AppError> {
        let already_reserved = *self
            .starting
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("starting lock poisoned".into()))?;
        if !already_reserved {
            self.reserve_start()?;
        }
        let mut session = match CaptureSession::start(config, portal_capture) {
            Ok(session) => session,
            Err(error) => {
                let _ = self.clear_starting();
                return Err(error);
            }
        };
        let status = session.status();

        let mut recording = self
            .recording
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("recording lock poisoned".into()))?;
        let has_stopping = self
            .stopping
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("stopping lock poisoned".into()))?
            .is_some();
        if recording.is_some() || has_stopping {
            drop(recording);
            let _ = self.clear_starting();
            let _ = session.cancel();
            return Err(crate::error::AppError::CaptureAlreadyActive);
        }
        *recording = Some(session);
        drop(recording);
        self.clear_starting()?;
        *self
            .last_artifact
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("artifact lock poisoned".into()))? =
            None;
        Ok(status)
    }

    fn reserve_start(&self) -> Result<(), crate::error::AppError> {
        let mut starting = self
            .starting
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("starting lock poisoned".into()))?;
        if *starting {
            return Err(crate::error::AppError::CaptureAlreadyActive);
        }
        *starting = true;
        drop(starting);

        let has_active = self
            .recording
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("recording lock poisoned".into()))?
            .is_some();
        let has_stopping = self
            .stopping
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("stopping lock poisoned".into()))?
            .is_some();
        if has_active || has_stopping {
            self.clear_starting()?;
            return Err(crate::error::AppError::CaptureAlreadyActive);
        }
        Ok(())
    }

    fn clear_starting(&self) -> Result<(), crate::error::AppError> {
        *self
            .starting
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("starting lock poisoned".into()))? =
            false;
        Ok(())
    }

    fn take_session_for_operation(
        &self,
        expected_id: Option<&str>,
        operation_state: RecordingState,
    ) -> Result<CaptureSession, crate::error::AppError> {
        let mut recording = self
            .recording
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("recording lock poisoned".into()))?;
        let session = recording
            .take()
            .ok_or(crate::error::AppError::NoActiveRecording)?;
        let session_id = session.status().session_id;
        if expected_id.is_some_and(|expected| expected != session_id) {
            recording.replace(session);
            return Err(crate::error::AppError::InvalidState(
                "recording session id does not match the active session".into(),
            ));
        }

        let mut stopping = self
            .stopping
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("stopping lock poisoned".into()))?;
        if stopping.is_some() {
            recording.replace(session);
            return Err(crate::error::AppError::InvalidState(
                "recording is already processing another operation".into(),
            ));
        }
        *stopping = Some(session_id);
        drop(stopping);

        let mut operation_status = session.status();
        operation_status.state = operation_state;
        *self.stopping_status.lock().map_err(|_| {
            crate::error::AppError::InvalidState("stopping status lock poisoned".into())
        })? = Some(operation_status);
        Ok(session)
    }

    fn reinsert_after_operation(
        &self,
        session: CaptureSession,
    ) -> Result<(), crate::error::AppError> {
        let mut recording = self
            .recording
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("recording lock poisoned".into()))?;
        recording.replace(session);
        drop(recording);
        self.clear_operation()
    }

    fn clear_operation(&self) -> Result<(), crate::error::AppError> {
        *self
            .stopping
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("stopping lock poisoned".into()))? =
            None;
        *self.stopping_status.lock().map_err(|_| {
            crate::error::AppError::InvalidState("stopping status lock poisoned".into())
        })? = None;
        Ok(())
    }

    pub fn pause_session(
        &self,
        session_id: Option<&str>,
    ) -> Result<RecordingStatus, crate::error::AppError> {
        let mut session = self.take_session_for_operation(session_id, RecordingState::Recording)?;
        let result = session.pause();
        self.reinsert_after_operation(session)?;
        result
    }

    pub fn resume_session(
        &self,
        session_id: Option<&str>,
    ) -> Result<RecordingStatus, crate::error::AppError> {
        let mut session = self.take_session_for_operation(session_id, RecordingState::Paused)?;
        let result = session.resume();
        self.reinsert_after_operation(session)?;
        result
    }

    pub fn stop_session(&self) -> Result<RecordingStatus, crate::error::AppError> {
        let (status, _) = self.stop_session_with_artifact()?;
        Ok(status)
    }

    pub fn stop_session_with_artifact(
        &self,
    ) -> Result<(RecordingStatus, RecordingArtifact), crate::error::AppError> {
        let mut session = self.take_session_for_operation(None, RecordingState::Stopping)?;

        let result = session.stop();
        match result {
            Ok(status) => {
                let Some(artifact) = session.artifact() else {
                    let error = crate::error::AppError::ArtifactInvalid(
                        "completed recording did not produce an artifact".into(),
                    );
                    self.reinsert_after_operation(session)?;
                    return Err(error);
                };
                *self.last_artifact.lock().map_err(|_| {
                    crate::error::AppError::InvalidState("artifact lock poisoned".into())
                })? = Some(artifact.clone());
                self.clear_operation()?;
                Ok((status, artifact))
            }
            Err(error) => {
                self.reinsert_after_operation(session)?;
                Err(error)
            }
        }
    }

    pub fn cancel_session(&self) -> Result<(), crate::error::AppError> {
        let mut session = self.take_session_for_operation(None, RecordingState::Cancelling)?;
        match session.cancel() {
            Ok(()) => {
                self.clear_operation()?;
                Ok(())
            }
            Err(error) => {
                self.reinsert_after_operation(session)?;
                Err(error)
            }
        }
    }

    /// Empty while the session is busy starting, pausing or stopping.
    pub fn lost_audio_sources(&self) -> Vec<&'static str> {
        self.recording
            .lock()
            .ok()
            .and_then(|session| session.as_ref().map(CaptureSession::lost_audio_sources))
            .unwrap_or_default()
    }

    pub fn ensure_session_id(&self, session_id: &str) -> Result<(), crate::error::AppError> {
        let active_id = self
            .recording
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("recording lock poisoned".into()))?
            .as_ref()
            .map(|session| session.status().session_id);
        let stopping_id = self
            .stopping
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("stopping lock poisoned".into()))?
            .as_ref()
            .cloned();
        let completed_id = self
            .last_artifact
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("artifact lock poisoned".into()))?
            .as_ref()
            .map(|artifact| artifact.session_id.clone());
        if [
            active_id.as_deref(),
            stopping_id.as_deref(),
            completed_id.as_deref(),
        ]
        .into_iter()
        .flatten()
        .any(|id| id == session_id)
        {
            Ok(())
        } else {
            Err(crate::error::AppError::InvalidState(
                "recording session id does not match the active session".into(),
            ))
        }
    }

    pub fn is_stopping(&self, session_id: &str) -> Result<bool, crate::error::AppError> {
        let matches_id = self
            .stopping
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("stopping lock poisoned".into()))?
            .as_deref()
            == Some(session_id);
        let is_stop_operation = self
            .stopping_status
            .lock()
            .map_err(|_| {
                crate::error::AppError::InvalidState("stopping status lock poisoned".into())
            })?
            .as_ref()
            .is_some_and(|status| matches!(status.state, RecordingState::Stopping));
        Ok(matches_id && is_stop_operation)
    }

    pub fn wait_for_artifact(
        &self,
        session_id: &str,
    ) -> Result<RecordingArtifact, crate::error::AppError> {
        for _ in 0..300 {
            if let Some(artifact) = self.last_artifact()? {
                if artifact.session_id == session_id {
                    return Ok(artifact);
                }
            }
            if !self.is_stopping(session_id)? {
                return Err(crate::error::AppError::FinalizationFailed(
                    "recording finalization did not complete".into(),
                ));
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        Err(crate::error::AppError::FinalizationFailed(
            "timed out waiting for recording finalization".into(),
        ))
    }

    /// Releases a session whose stop failed so a new recording can start.
    /// Returns the partial artifact when one was preserved.
    pub fn release_failed_session(
        &self,
        session_id: &str,
    ) -> Result<Option<RecordingArtifact>, crate::error::AppError> {
        let mut recording = self
            .recording
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("recording lock poisoned".into()))?;
        let is_failed_match = recording.as_ref().is_some_and(|session| {
            let status = session.status();
            status.session_id == session_id && matches!(status.state, RecordingState::Failed)
        });
        if !is_failed_match {
            return Err(crate::error::AppError::InvalidState(
                "no failed recording session with this id".into(),
            ));
        }
        let session = recording.take();
        drop(recording);
        let artifact = session
            .as_ref()
            .and_then(|session| session.artifact())
            .filter(|artifact| std::path::Path::new(&artifact.video_path).is_file());
        tracing::info!(
            session_id,
            partial = artifact.is_some(),
            "released failed recording session"
        );
        if let Some(artifact) = artifact.as_ref() {
            *self.last_artifact.lock().map_err(|_| {
                crate::error::AppError::InvalidState("artifact lock poisoned".into())
            })? = Some(artifact.clone());
        }
        Ok(artifact)
    }

    pub fn last_artifact(&self) -> Result<Option<RecordingArtifact>, crate::error::AppError> {
        self.last_artifact
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("artifact lock poisoned".into()))
            .map(|artifact| artifact.clone())
    }

    pub fn runtime_session(&self) -> Result<RecordingSession, crate::error::AppError> {
        if let Some(session) = self
            .recording
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("recording lock poisoned".into()))?
            .as_ref()
        {
            return Ok(session.runtime_session());
        }
        if let Some(session) = self
            .stopping_status
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("stopping lock poisoned".into()))?
            .as_ref()
        {
            return Ok(RecordingSession {
                session_id: session.session_id.clone(),
                state: runtime_session_state(&session.state),
                config: serde_json::json!({}),
                started_at: Some(session.started_at_ms.to_string()),
                artifact: None,
                diagnostics: Vec::new(),
            });
        }
        if let Some(artifact) = self.last_artifact()? {
            return Ok(RecordingSession {
                session_id: artifact.session_id.clone(),
                state: SessionState::Completed,
                config: serde_json::json!({}),
                started_at: None,
                artifact: Some(artifact),
                diagnostics: Vec::new(),
            });
        }
        Err(crate::error::AppError::NoActiveRecording)
    }

    pub fn set_current_session(
        &self,
        session: RecordingSessionData,
    ) -> Result<(), crate::error::AppError> {
        let replaces_completed_artifact = self
            .last_artifact
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("artifact lock poisoned".into()))?
            .as_ref()
            .is_some_and(|artifact| artifact.video_path != session.video_path);
        if replaces_completed_artifact {
            *self.last_artifact.lock().map_err(|_| {
                crate::error::AppError::InvalidState("artifact lock poisoned".into())
            })? = None;
        }
        *self
            .current_session
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("session lock poisoned".into()))? =
            Some(session.clone());
        let project_path = self.current_project_path().ok().flatten();
        write_persisted_editor_session(Some(session), project_path);
        Ok(())
    }

    pub fn current_session(&self) -> Result<Option<RecordingSessionData>, crate::error::AppError> {
        let mut guard = self
            .current_session
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("session lock poisoned".into()))?;
        if guard.is_none() {
            if let Some(persisted) = read_persisted_editor_session() {
                if let Some(session) = persisted.current_session {
                    if std::path::Path::new(&session.video_path).is_file() {
                        *guard = Some(session);
                    }
                }
            }
        }
        if guard.is_none() {
            if let Some(video_path) = find_latest_completed_recording_video() {
                *guard = Some(RecordingSessionData {
                    video_path,
                    webcam_path: None,
                    time_offset_ms: None,
                    hide_overlay_cursor_by_default: None,
                    show_overlay_cursor_by_default: None,
                });
            }
        }
        Ok(guard.clone())
    }

    pub fn set_current_project_path(
        &self,
        path: Option<String>,
    ) -> Result<(), crate::error::AppError> {
        *self
            .current_project_path
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("project lock poisoned".into()))? =
            path.clone();
        let current_session = self
            .current_session
            .lock()
            .ok()
            .and_then(|guard| guard.clone());
        write_persisted_editor_session(current_session, path);
        Ok(())
    }

    pub fn current_project_path(&self) -> Result<Option<String>, crate::error::AppError> {
        let mut guard = self
            .current_project_path
            .lock()
            .map_err(|_| crate::error::AppError::InvalidState("project lock poisoned".into()))?;
        if guard.is_none() {
            if let Some(persisted) = read_persisted_editor_session() {
                if let Some(path) = persisted.current_project_path {
                    if std::path::Path::new(&path).is_file() {
                        *guard = Some(path);
                    }
                }
            }
        }
        Ok(guard.clone())
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct PersistedEditorSessionState {
    #[serde(default)]
    pub current_session: Option<RecordingSessionData>,
    #[serde(default)]
    pub current_project_path: Option<String>,
}

fn find_latest_completed_recording_video() -> Option<String> {
    let root = crate::capture::recording_directory(None).ok()?;
    let entries = std::fs::read_dir(root).ok()?;
    let mut best: Option<(std::time::SystemTime, std::path::PathBuf)> = None;
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let candidate = dir.join("capture.mp4");
        if !candidate.is_file() {
            continue;
        }
        let modified = candidate
            .metadata()
            .and_then(|meta| meta.modified())
            .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        if best.as_ref().is_none_or(|(best_time, _)| modified > *best_time) {
            best = Some((modified, candidate));
        }
    }
    best.map(|(_, path)| path.to_string_lossy().into_owned())
}
fn active_editor_session_file_path() -> Option<std::path::PathBuf> {
    crate::capture::recording_directory(None)
        .ok()
        .map(|dir| dir.join("Projects").join(".active-editor-session.json"))
}

#[cfg(not(test))]
fn read_persisted_editor_session() -> Option<PersistedEditorSessionState> {
    let path = active_editor_session_file_path()?;
    let bytes = std::fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

#[cfg(test)]
fn read_persisted_editor_session() -> Option<PersistedEditorSessionState> {
    None
}

#[cfg(not(test))]
fn write_persisted_editor_session(
    current_session: Option<RecordingSessionData>,
    current_project_path: Option<String>,
) {
    let Some(path) = active_editor_session_file_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let payload = PersistedEditorSessionState {
        current_session,
        current_project_path,
    };
    if let Ok(serialized) = serde_json::to_vec_pretty(&payload) {
        let tmp = path.with_file_name(format!(".active-editor-session.json.tmp-{}", std::process::id()));
        if std::fs::write(&tmp, serialized).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}

#[cfg(test)]
fn write_persisted_editor_session(
    _current_session: Option<RecordingSessionData>,
    _current_project_path: Option<String>,
) {
}
fn runtime_session_state(state: &RecordingState) -> SessionState {
    match state {
        RecordingState::Starting => SessionState::Starting,
        RecordingState::Recording => SessionState::Recording,
        RecordingState::Paused => SessionState::Paused,
        RecordingState::Stopping => SessionState::Stopping,
        RecordingState::Completed => SessionState::Completed,
        RecordingState::Failed => SessionState::Failed,
        RecordingState::Cancelling => SessionState::Cancelling,
        RecordingState::Cancelled => SessionState::Cancelled,
    }
}
