use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RuntimeErrorCode {
    UnsupportedEnvironment,
    PortalUnavailable,
    PortalDenied,
    PipewireUnavailable,
    EncoderUnavailable,
    InvalidConfig,
    InvalidTransition,
    CaptureFailed,
    FinalizationFailed,
    ArtifactInvalid,
    StorageFailed,
    BackupFailed,
    WindowFailed,
    RecoveryRequired,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeError {
    pub code: RuntimeErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_action: Option<String>,
    pub retryable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<BTreeMap<String, String>>,
}

impl RuntimeError {
    pub fn new(
        code: RuntimeErrorCode,
        message: impl Into<String>,
        user_action: Option<impl Into<String>>,
        retryable: bool,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            user_action: user_action.map(Into::into),
            retryable,
            details: None,
        }
    }

    pub fn with_detail(mut self, key: impl Into<String>, value: impl Into<String>) -> Self {
        self.details
            .get_or_insert_with(BTreeMap::new)
            .insert(key.into(), value.into());
        self
    }
}

#[cfg(test)]
mod tests {
    use super::{RuntimeError, RuntimeErrorCode};

    #[test]
    fn serializes_stable_machine_readable_error() {
        let error = RuntimeError::new(
            RuntimeErrorCode::PortalDenied,
            "Screen sharing permission was denied.",
            Some("Allow screen sharing in the desktop portal and try again."),
            true,
        );
        let value = serde_json::to_value(error).expect("runtime error should serialize");
        assert_eq!(value["code"], "portal_denied");
        assert_eq!(value["retryable"], true);
        assert!(value["message"].is_string());
    }
}
