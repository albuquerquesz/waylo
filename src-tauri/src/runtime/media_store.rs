use super::types::{
    ManifestArtifacts, RecordingArtifact, RuntimeDiagnostic, SessionManifest, SessionState,
    MANIFEST_SCHEMA_VERSION,
};
use crate::capture::RecordingConfig;
use crate::error::AppError;
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug)]
pub struct MediaStore {
    root: PathBuf,
}

#[derive(Clone, Debug)]
pub struct SessionPaths {
    pub root: PathBuf,
    pub video_temp: PathBuf,
    pub video_final: PathBuf,
    pub microphone: PathBuf,
    pub system_audio: PathBuf,
    pub cursor_telemetry: PathBuf,
    pub manifest: PathBuf,
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize, PartialEq)]
pub struct VideoValidation {
    pub size_bytes: u64,
    pub codec: String,
    pub width: u32,
    pub height: u32,
    pub duration_ms: u64,
}

impl MediaStore {
    pub fn new(root: impl Into<PathBuf>) -> Result<Self, AppError> {
        let root = root.into();
        fs::create_dir_all(&root).map_err(|error| AppError::Io(error.to_string()))?;
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn session_paths(&self, session_id: &str) -> Result<SessionPaths, AppError> {
        validate_session_id(session_id)?;
        let root = self.root.join(session_id);
        fs::create_dir_all(&root).map_err(|error| AppError::Io(error.to_string()))?;
        Ok(self.paths_for_root(root))
    }

    pub fn existing_session_paths(&self, session_id: &str) -> Result<SessionPaths, AppError> {
        validate_session_id(session_id)?;
        Ok(self.paths_for_root(self.root.join(session_id)))
    }

    fn paths_for_root(&self, root: PathBuf) -> SessionPaths {
        SessionPaths {
            video_temp: root.join("capture.mp4.partial"),
            video_final: root.join("capture.mp4"),
            microphone: root.join("microphone.wav"),
            system_audio: root.join("system-audio.wav"),
            cursor_telemetry: root.join("cursor.json"),
            manifest: root.join("manifest.json"),
            root,
        }
    }

    pub fn initial_manifest(
        &self,
        session_id: &str,
        config: &RecordingConfig,
        paths: &SessionPaths,
    ) -> Result<SessionManifest, AppError> {
        Ok(SessionManifest {
            schema_version: MANIFEST_SCHEMA_VERSION,
            session_id: session_id.to_owned(),
            state: SessionState::Starting,
            created_at: timestamp(),
            started_at: None,
            finished_at: None,
            config: serde_json::to_value(config).map_err(|error| {
                AppError::Storage(format!("could not serialize config: {error}"))
            })?,
            artifacts: ManifestArtifacts {
                video: Some(relative_path(paths, &paths.video_temp)),
                microphone: None,
                system_audio: None,
                cursor_telemetry: Some(relative_path(paths, &paths.cursor_telemetry)),
            },
            diagnostics: Vec::new(),
        })
    }

    pub fn write_manifest(
        &self,
        paths: &SessionPaths,
        manifest: &SessionManifest,
    ) -> Result<(), AppError> {
        let data = serde_json::to_vec_pretty(manifest)
            .map_err(|error| AppError::Storage(format!("could not serialize manifest: {error}")))?;
        atomic_write(&paths.manifest, &data)
    }

    pub fn promote_video(&self, paths: &SessionPaths) -> Result<(), AppError> {
        if paths.video_final.exists() {
            return Err(AppError::Storage(
                "the final recording artifact already exists".to_owned(),
            ));
        }
        fs::rename(&paths.video_temp, &paths.video_final).map_err(|error| {
            AppError::Storage(format!("could not promote the recording artifact: {error}"))
        })?;
        sync_parent(&paths.video_final);
        Ok(())
    }

    pub fn validate_video(&self, path: &Path) -> Result<VideoValidation, AppError> {
        let metadata = fs::metadata(path).map_err(|error| {
            AppError::ArtifactInvalid(format!("recording file is not readable: {error}"))
        })?;
        if metadata.len() == 0 {
            return Err(AppError::ArtifactInvalid(
                "recording file is empty".to_owned(),
            ));
        }

        if let Some(result) = validate_with_ffprobe(path, metadata.len()) {
            return result;
        }

        // ffprobe is not guaranteed to be bundled in an AppImage. The
        // structural validator is intentionally conservative and keeps the
        // file recoverable when a richer inspector is not installed.
        let mut file = File::open(path).map_err(|error| {
            AppError::ArtifactInvalid(format!("recording file cannot be opened: {error}"))
        })?;
        if metadata.len() > 64 * 1024 * 1024 {
            return Err(AppError::ArtifactInvalid(
                "recording validation requires ffprobe for large files".to_owned(),
            ));
        }
        let mut data = Vec::with_capacity(metadata.len() as usize);
        file.read_to_end(&mut data).map_err(|error| {
            AppError::ArtifactInvalid(format!("recording file cannot be read: {error}"))
        })?;
        validate_mp4_bytes(&data, metadata.len())
    }

    pub fn artifact_from_paths(
        &self,
        session_id: &str,
        paths: &SessionPaths,
        microphone_path: Option<&Path>,
        system_audio_path: Option<&Path>,
    ) -> RecordingArtifact {
        RecordingArtifact {
            session_id: session_id.to_owned(),
            video_path: paths.video_final.to_string_lossy().into_owned(),
            microphone_path: existing_path(microphone_path),
            system_audio_path: existing_path(system_audio_path),
            cursor_telemetry_path: existing_path(Some(&paths.cursor_telemetry)),
            manifest_path: paths.manifest.to_string_lossy().into_owned(),
            webcam_path: None,
            webcam_time_offset_ms: None,
        }
    }

    pub fn diagnostic(code: impl Into<String>, message: impl Into<String>) -> RuntimeDiagnostic {
        RuntimeDiagnostic {
            code: code.into(),
            message: message.into(),
            details: None,
        }
    }

    pub fn remove_temporary_files(&self, paths: &SessionPaths) -> Result<(), AppError> {
        for path in [
            &paths.video_temp,
            &paths.microphone,
            &paths.system_audio,
            &paths.cursor_telemetry,
        ] {
            if path.is_file() {
                fs::remove_file(path).map_err(|error| AppError::Io(error.to_string()))?;
            }
        }
        Ok(())
    }
}

fn existing_path(path: Option<&Path>) -> Option<String> {
    path.filter(|path| path.is_file())
        .map(|path| path.to_string_lossy().into_owned())
}

fn validate_session_id(session_id: &str) -> Result<(), AppError> {
    if session_id.is_empty()
        || session_id == "."
        || session_id == ".."
        || session_id.contains('/')
        || session_id.contains('\\')
    {
        return Err(AppError::Storage("invalid recording session id".to_owned()));
    }
    Ok(())
}

fn relative_path(paths: &SessionPaths, path: &Path) -> String {
    path.strip_prefix(&paths.root)
        .unwrap_or(path)
        .to_string_lossy()
        .into_owned()
}

fn timestamp() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    millis.to_string()
}

