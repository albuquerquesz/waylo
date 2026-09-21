use super::errors::{RuntimeError, RuntimeErrorCode};
use super::types::SessionState;

/// The only place that defines the recording lifecycle.  Keeping this table
/// pure makes invalid transitions testable without a portal, PipeWire, or a
/// desktop session.
pub fn can_transition(from: &SessionState, to: &SessionState) -> bool {
    matches!(
        (from, to),
        (SessionState::Idle, SessionState::Starting)
            | (SessionState::Starting, SessionState::Recording)
            | (SessionState::Starting, SessionState::Cancelling)
            | (SessionState::Starting, SessionState::Failed)
            | (SessionState::Recording, SessionState::Paused)
            | (SessionState::Recording, SessionState::Stopping)
            | (SessionState::Recording, SessionState::Cancelling)
            | (SessionState::Recording, SessionState::Failed)
            | (SessionState::Paused, SessionState::Recording)
            | (SessionState::Paused, SessionState::Stopping)
            | (SessionState::Paused, SessionState::Cancelling)
            | (SessionState::Paused, SessionState::Failed)
            | (SessionState::Stopping, SessionState::Completed)
            | (SessionState::Stopping, SessionState::Failed)
            | (SessionState::Cancelling, SessionState::Cancelled)
            | (SessionState::Cancelling, SessionState::Failed)
            | (SessionState::Failed, SessionState::Stopping)
    )
}

pub fn transition(from: &SessionState, to: SessionState) -> Result<SessionState, RuntimeError> {
    if can_transition(from, &to) {
        return Ok(to);
    }

    Err(RuntimeError::new(
        RuntimeErrorCode::InvalidTransition,
        format!("Cannot transition recording from {from:?} to {to:?}."),
        Some("Wait for the current recording operation to finish."),
        false,
    ))
}

#[cfg(test)]
mod tests {
    use super::{can_transition, transition};
    use crate::runtime::types::SessionState;

    #[test]
    fn accepts_the_happy_path() {
        let states = [
            SessionState::Idle,
            SessionState::Starting,
            SessionState::Recording,
            SessionState::Paused,
            SessionState::Recording,
            SessionState::Stopping,
            SessionState::Completed,
        ];

        for pair in states.windows(2) {
            assert!(can_transition(&pair[0], &pair[1]));
        }
    }

    #[test]
    fn rejects_starting_again_after_recording() {
        let result = transition(&SessionState::Recording, SessionState::Starting);
        assert_eq!(
            result.expect_err("transition should fail").code,
            super::super::errors::RuntimeErrorCode::InvalidTransition
        );
    }

    #[test]
    fn final_states_do_not_reopen() {
        assert!(!can_transition(
            &SessionState::Completed,
            &SessionState::Recording
        ));
        assert!(!can_transition(
            &SessionState::Cancelled,
            &SessionState::Starting
        ));
    }
}
