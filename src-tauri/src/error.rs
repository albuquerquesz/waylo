use crate::runtime::errors::{RuntimeError, RuntimeErrorCode};
use serde::Serialize;
use std::collections::BTreeMap;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("capture is already active")]
    CaptureAlreadyActive,
    #[error("no recording is active")]
    NoActiveRecording,
    #[error("invalid recording state: {0}")]
    InvalidState(String),
    #[error("invalid recording configuration: {0}")]
    InvalidConfig(String),
    #[error("unsupported environment: {0}")]
    UnsupportedEnvironment(String),
    #[error("portal error: {0}")]
    Portal(String),
    #[error("capture error: {0}")]
    Capture(String),
    #[error("audio error: {0}")]
    Audio(String),
    #[error("hyprland error: {0}")]
    Hyprland(String),
    #[error("media error: {0}")]
    Media(String),
    #[error("recording finalization failed: {0}")]
    FinalizationFailed(String),
    #[error("recording artifact is invalid: {0}")]
    ArtifactInvalid(String),
    #[error("recording storage failed: {0}")]
    Storage(String),
    #[error("backup of the original file failed: {0}")]
    BackupFailed(String),
    #[error("window operation failed: {0}")]
    Window(String),
    #[error("recording recovery is required: {0}")]
    RecoveryRequired(String),
    #[error("I/O error: {0}")]
    Io(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        self.runtime_error().serialize(serializer)
    }
}

impl AppError {
    pub fn runtime_error(&self) -> RuntimeError {
        let (code, message, action, retryable) = match self {
            Self::CaptureAlreadyActive => (
                RuntimeErrorCode::InvalidTransition,
                "A recording is already in progress.",
                "Stop or cancel the active recording before starting another one.",
                false,
            ),
            Self::NoActiveRecording => (
                RuntimeErrorCode::InvalidTransition,
                "There is no active recording.",
                "Start a recording before using this control.",
                false,
            ),
            Self::InvalidState(_) => (
                RuntimeErrorCode::InvalidTransition,
                "The recording is not in a state that supports this operation.",
                "Wait for the current recording operation to finish and try again.",
                false,
            ),
            Self::InvalidConfig(_) => (
                RuntimeErrorCode::InvalidConfig,
                "The recording configuration is invalid.",
                "Choose a valid source and frame rate, then try again.",
                false,
            ),
            Self::UnsupportedEnvironment(_) => (
                RuntimeErrorCode::UnsupportedEnvironment,
                "This desktop session is not supported for Wayland capture.",
                "Run Waylo inside a Hyprland Wayland session.",
                false,
            ),
            Self::Portal(reason) if is_denial(reason) => (
                RuntimeErrorCode::PortalDenied,
                "Screen sharing permission was denied or cancelled.",
                "Allow screen sharing in the desktop portal and try again.",
                true,
            ),
            Self::Portal(_) => (
                RuntimeErrorCode::PortalUnavailable,
                "The desktop screen-sharing portal is unavailable.",
                "Start xdg-desktop-portal and its Hyprland backend, then try again.",
                true,
            ),
            Self::Capture(_) => (
                RuntimeErrorCode::CaptureFailed,
                "Screen capture could not be started.",
                "Check the desktop portal and retry the recording.",
                true,
            ),
            Self::Audio(_) => (
                RuntimeErrorCode::PipewireUnavailable,
                "The optional audio source is unavailable.",
                "Reconnect the audio device or continue without that audio source.",
                true,
            ),
            Self::Hyprland(_) => (
                RuntimeErrorCode::CaptureFailed,
                "Hyprland cursor or window integration failed.",
                "Retry the operation; video capture can continue without cursor telemetry.",
                true,
            ),
            Self::Media(reason) if is_encoder_error(reason) => (
                RuntimeErrorCode::EncoderUnavailable,
                "An H.264 encoder is unavailable.",
                "Install x264 or a VA-API/NVENC H.264 GStreamer plugin.",
                false,
            ),
            Self::Media(reason) if is_pipewire_error(reason) => (
                RuntimeErrorCode::PipewireUnavailable,
                "PipeWire could not provide a capture stream.",
                "Start PipeWire/WirePlumber and retry the recording.",
                true,
            ),
            Self::Media(_) => (
                RuntimeErrorCode::CaptureFailed,
                "The media pipeline could not be started.",
                "Check PipeWire and GStreamer, then retry the recording.",
                true,
            ),
            Self::FinalizationFailed(_) => (
                RuntimeErrorCode::FinalizationFailed,
                "The recording could not be finalized.",
                "Retry stopping the recording or use the recovery action.",
                true,
            ),
            Self::ArtifactInvalid(_) => (
                RuntimeErrorCode::ArtifactInvalid,
                "The recording file is incomplete or invalid.",
                "Keep the recovery data and retry the recording.",
                false,
            ),
            Self::Storage(_) | Self::Io(_) => (
                RuntimeErrorCode::StorageFailed,
                "The recording could not be saved safely.",
                "Check the recording directory permissions and available disk space.",
                true,
            ),
            Self::BackupFailed(_) => (
                RuntimeErrorCode::BackupFailed,
                "The original file could not be backed up, so the changes were not saved.",
                "Check the folder permissions and available disk space.",
                true,
            ),
            Self::Window(_) => (
                RuntimeErrorCode::WindowFailed,
                "The editor window could not be opened.",
                "Retry opening the editor; the completed recording remains recoverable.",
                true,
            ),
            Self::RecoveryRequired(_) => (
                RuntimeErrorCode::RecoveryRequired,
                "This recording needs recovery before it can be opened.",
                "Review the recovery entry and choose recover or discard.",
                true,
            ),
        };

        let mut error = RuntimeError::new(code, message, Some(action.to_owned()), retryable);
        let mut details = BTreeMap::new();
        details.insert("cause".to_owned(), self.to_string());
        if let Self::Storage(cause) | Self::Io(cause) | Self::BackupFailed(cause) = self {
            if let Some(reason) = storage_failure_reason(cause) {
                details.insert("reason".to_owned(), reason.to_owned());
            }
        }
        error.details = Some(details);
        error
    }
}

