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

/// Output settings shared by the capture and the pause trim.
const ENCODE_ARGS: &[&str] = &[
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-tune",
    "zerolatency",
    "-crf",
    "21",
    // Keyframe every 2 frames: WebKit/GStreamer seeks snap to keyframes, and
    // the editor only shows the bubble when the webcam lands within 120 ms of
    // the target time.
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
];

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

/// The UI only knows the browser's camera label, such as `HD Webcam (V4L2)`,
/// which contains the (possibly truncated) V4L2 card name.
fn match_by_name<'a>(label: &str, nodes: &'a [(String, String)]) -> Option<&'a str> {
    let label = label.trim().to_lowercase();
    nodes
        .iter()
        .filter(|(_, name)| !name.is_empty() && label.contains(&name.to_lowercase()))
        // "USB Camera Pro" must not lose to "USB Camera".
        .rev()
        .max_by_key(|(_, name)| name.len())
        .map(|(node, _)| node.as_str())
}

/// Reads the `-list_formats` output of ffmpeg's V4L2 input.
fn lists_mjpeg(listing: &str) -> bool {
    listing
        .lines()
        .any(|line| line.contains("Compressed:") && line.contains("mjpeg"))
}

/// MJPEG allows 720p30 over USB 2, but not every camera offers it.
fn supports_mjpeg(device: &str) -> bool {
    Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-nostdin",
            "-f",
            "v4l2",
            "-list_formats",
            "all",
            "-i",
            device,
        ])
        .stdin(Stdio::null())
        .output()
        .map(|output| lists_mjpeg(&String::from_utf8_lossy(&output.stderr)))
        .unwrap_or(false)
}

/// Picks the webcam device: requested `/dev/video*` path, `WAYLO_WEBCAM_DEVICE`,
/// requested camera name, then the best V4L2 capture node (external 1080p cameras
/// win over built-in ones).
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
    if let Some(label) = requested {
        let named: Vec<(String, String)> = nodes
            .iter()
            .map(|node| (node.clone(), sysfs_name(node)))
            .collect();
        if let Some(node) = match_by_name(label, &named) {
            return Some(node.to_owned());
        }
    }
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

/// Maps screen pauses (Unix ms) onto the webcam file. Returns the ranges to cut,
/// in seconds from the first webcam frame, and the `timeOffsetMs` of the trimmed
/// file. The screen recording skips paused time, so the webcam has to as well.
fn plan_pause_trim(
    first_frame_ms: f64,
    screen_started_ms: f64,
    pauses: &[(f64, f64)],
) -> (Vec<(f64, f64)>, i64) {
    let mut cuts = Vec::new();
    let mut offset_ms = first_frame_ms - screen_started_ms;
    for &(start, end) in pauses {
        let cut_start = start.max(first_frame_ms);
        if end > cut_start {
            cuts.push((
                (cut_start - first_frame_ms) / 1000.0,
                (end - first_frame_ms) / 1000.0,
            ));
        }
        // A pause before the first webcam frame shortens the lead-in instead.
        offset_ms -= (end.min(first_frame_ms) - start).max(0.0);
    }
    (cuts, offset_ms.round() as i64)
}

fn trim_filter(cuts: &[(f64, f64)]) -> String {
    let paused = cuts
        .iter()
        .map(|(start, end)| format!("gte(t,{start:.3})*lt(t,{end:.3})"))
        .collect::<Vec<_>>()
        .join("+");
    format!("setpts=PTS-STARTPTS,select='not({paused})',setpts=N/30/TB")
}

fn cut_ranges(path: &Path, cuts: &[(f64, f64)]) -> Result<(), String> {
    let trimmed = path.with_extension("trimmed.mp4");
    let status = Command::new("ffmpeg")
        .args(["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i"])
        .arg(path)
        .args(["-vf", &trim_filter(cuts)])
        .args(ENCODE_ARGS)
        .arg(&trimmed)
        .stdin(Stdio::null())
        .status();
    let result = match status {
        Ok(status) if status.success() => {
            std::fs::rename(&trimmed, path).map_err(|error| error.to_string())
        }
        Ok(status) => Err(format!("ffmpeg exited with {status}")),
        Err(error) => Err(error.to_string()),
    };
    if result.is_err() {
        let _ = std::fs::remove_file(&trimmed);
    }
    result
}

