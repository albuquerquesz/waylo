use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A capability is deliberately richer than a boolean.  The frontend can
/// disable only the affected feature and show a useful action when a desktop
/// dependency is missing.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityStatus {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_action: Option<String>,
}

impl CapabilityStatus {
    pub fn available() -> Self {
        Self {
            available: true,
            reason: None,
            user_action: None,
        }
    }

    pub fn unavailable(reason: impl Into<String>, user_action: impl Into<String>) -> Self {
        Self {
            available: false,
            reason: Some(reason.into()),
            user_action: Some(user_action.into()),
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeCapabilities {
    pub platform: String,
    pub wayland_session: bool,
    pub compositor: Option<String>,
    pub compositor_supported: bool,
    pub portal: CapabilityStatus,
    pub pipewire: CapabilityStatus,
    pub gstreamer: CapabilityStatus,
    pub h264_encoder: CapabilityStatus,
    pub monitor_capture: CapabilityStatus,
    pub window_capture: CapabilityStatus,
    pub region_capture: CapabilityStatus,
    pub microphone: CapabilityStatus,
    pub system_audio: CapabilityStatus,
    pub cursor_telemetry: CapabilityStatus,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecordingArtifact {
    pub session_id: String,
    pub video_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub microphone_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system_audio_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor_telemetry_path: Option<String>,
    pub manifest_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub webcam_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub webcam_time_offset_ms: Option<i64>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SessionState {
    Idle,
    Starting,
    Recording,
    Paused,
    Stopping,
    Completed,
    Failed,
    Cancelling,
    Cancelled,
}

impl SessionState {
    pub fn is_final(&self) -> bool {
        // Failed sessions retain their manifest and partial artifact so the
        // recovery scanner can offer a safe retry or discard action.
        matches!(self, Self::Completed | Self::Cancelled)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeDiagnostic {
    pub code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<std::collections::BTreeMap<String, String>>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionManifest {
    pub schema_version: u32,
    pub session_id: String,
    pub state: SessionState,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<String>,
    pub config: Value,
    pub artifacts: ManifestArtifacts,
    #[serde(default)]
    pub diagnostics: Vec<RuntimeDiagnostic>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestArtifacts {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub microphone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system_audio: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor_telemetry: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingSession {
    pub session_id: String,
    pub state: SessionState,
    pub config: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifact: Option<RecordingArtifact>,
    #[serde(default)]
    pub diagnostics: Vec<RuntimeDiagnostic>,
}

pub const MANIFEST_SCHEMA_VERSION: u32 = 1;