fn atomic_write(path: &Path, data: &[u8]) -> Result<(), AppError> {
    let temporary = path.with_file_name(format!(
        ".{}.tmp-{}",
        path.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("file"),
        std::process::id()
    ));
    let result = (|| -> Result<(), AppError> {
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&temporary)
            .map_err(|error| AppError::Io(error.to_string()))?;
        file.write_all(data)
            .map_err(|error| AppError::Io(error.to_string()))?;
        file.sync_all()
            .map_err(|error| AppError::Io(error.to_string()))?;
        fs::rename(&temporary, path).map_err(|error| AppError::Io(error.to_string()))?;
        sync_parent(path);
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

fn sync_parent(path: &Path) {
    if let Some(parent) = path.parent() {
        if let Ok(directory) = File::open(parent) {
            let _ = directory.sync_all();
        }
    }
}

fn validate_with_ffprobe(
    path: &Path,
    size_bytes: u64,
) -> Option<Result<VideoValidation, AppError>> {
    let output = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name,width,height",
            "-show_entries",
            "format=duration",
            "-of",
            "json",
        ])
        .arg(path)
        .output()
        .ok()?;
    if !output.status.success() {
        return Some(Err(AppError::ArtifactInvalid(
            "ffprobe could not read a valid MP4 video stream".to_owned(),
        )));
    }

    let value: Value = match serde_json::from_slice(&output.stdout) {
        Ok(value) => value,
        Err(error) => {
            return Some(Err(AppError::ArtifactInvalid(format!(
                "video inspection returned invalid data: {error}"
            ))))
        }
    };
    let stream = value
        .get("streams")
        .and_then(Value::as_array)
        .and_then(|streams| streams.first());
    let codec = stream
        .and_then(|stream| stream.get("codec_name"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let width = stream
        .and_then(|stream| stream.get("width"))
        .and_then(Value::as_u64)
        .unwrap_or_default() as u32;
    let height = stream
        .and_then(|stream| stream.get("height"))
        .and_then(Value::as_u64)
        .unwrap_or_default() as u32;
    let duration_seconds = value
        .get("format")
        .and_then(|format| format.get("duration"))
        .and_then(Value::as_str)
        .and_then(|duration| duration.parse::<f64>().ok())
        .unwrap_or_default();
    if codec != "h264"
        || width == 0
        || height == 0
        || !duration_seconds.is_finite()
        || duration_seconds <= 0.0
    {
        return Some(Err(AppError::ArtifactInvalid(
            "MP4 must contain a non-empty H.264 video stream".to_owned(),
        )));
    }

    Some(Ok(VideoValidation {
        size_bytes,
        codec: codec.to_owned(),
        width,
        height,
        duration_ms: (duration_seconds * 1000.0).round() as u64,
    }))
}

#[derive(Clone, Copy, Debug)]
struct Mp4Box {
    kind: [u8; 4],
    payload_start: usize,
    payload_end: usize,
}

fn parse_boxes(data: &[u8], start: usize, end: usize) -> Result<Vec<Mp4Box>, AppError> {
    let mut boxes = Vec::new();
    let mut offset = start;
    while offset < end {
        if end - offset < 8 {
            return Err(AppError::ArtifactInvalid(
                "truncated MP4 box header".to_owned(),
            ));
        }
        let size32 = u32::from_be_bytes(data[offset..offset + 4].try_into().unwrap_or_default());
        let kind = data[offset + 4..offset + 8]
            .try_into()
            .map_err(|_| AppError::ArtifactInvalid("invalid MP4 box type".to_owned()))?;
        let (header_size, box_size) = if size32 == 1 {
            if end - offset < 16 {
                return Err(AppError::ArtifactInvalid(
                    "truncated large MP4 box".to_owned(),
                ));
            }
            let size = u64::from_be_bytes(
                data[offset + 8..offset + 16]
                    .try_into()
                    .map_err(|_| AppError::ArtifactInvalid("invalid MP4 box size".to_owned()))?,
            );
            (
                16usize,
                usize::try_from(size)
                    .map_err(|_| AppError::ArtifactInvalid("MP4 box is too large".to_owned()))?,
            )
        } else if size32 == 0 {
            (8usize, end - offset)
        } else {
            (8usize, size32 as usize)
        };
        if box_size < header_size || box_size > end - offset {
            return Err(AppError::ArtifactInvalid("truncated MP4 box".to_owned()));
        }
        boxes.push(Mp4Box {
            kind,
            payload_start: offset + header_size,
            payload_end: offset + box_size,
        });
        offset += box_size;
    }
    Ok(boxes)
}

fn nested_boxes(data: &[u8], parent: Mp4Box) -> Result<Vec<Mp4Box>, AppError> {
    if matches!(
        &parent.kind,
        b"ftyp" | b"mdat" | b"hdlr" | b"stsd" | b"mvhd" | b"tkhd"
    ) {
        return Ok(Vec::new());
    }
    parse_boxes(data, parent.payload_start, parent.payload_end)
}

fn find_box(data: &[u8], parent: Mp4Box, kind: &[u8; 4]) -> Result<Option<Mp4Box>, AppError> {
    for child in nested_boxes(data, parent)? {
        if &child.kind == kind {
            return Ok(Some(child));
        }
        if let Some(found) = find_box(data, child, kind)? {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

fn has_video_handler(data: &[u8], parent: Mp4Box) -> Result<bool, AppError> {
    for child in nested_boxes(data, parent)? {
        if &child.kind == b"hdlr" && child.payload_end >= child.payload_start + 12 {
            let handler_start = child.payload_start + 8;
            if data.get(handler_start..handler_start + 4) == Some(b"vide") {
                return Ok(true);
            }
        }
        if has_video_handler(data, child)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn has_h264_sample_entry(data: &[u8], parent: Mp4Box) -> Result<bool, AppError> {
    for child in nested_boxes(data, parent)? {
        if &child.kind == b"stsd" && child.payload_end >= child.payload_start + 8 {
            let entries_start = child.payload_start + 8;
            let entries = parse_boxes(data, entries_start, child.payload_end)?;
            if entries
                .iter()
                .any(|entry| matches!(&entry.kind, b"avc1" | b"avc3" | b"encv"))
            {
                return Ok(true);
            }
        }
        if has_h264_sample_entry(data, child)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn h264_dimensions(data: &[u8], parent: Mp4Box) -> Result<Option<(u32, u32)>, AppError> {
    for child in nested_boxes(data, parent)? {
        if &child.kind == b"stsd" && child.payload_end >= child.payload_start + 8 {
            let entries_start = child.payload_start + 8;
            let entries = parse_boxes(data, entries_start, child.payload_end)?;
            for entry in entries {
                if matches!(&entry.kind, b"avc1" | b"avc3" | b"encv") {
                    let payload = &data[entry.payload_start..entry.payload_end];
                    if payload.len() >= 28 {
                        let width = u16::from_be_bytes([payload[24], payload[25]]) as u32;
                        let height = u16::from_be_bytes([payload[26], payload[27]]) as u32;
                        if width > 0 && height > 0 {
                            return Ok(Some((width, height)));
                        }
                    }
                }
            }
        }
        if let Some(dimensions) = h264_dimensions(data, child)? {
            return Ok(Some(dimensions));
        }
    }
    Ok(None)
}

fn parse_mvhd(data: &[u8], mvhd: Mp4Box) -> Result<(u64, u64), AppError> {
    let bytes = &data[mvhd.payload_start..mvhd.payload_end];
    if bytes.len() < 20 {
        return Err(AppError::ArtifactInvalid(
            "truncated MP4 movie header".to_owned(),
        ));
    }
    let version = bytes[0];
    let (timescale_offset, duration_offset, duration_size) = if version == 1 {
        (20usize, 24usize, 8usize)
    } else {
        (12usize, 16usize, 4usize)
    };
    if bytes.len() < duration_offset + duration_size {
        return Err(AppError::ArtifactInvalid(
            "truncated MP4 duration".to_owned(),
        ));
    }
    let timescale = u32::from_be_bytes(
        bytes[timescale_offset..timescale_offset + 4]
            .try_into()
            .unwrap_or_default(),
    ) as u64;
    let duration = if duration_size == 8 {
        u64::from_be_bytes(
            bytes[duration_offset..duration_offset + 8]
                .try_into()
                .unwrap_or_default(),
        )
    } else {
        u32::from_be_bytes(
            bytes[duration_offset..duration_offset + 4]
                .try_into()
                .unwrap_or_default(),
        ) as u64
    };
    Ok((timescale, duration))
}

pub fn validate_mp4_bytes(data: &[u8], size_bytes: u64) -> Result<VideoValidation, AppError> {
    let boxes = parse_boxes(data, 0, data.len())?;
    let ftyp = boxes.iter().any(|item| &item.kind == b"ftyp");
    let moov = boxes.iter().find(|item| &item.kind == b"moov");
    let mdat = boxes.iter().any(|item| &item.kind == b"mdat");
    let Some(moov) = moov else {
        return Err(AppError::ArtifactInvalid(
            "MP4 movie box is missing".to_owned(),
        ));
    };
    if !ftyp || !mdat || !has_video_handler(data, *moov)? || !has_h264_sample_entry(data, *moov)? {
        return Err(AppError::ArtifactInvalid(
            "MP4 does not contain an H.264 video track".to_owned(),
        ));
    }
    let Some((width, height)) = h264_dimensions(data, *moov)? else {
        return Err(AppError::ArtifactInvalid(
            "MP4 video dimensions are missing".to_owned(),
        ));
    };
    let Some(mvhd) = find_box(data, *moov, b"mvhd")? else {
        return Err(AppError::ArtifactInvalid(
            "MP4 movie duration is missing".to_owned(),
        ));
    };
    let (timescale, duration) = parse_mvhd(data, mvhd)?;
    if timescale == 0 || duration == 0 {
        return Err(AppError::ArtifactInvalid(
            "MP4 duration must be greater than zero".to_owned(),
        ));
    }

    Ok(VideoValidation {
        size_bytes,
        codec: "h264".to_owned(),
        width,
        height,
        duration_ms: duration
            .saturating_mul(1000)
            .saturating_add(timescale.saturating_sub(1))
            / timescale,
    })
}

#[cfg(test)]
mod tests {
    use super::{validate_mp4_bytes, MediaStore};
    use crate::capture::{CaptureSource, RecordingConfig};
    use std::fs;

    fn box_bytes(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut result = Vec::with_capacity(payload.len() + 8);
        result.extend_from_slice(&((payload.len() + 8) as u32).to_be_bytes());
        result.extend_from_slice(kind);
        result.extend_from_slice(payload);
        result
    }

    fn fixture() -> Vec<u8> {
        let mut mvhd = vec![0, 0, 0, 0];
        mvhd.extend_from_slice(&[0; 8]);
        mvhd.extend_from_slice(&1000u32.to_be_bytes());
        mvhd.extend_from_slice(&1000u32.to_be_bytes());
        mvhd.extend_from_slice(&[0; 80]);
        let hdlr = [0, 0, 0, 0, 0, 0, 0, 0, b'v', b'i', b'd', b'e'];
        let mut stsd = vec![0, 0, 0, 0, 0, 0, 0, 1];
        let mut avc1_payload = vec![0; 78];
        avc1_payload[24..26].copy_from_slice(&1920u16.to_be_bytes());
        avc1_payload[26..28].copy_from_slice(&1080u16.to_be_bytes());
        stsd.extend_from_slice(&box_bytes(b"avc1", &avc1_payload));
        let stsd = box_bytes(b"stsd", &stsd);
        let stbl = box_bytes(b"stbl", &stsd);
        let minf = box_bytes(b"minf", &stbl);
        let hdlr = box_bytes(b"hdlr", &hdlr);
        let mdia = box_bytes(b"mdia", &[hdlr, minf].concat());
        let trak = box_bytes(b"trak", &mdia);
        [
            box_bytes(b"ftyp", b"isom\0\0\0\x01"),
            box_bytes(b"moov", &[box_bytes(b"mvhd", &mvhd), trak].concat()),
            box_bytes(b"mdat", &[0; 4]),
        ]
        .concat()
    }

    #[test]
    fn rejects_truncated_mp4() {
        assert!(validate_mp4_bytes(b"\0\0\0\x18ftypisom", 12).is_err());
    }

    #[test]
    fn validates_structural_h264_fixture() {
        let bytes = fixture();
        let result = validate_mp4_bytes(&bytes, bytes.len() as u64).expect("fixture should pass");
        assert_eq!(result.codec, "h264");
        assert_eq!((result.width, result.height), (1920, 1080));
        assert!(result.duration_ms > 0);
    }

    #[test]
    fn writes_manifest_atomically_and_keeps_schema_version() {
        let root = tempfile_root();
        let store = MediaStore::new(&root).expect("store should initialize");
        let paths = store
            .session_paths("recording-test")
            .expect("paths should initialize");
        let config = RecordingConfig {
            source: CaptureSource::Monitor,
            fps: 60,
            cursor_mode: "embedded".to_owned(),
            microphone_node: None,
            system_audio_node: None,
            output_directory: Some(root.to_string_lossy().into_owned()),
            webcam_enabled: false,
            webcam_device: None,
        };
        let manifest = store
            .initial_manifest("recording-test", &config, &paths)
            .expect("manifest should initialize");
        store
            .write_manifest(&paths, &manifest)
            .expect("manifest should write");
        let value: serde_json::Value =
            serde_json::from_slice(&fs::read(&paths.manifest).expect("manifest should exist"))
                .expect("manifest should be JSON");
        assert_eq!(value["schemaVersion"], 1);
        let _ = fs::remove_dir_all(root);
    }

    fn tempfile_root() -> std::path::PathBuf {
        std::env::temp_dir().join(format!("waylo-test-{}", std::process::id()))
    }
}