pub(crate) fn is_denial(reason: &str) -> bool {
    let reason = reason.to_ascii_lowercase();
    [
        "denied",
        "cancelled",
        "canceled",
        "permission",
        "aborted",
        "notallowed",
        "not_allowed",
        "not allowed",
    ]
    .iter()
    .any(|needle| reason.contains(needle))
}

/// Tells the editors what to ask for. io::Error always prints the code, whatever the language.
fn storage_failure_reason(cause: &str) -> Option<&'static str> {
    let has = |code: i32| cause.contains(&format!("(os error {code})"));
    if [libc::ENOSPC, libc::EDQUOT].into_iter().any(has) {
        Some("disk_full")
    } else if [libc::EACCES, libc::EPERM, libc::EROFS]
        .into_iter()
        .any(has)
    {
        Some("permission_denied")
    } else {
        None
    }
}

fn is_encoder_error(reason: &str) -> bool {
    let reason = reason.to_ascii_lowercase();
    reason.contains("no h.264 encoder is available")
        || reason.contains("no h264 encoder is available")
}

fn is_pipewire_error(reason: &str) -> bool {
    let reason = reason.to_ascii_lowercase();
    reason.contains("pipewire") || reason.contains("pw-")
}

impl From<std::io::Error> for AppError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{AppError, RuntimeErrorCode};

    #[test]
    fn maps_portal_denial_to_a_stable_domain_error() {
        assert_eq!(
            AppError::Portal("org.freedesktop.portal.Error.NotAllowed".to_owned())
                .runtime_error()
                .code,
            RuntimeErrorCode::PortalDenied
        );
    }

    #[test]
    fn maps_pipewire_failures_without_exposing_them_as_generic_capture_errors() {
        assert_eq!(
            AppError::Media("pipewire stream disconnected".to_owned())
                .runtime_error()
                .code,
            RuntimeErrorCode::PipewireUnavailable
        );
    }

    #[test]
    fn maps_encoder_initialization_failures_to_capture_errors() {
        assert_eq!(
            AppError::Media("capture: Can not initialize x264 encoder".to_owned())
                .runtime_error()
                .code,
            RuntimeErrorCode::CaptureFailed
        );
    }

    #[test]
    fn tells_a_full_disk_from_a_folder_without_permission() {
        let reason = |error: AppError| {
            let details = error.runtime_error().details.expect("details should exist");
            details.get("reason").cloned()
        };
        let text = |code| std::io::Error::from_raw_os_error(code).to_string();
        assert_eq!(
            reason(std::io::Error::from_raw_os_error(28).into()).as_deref(),
            Some("disk_full")
        );
        assert_eq!(
            reason(AppError::BackupFailed(format!("{} at path /x", text(13)))).as_deref(),
            Some("permission_denied")
        );
        assert_eq!(
            reason(AppError::Storage(text(30))).as_deref(),
            Some("permission_denied")
        );
        assert_eq!(reason(AppError::Storage("wl-copy failed".into())), None);
    }
}