impl WebcamResult {
    /// Removes the paused ranges from the file and returns its `timeOffsetMs`.
    /// If trimming fails the untouched file is kept.
    pub fn align_to_screen(&self, screen_started_ms: f64, pauses: &[(f64, f64)]) -> i64 {
        let Some(first_frame_ms) = self.first_frame_unix_ms else {
            return 0;
        };
        let (cuts, offset_ms) = plan_pause_trim(first_frame_ms, screen_started_ms, pauses);
        if !cuts.is_empty() {
            if let Err(error) = cut_ranges(&self.path, &cuts) {
                tracing::warn!(%error, path = %self.path.display(), "could not cut pauses from the webcam");
            }
        }
        offset_ms
    }
}

impl WebcamCapture {
    pub fn start(device: &str, output_path: &Path) -> Result<Self, String> {
        let input_format: &[&str] = if supports_mjpeg(device) {
            &["-input_format", "mjpeg"]
        } else {
            &[]
        };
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
            ])
            .args(input_format)
            .args(["-video_size", "1280x720", "-framerate", "30", "-i", device])
            .args(ENCODE_ARGS)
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
    use super::{
        cut_ranges, lists_mjpeg, match_by_name, parse_start_seconds, plan_pause_trim, trim_filter,
    };

    #[test]
    fn matches_the_camera_picked_in_the_ui() {
        let nodes = [
            ("/dev/video0".to_owned(), "USB Camera".to_owned()),
            ("/dev/video2".to_owned(), "USB Camera Pro".to_owned()),
            ("/dev/video4".to_owned(), String::new()),
        ];
        assert_eq!(
            match_by_name("USB Camera (V4L2)", &nodes),
            Some("/dev/video0")
        );
        assert_eq!(match_by_name("usb camera pro", &nodes), Some("/dev/video2"));
        assert_eq!(match_by_name("Camera 1", &nodes), None);
    }

    #[test]
    fn detects_mjpeg_support() {
        let raw = "[video4linux2,v4l2 @ 0x1] Raw       :     yuyv422 : YUYV 4:2:2 : 640x480";
        let mjpeg = "[video4linux2,v4l2 @ 0x1] Compressed:       mjpeg : Motion-JPEG : 1280x720";
        assert!(!lists_mjpeg(raw));
        assert!(lists_mjpeg(&format!("{raw}\n{mjpeg}")));
    }

    #[test]
    fn cuts_pauses_relative_to_the_first_webcam_frame() {
        let (cuts, offset) = plan_pause_trim(1_000.0, 1_500.0, &[(3_000.0, 5_000.0)]);
        assert_eq!(cuts, vec![(2.0, 4.0)]);
        assert_eq!(offset, -500);
    }

    #[test]
    fn a_pause_before_the_first_frame_shortens_the_lead_in() {
        let (cuts, offset) = plan_pause_trim(5_000.0, 1_000.0, &[(2_000.0, 3_000.0)]);
        assert!(cuts.is_empty());
        assert_eq!(offset, 3_000);
    }

    #[test]
    fn a_pause_around_the_first_frame_is_split() {
        let (cuts, offset) = plan_pause_trim(5_000.0, 1_000.0, &[(4_000.0, 6_000.0)]);
        assert_eq!(cuts, vec![(0.0, 1.0)]);
        assert_eq!(offset, 3_000);
    }

    #[test]
    fn filter_drops_every_paused_range() {
        assert_eq!(
            trim_filter(&[(2.0, 4.0), (6.0, 7.0)]),
            "setpts=PTS-STARTPTS,select='not(gte(t,2.000)*lt(t,4.000)+gte(t,6.000)*lt(t,7.000))',setpts=N/30/TB"
        );
    }

    #[test]
    #[ignore = "needs ffmpeg and WAYLO_TRIM_SAMPLE pointing to a disposable video"]
    fn trims_a_real_file() {
        let path = std::env::var("WAYLO_TRIM_SAMPLE").expect("WAYLO_TRIM_SAMPLE");
        cut_ranges(std::path::Path::new(&path), &[(2.0, 4.0), (6.0, 7.0)]).expect("trim");
    }

    #[test]
    fn parses_ffmpeg_wallclock_start() {
        let line = "  Duration: N/A, start: 1796080000.123456, bitrate: N/A";
        assert_eq!(parse_start_seconds(line), Some(1796080000.123456));
        assert_eq!(parse_start_seconds("Input #0, video4linux2"), None);
    }
}
