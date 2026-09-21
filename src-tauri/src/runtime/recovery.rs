use super::media_store::MediaStore;
use super::types::{SessionManifest, SessionState, MANIFEST_SCHEMA_VERSION};
use crate::error::AppError;
use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RecoveryDisposition {
    Recoverable,
    Invalid,
    Discardable,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryCandidate {
    pub session_id: String,
    pub manifest_path: String,
    pub state: SessionState,
    pub disposition: RecoveryDisposition,
    pub reason: String,
}

pub fn scan(root: &Path) -> Result<Vec<RecoveryCandidate>, AppError> {
    if !root.exists() {
        return Ok(Vec::new());
    }
    let store = MediaStore::new(root)?;
    let mut candidates = Vec::new();
    for entry in fs::read_dir(root).map_err(|error| AppError::Io(error.to_string()))? {
        let entry = entry.map_err(|error| AppError::Io(error.to_string()))?;
        let directory = entry.path();
        if !directory.is_dir() {
            continue;
        }
        let manifest_path = directory.join("manifest.json");
        if !manifest_path.is_file() {
            continue;
        }
        let manifest: SessionManifest = match serde_json::from_slice(
            &fs::read(&manifest_path).map_err(|error| AppError::Io(error.to_string()))?,
        ) {
            Ok(manifest) => manifest,
            Err(_) => {
                candidates.push(RecoveryCandidate {
                    session_id: directory
                        .file_name()
                        .and_then(|name| name.to_str())
                        .unwrap_or("unknown")
                        .to_owned(),
                    manifest_path: manifest_path.to_string_lossy().into_owned(),
                    state: SessionState::Failed,
                    disposition: RecoveryDisposition::Invalid,
                    reason: "manifest.json is not valid runtime data".to_owned(),
                });
                continue;
            }
        };
        if manifest.state.is_final() {
            continue;
        }

        if manifest.schema_version != MANIFEST_SCHEMA_VERSION {
            candidates.push(RecoveryCandidate {
                session_id: manifest.session_id,
                manifest_path: manifest_path.to_string_lossy().into_owned(),
                state: SessionState::Failed,
                disposition: RecoveryDisposition::Invalid,
                reason: "manifest schema version is not supported".to_owned(),
            });
            continue;
        }

        let directory_id = directory
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default();
        let session_id = manifest.session_id.clone();
        if session_id != directory_id {
            candidates.push(RecoveryCandidate {
                session_id,
                manifest_path: manifest_path.to_string_lossy().into_owned(),
                state: manifest.state,
                disposition: RecoveryDisposition::Invalid,
                reason: "manifest session id does not match its directory".to_owned(),
            });
            continue;
        }
        let paths = match store.existing_session_paths(&session_id) {
            Ok(paths) => paths,
            Err(_) => {
                candidates.push(RecoveryCandidate {
                    session_id,
                    manifest_path: manifest_path.to_string_lossy().into_owned(),
                    state: manifest.state,
                    disposition: RecoveryDisposition::Invalid,
                    reason: "manifest contains an invalid session id".to_owned(),
                });
                continue;
            }
        };
        let video_path = match manifest.artifacts.video.as_deref() {
            Some(path) => match safe_child_path(&paths.root, path) {
                Some(path) => path,
                None => {
                    candidates.push(RecoveryCandidate {
                        session_id,
                        manifest_path: manifest_path.to_string_lossy().into_owned(),
                        state: manifest.state,
                        disposition: RecoveryDisposition::Invalid,
                        reason: "manifest points outside its session directory".to_owned(),
                    });
                    continue;
                }
            },
            None => paths.video_temp.clone(),
        };
        let disposition = if paths.video_final.is_file() {
            if store.validate_video(&paths.video_final).is_ok() {
                RecoveryDisposition::Recoverable
            } else {
                RecoveryDisposition::Invalid
            }
        } else if video_path.is_file()
            && fs::metadata(&video_path)
                .map(|meta| meta.len() > 0)
                .unwrap_or(false)
        {
            RecoveryDisposition::Recoverable
        } else {
            RecoveryDisposition::Discardable
        };
        let reason = match disposition {
            RecoveryDisposition::Recoverable => {
                "a recording artifact can be inspected or retried".to_owned()
            }
            RecoveryDisposition::Invalid => "the recorded MP4 is not valid".to_owned(),
            RecoveryDisposition::Discardable => "no usable recording artifact was found".to_owned(),
        };
        candidates.push(RecoveryCandidate {
            session_id,
            manifest_path: manifest_path.to_string_lossy().into_owned(),
            state: manifest.state,
            disposition,
            reason,
        });
    }
    candidates.sort_by(|left, right| left.session_id.cmp(&right.session_id));
    Ok(candidates)
}

fn safe_child_path(root: &Path, relative: &str) -> Option<std::path::PathBuf> {
    let path = Path::new(relative);
    if path.is_absolute()
        || path.components().any(|component| {
            matches!(
                component,
                std::path::Component::Prefix(_)
                    | std::path::Component::RootDir
                    | std::path::Component::ParentDir
            )
        })
    {
        return None;
    }
    Some(root.join(path))
}

#[cfg(test)]
mod tests {
    use super::{scan, RecoveryDisposition};
    use crate::runtime::types::{
        ManifestArtifacts, SessionManifest, SessionState, MANIFEST_SCHEMA_VERSION,
    };
    use serde_json::json;
    use std::fs;

    #[test]
    fn classifies_incomplete_manifest_without_deleting_it() {
        let root =
            std::env::temp_dir().join(format!("screen-recorder-recovery-{}", std::process::id()));
        let session = root.join("recording-recovery");
        fs::create_dir_all(&session).expect("session directory should exist");
        let manifest = SessionManifest {
            schema_version: MANIFEST_SCHEMA_VERSION,
            session_id: "recording-recovery".to_owned(),
            state: SessionState::Recording,
            created_at: "now".to_owned(),
            started_at: Some("now".to_owned()),
            finished_at: None,
            config: json!({}),
            artifacts: ManifestArtifacts {
                video: Some("capture.mp4.partial".to_owned()),
                ..Default::default()
            },
            diagnostics: Vec::new(),
        };
        fs::write(
            session.join("manifest.json"),
            serde_json::to_vec(&manifest).expect("manifest should serialize"),
        )
        .expect("manifest should write");
        fs::write(session.join("capture.mp4.partial"), [1, 2, 3]).expect("partial should write");

        let candidates = scan(&root).expect("scan should succeed");
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].disposition, RecoveryDisposition::Recoverable);
        assert!(session.join("manifest.json").is_file());
        let _ = fs::remove_dir_all(root);
    }
}
