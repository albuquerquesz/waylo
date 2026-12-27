//! Native webcam capture for Linux.
//!
//! WebKitGTK's getUserMedia/MediaRecorder path is unreliable, so the webcam is
//! recorded by an `ffmpeg` child process straight from V4L2. The input uses
//! wall-clock timestamps, which lets us report the exact Unix time of the first
//! webcam frame and convert it into the editor's `timeOffsetMs`
//! (`webcamTime = screenTime - offset`).

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub struct WebcamCapture {
    child: Child,
    output_path: PathBuf,
    first_frame_unix_ms: Arc<Mutex<Option<f64>>>,
    stderr_thread: Option<thread::JoinHandle<()>>,
}

pub struct WebcamResult {
    pub path: PathBuf,
    pub first_frame_unix_ms: Option<f64>,
}

fn sysfs_name(node: &str) -> String {
    let index = node.trim_start_matches("/dev/video");
    std::fs::read_to_string(format!("/sys/class/video4linux/video{index}/name"))
        .map(|value| value.trim().to_owned())
        .unwrap_or_default()
}

fn is_capture_node(node: &str) -> bool {
    let index = node.trim_start_matches("/dev/video");
    // V4L2 metadata nodes report index 1; the capture node is index 0.
    std::fs::read_to_string(format!("/sys/class/video4linux/video{index}/index"))
        .map(|value| value.trim() == "0")
        .unwrap_or(true)
}

fn supports_1080p(node: &str) -> bool {
    Command::new("v4l2-ctl")
        .args(["-d", node, "--list-formats-ext"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).contains("1920x1080"))
        .unwrap_or(false)
}

/// Picks the webcam device: explicit request, `WAYLO_WEBCAM_DEVICE`, then the
/// best V4L2 capture node (external 1080p cameras win over built-in ones).
pub fn resolve_device(requested: Option<&str>) -> Option<String> {
    if let Some(device) = requested.filter(|value| value.starts_with("/dev/video")) {
        if Path::new(device).exists() {
            return Some(device.to_owned());
        }
    }
    if let Ok(device) = std::env::var("WAYLO_WEBCAM_DEVICE") {
        if Path::new(&device).exists() {
            return Some(device);
        }
    }
    let mut nodes: Vec<String> = std::fs::read_dir("/dev")
        .ok()?
        .filter_map(Result::ok)
        .map(|entry| entry.path().to_string_lossy().into_owned())
        .filter(|path| path.starts_with("/dev/video"))
        .filter(|path| is_capture_node(path))
        .collect();
    nodes.sort_by_key(|path| {
        path.trim_start_matches("/dev/video")
            .parse::<u32>()
            .unwrap_or(u32::MAX)
    });
    nodes
        .iter()
        .find(|node| supports_1080p(node))
        .or_else(|| nodes.first())
        .cloned()
}

fn parse_start_seconds(line: &str) -> Option<f64> {
    // "  Duration: N/A, start: 1796080000.123456, bitrate: N/A"
    let rest = line.split("start: ").nth(1)?;
    rest.split(',').next()?.trim().parse::<f64>().ok()
}

impl WebcamCapture {
    pub fn start(device: &str, output_path: &Path) -> Result<Self, String> {
        let mut child = Command::new("ffmpeg")
            .args([
                "-hide_banner",
                "-nostdin",
                "-loglevel",
                "info",
                "-y",
                "-use_wallclock_as_timestamps",
                "1",
                "-f",
                "v4l2",
                "-input_format",
                "mjpeg",
                "-video_size",
                "1280x720",
                "-framerate",
                "30",
                "-i",
                device,
                "-an",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-tune",
                "zerolatency",
                "-crf",
                "21",
                // Keyframe every 2 frames: WebKit/GStreamer seeks snap to
                // keyframes, and the editor only shows the bubble when the
                // webcam lands within 120 ms of the target time.
                "-g",
                "2",
                "-keyint_min",
                "1",
                "-pix_fmt",
                "yuv420p",
                "-fps_mode",
                "cfr",
                "-r",
                "30",
                "-movflags",
                "+faststart",
            ])
            .arg(output_path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| format!("could not start ffmpeg for the webcam: {error}"))?;

        let first_frame_unix_ms = Arc::new(Mutex::new(None));
        let stderr = child.stderr.take();
        let shared = first_frame_unix_ms.clone();
        let stderr_thread = stderr.map(|stderr| {
            thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    if let Some(seconds) = parse_start_seconds(&line) {
                        if let Ok(mut slot) = shared.lock() {
                            if slot.is_none() {
                                *slot = Some(seconds * 1000.0);
                            }
                        }
                    } else if line.contains("Error") || line.contains("busy") {
                        tracing::warn!(line = %line, "webcam ffmpeg");
                    }
                }
            })
        });

        tracing::info!(device, path = %output_path.display(), "started native webcam capture");
        Ok(Self {
            child,
            output_path: output_path.to_path_buf(),
            first_frame_unix_ms,
            stderr_thread,
        })
    }

    pub fn is_running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Asks ffmpeg to finish the file (SIGINT) and waits for the moov atom.
    pub fn stop(mut self) -> Option<WebcamResult> {
        let pid = self.child.id().to_string();
        let _ = Command::new("kill").args(["-INT", &pid]).status();
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(30)),
                _ => {
                    let _ = self.child.kill();
                    let _ = self.child.wait();
                    break;
                }
            }
        }
        if let Some(handle) = self.stderr_thread.take() {
            let _ = handle.join();
        }
        let size = std::fs::metadata(&self.output_path)
            .map(|meta| meta.len())
            .unwrap_or(0);
        if size < 1024 {
            tracing::warn!(path = %self.output_path.display(), "webcam capture produced no video");
            return None;
        }
        let first_frame_unix_ms = self.first_frame_unix_ms.lock().ok().and_then(|slot| *slot);
        Some(WebcamResult {
            path: self.output_path.clone(),
            first_frame_unix_ms,
        })
    }

    pub fn cancel(mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_file(&self.output_path);
    }
}

#[cfg(test)]
mod tests {
    use super::parse_start_seconds;

    #[test]
    fn parses_ffmpeg_wallclock_start() {
        let line = "  Duration: N/A, start: 1796080000.123456, bitrate: N/A";
        assert_eq!(parse_start_seconds(line), Some(1796080000.123456));
        assert_eq!(parse_start_seconds("Input #0, video4linux2"), None);
    }
}
