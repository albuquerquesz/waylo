use crate::capture::{CaptureSource, PortalSelection};
use crate::error::AppError;
use gstreamer as gst;
use gstreamer::prelude::*;
use serde::Serialize;
use std::os::fd::{AsRawFd, OwnedFd};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tracing::warn;

const PIPELINE_MONITOR_POLL: Duration = Duration::from_millis(250);
const EOS_TIMEOUT: gst::ClockTime = gst::ClockTime::from_seconds(5);
// A failed input may never finish: still try to close its file, but briefly.
const FAILED_INPUT_EOS_TIMEOUT: gst::ClockTime = gst::ClockTime::from_seconds(1);
const FIRST_FRAME_TIMEOUT: Duration = Duration::from_secs(10);
// A captured surface without damage can legitimately stop sending frames, so
// a source gap is only reported. The output side is kept alive by
// imagefreeze, so an output gap means the recording timeline froze.
const SOURCE_GAP_THRESHOLD: Duration = Duration::from_secs(3);
const OUTPUT_STALL_THRESHOLD: Duration = Duration::from_secs(3);
// Resuming a dead input can still deliver what it had queued, so it only counts
// as back after delivering without interruption for this long.
const RECOVERY_THRESHOLD: Duration = Duration::from_secs(1);
const RECOVERY_MAX_GAP: Duration = Duration::from_millis(500);

#[derive(Clone, Debug)]
pub struct MediaFailure {
    pub code: String,
    pub message: String,
}

#[derive(Clone, Debug, Default)]
pub struct MediaStopReport {
    pub failure: Option<MediaFailure>,
    /// Non-fatal events worth keeping in the session manifest.
    pub warnings: Vec<MediaFailure>,
}

pub struct MediaCaptureOptions<'a> {
    pub output_path: &'a Path,
    pub microphone_path: Option<&'a Path>,
    pub system_audio_path: Option<&'a Path>,
    pub microphone_node: Option<&'a str>,
    pub system_audio_node: Option<&'a str>,
}

/// What is wrong with an audio input while the recording goes on.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AudioProblem {
    Stopped,
    /// The sound server moved the recording to another input.
    Switched,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct AudioWarning {
    pub source: &'static str,
    pub problem: AudioProblem,
}

struct PipelineHealth {
    label: String,
    /// Optional inputs can come back, so their stalls never become a failure.
    optional: bool,
    paused: AtomicBool,
    intentional_stop: AtomicBool,
    terminal: AtomicBool,
    waiting_since: Mutex<Instant>,
    last_buffer: Mutex<Option<Instant>>,
    failure: Mutex<Option<MediaFailure>>,
    started: Instant,
    last_source_buffer: Mutex<Option<Instant>>,
    source_gap_since: Mutex<Option<Instant>>,
    output_stalled_since: Mutex<Option<Instant>>,
    recovering_since: Mutex<Option<Instant>>,
    /// The input being recorded: the chosen one, or the first one seen for the default.
    expected_device: Mutex<Option<String>>,
    switched: AtomicBool,
    warnings: Mutex<Vec<MediaFailure>>,
}

impl PipelineHealth {
    fn new(label: impl Into<String>) -> Arc<Self> {
        Arc::new(Self::build(label, false, None))
    }

    fn for_audio(label: impl Into<String>, node: &str) -> Arc<Self> {
        let chosen = !matches!(
            node,
            "" | "default" | "@DEFAULT_SOURCE@" | "@DEFAULT_MONITOR@"
        );
        Arc::new(Self::build(label, true, chosen.then(|| node.to_owned())))
    }

    fn build(label: impl Into<String>, optional: bool, expected_device: Option<String>) -> Self {
        Self {
            label: label.into(),
            optional,
            paused: AtomicBool::new(false),
            intentional_stop: AtomicBool::new(false),
            terminal: AtomicBool::new(false),
            waiting_since: Mutex::new(Instant::now()),
            last_buffer: Mutex::new(None),
            failure: Mutex::new(None),
            started: Instant::now(),
            last_source_buffer: Mutex::new(None),
            source_gap_since: Mutex::new(None),
            output_stalled_since: Mutex::new(None),
            recovering_since: Mutex::new(None),
            expected_device: Mutex::new(expected_device),
            switched: AtomicBool::new(false),
            warnings: Mutex::new(Vec::new()),
        }
    }

    fn elapsed_ms(&self, at: Instant) -> u128 {
        at.saturating_duration_since(self.started).as_millis()
    }

    fn warn_event(&self, code: &str, message: String) {
        warn!(pipeline = %self.label, code, message = %message, "media pipeline event");
        if let Ok(mut warnings) = self.warnings.lock() {
            // Bound the manifest size if a source flaps for a long recording.
            if warnings.len() < 64 {
                warnings.push(MediaFailure {
                    code: code.to_owned(),
                    message,
                });
            }
        }
    }

    fn warnings(&self) -> Vec<MediaFailure> {
        self.warnings
            .lock()
            .map(|warnings| warnings.clone())
            .unwrap_or_default()
    }

    fn record_buffer(&self) {
        self.record_buffer_at(Instant::now());
    }

    fn record_buffer_at(&self, now: Instant) {
        let previous = self
            .last_buffer
            .lock()
            .ok()
            .and_then(|mut last| last.replace(now));
        let Ok(mut stalled_since) = self.output_stalled_since.lock() else {
            return;
        };
        let Some(since) = *stalled_since else {
            return;
        };
        if let (true, Ok(mut recovering_since)) = (self.optional, self.recovering_since.lock()) {
            let continuous = previous
                .is_some_and(|last| now.saturating_duration_since(last) <= RECOVERY_MAX_GAP);
            let start = match *recovering_since {
                Some(start) if continuous => start,
                _ => now,
            };
            *recovering_since = Some(start);
            if now.saturating_duration_since(start) < RECOVERY_THRESHOLD {
                return;
            }
            *recovering_since = None;
        }
        *stalled_since = None;
        tracing::info!(
            pipeline = %self.label,
            stalled_ms = now.saturating_duration_since(since).as_millis() as u64,
            "media pipeline output resumed"
        );
    }

    /// Compares the input in use with the chosen one.
    fn check_device(&self, current: Option<String>) {
        if self.paused.load(Ordering::Acquire) || self.is_intentional_stop() {
            return;
        }
        let Some(current) = current.filter(|name| !name.is_empty()) else {
            return;
        };
        let Ok(mut expected) = self.expected_device.lock() else {
            return;
        };
        let expected = expected.get_or_insert_with(|| current.clone());
        let switched = *expected != current;
        if switched && !self.switched.swap(switched, Ordering::AcqRel) {
            self.warn_event(
                "media_source_switched",
                format!("{} moved from {expected} to {current}", self.label),
            );
        }
        self.switched.store(switched, Ordering::Release);
    }

    fn audio_problem(&self) -> Option<AudioProblem> {
        if self.is_lost() {
            Some(AudioProblem::Stopped)
        } else if self.switched.load(Ordering::Acquire) {
            Some(AudioProblem::Switched)
        } else {
            None
        }
    }

    fn record_source_buffer(&self) {
        let now = Instant::now();
        let previous = self
            .last_source_buffer
            .lock()
            .ok()
            .and_then(|mut last| last.replace(now));
        let gap_since = self
            .source_gap_since
            .lock()
            .ok()
            .and_then(|mut since| since.take());
        if let Some(since) = gap_since {
            self.report_source_gap(previous.unwrap_or(since), now);
        }
    }

    fn report_source_gap(&self, last_frame: Instant, until: Instant) {
        self.warn_event(
            "screen_source_gap",
            format!(
                "screen source sent no frames for {} ms starting at {} ms",
                until.saturating_duration_since(last_frame).as_millis(),
                self.elapsed_ms(last_frame)
            ),
        );
    }

    /// Closes any open gap so the stop report includes it.
    fn flush_open_gaps(&self) {
        let now = Instant::now();
        let gap_since = self
            .source_gap_since
            .lock()
            .ok()
            .and_then(|mut since| since.take());
        if let Some(since) = gap_since {
            let last_frame = self
                .last_source_buffer
                .lock()
                .ok()
                .and_then(|last| *last)
                .unwrap_or(since);
            self.report_source_gap(last_frame, now);
        }
    }

    fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::Release);
        if !paused {
            if let Ok(mut waiting_since) = self.waiting_since.lock() {
                *waiting_since = Instant::now();
            }
            if let Ok(mut last_buffer) = self.last_buffer.lock() {
                // An optional input that worked before is stalled, not failed, if
                // nothing arrives after the pause.
                *last_buffer = last_buffer
                    .filter(|_| self.optional)
                    .map(|_| Instant::now());
            }
            if let Ok(mut since) = self.recovering_since.lock() {
                *since = None;
            }
            if let Ok(mut last) = self.last_source_buffer.lock() {
                *last = None;
            }
            if let Ok(mut since) = self.source_gap_since.lock() {
                *since = None;
            }
            // A stall that started before the pause stays open until the input
            // delivers steadily, so a dead input is not reported as recovered on resume.
        }
    }

    fn request_stop(&self) {
        self.intentional_stop.store(true, Ordering::Release);
    }

    fn is_intentional_stop(&self) -> bool {
        self.intentional_stop.load(Ordering::Acquire)
    }

    fn is_terminal(&self) -> bool {
        self.terminal.load(Ordering::Acquire)
    }

    fn is_lost(&self) -> bool {
        self.failure().is_some()
            || self
                .output_stalled_since
                .lock()
                .is_ok_and(|since| since.is_some())
    }

    fn failure(&self) -> Option<MediaFailure> {
        self.failure.lock().ok().and_then(|failure| failure.clone())
    }

    fn fail(&self, code: &str, message: impl Into<String>) {
        let mut failure = match self.failure.lock() {
            Ok(failure) => failure,
            Err(_) => return,
        };
        if failure.is_none() {
            let message = message.into();
            warn!(pipeline = %self.label, code, message = %message, "media pipeline failure");
            *failure = Some(MediaFailure {
                code: code.to_owned(),
                message,
            });
        }
    }

    fn mark_eos(&self) {
        self.terminal.store(true, Ordering::Release);
        if !self.is_intentional_stop() {
            self.fail(
                "media_unexpected_eos",
                format!(
                    "{} pipeline emitted EOS before recording stopped",
                    self.label
                ),
            );
        }
    }

    fn mark_error(&self, message: String) {
        self.terminal.store(true, Ordering::Release);
        self.fail("media_pipeline_error", message);
    }

    fn check_for_stall(&self) {
        if self.paused.load(Ordering::Acquire)
            || self.intentional_stop.load(Ordering::Acquire)
            || self.is_terminal()
            || self.failure().is_some()
        {
            return;
        }

        // PipeWire may legitimately stop sending source buffers when a
        // captured surface has no damage. imagefreeze keeps the encoded
        // timeline alive in that case, so after the first downstream buffer
        // the final duration check is more reliable than a wall-clock
        // watchdog. Only fail when the pipeline never produced its first
        // frame at all.
        let last_buffer = self.last_buffer.lock().ok().and_then(|last| *last);
        let has_buffer = last_buffer.is_some();
        if let Some(last_buffer) = last_buffer {
            self.check_for_gaps(last_buffer);
        }
        if !has_buffer
            && self
                .waiting_since
                .lock()
                .map(|waiting_since| waiting_since.elapsed() >= FIRST_FRAME_TIMEOUT)
                .unwrap_or(false)
        {
            if self.optional {
                if let Ok(waiting_since) = self.waiting_since.lock().map(|since| *since) {
                    self.check_for_gaps(waiting_since);
                }
                return;
            }
            self.fail(
                "media_stalled",
                format!(
                    "{} pipeline did not deliver its first video frame",
                    self.label
                ),
            );
        }
    }

    fn check_for_gaps(&self, last_output: Instant) {
        let now = Instant::now();
        if now.saturating_duration_since(last_output) >= OUTPUT_STALL_THRESHOLD {
            if let Ok(mut since) = self.output_stalled_since.lock() {
                if since.is_none() {
                    *since = Some(now);
                    drop(since);
                    self.warn_event(
                        "media_output_stalled",
                        format!(
                            "{} pipeline stopped producing frames at {} ms",
                            self.label,
                            self.elapsed_ms(last_output)
                        ),
                    );
                }
            }
        }

        let last_source = self.last_source_buffer.lock().ok().and_then(|last| *last);
        if let Some(last_source) = last_source {
            if now.saturating_duration_since(last_source) >= SOURCE_GAP_THRESHOLD {
                if let Ok(mut since) = self.source_gap_since.lock() {
                    if since.is_none() {
                        *since = Some(now);
                        tracing::info!(
                            pipeline = %self.label,
                            last_frame_ms = self.elapsed_ms(last_source) as u64,
                            "screen source stopped sending frames"
                        );
                    }
                }
            }
        }
    }
}

struct PipelineMonitor {
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl PipelineMonitor {
    fn start(
        pipeline: &gst::Pipeline,
        health: Arc<PipelineHealth>,
        current_device: fn(&gst::Pipeline) -> Option<String>,
    ) -> Result<Self, AppError> {
        let weak_pipeline = pipeline.downgrade();
        let bus = pipeline
            .bus()
            .ok_or_else(|| AppError::Media("media pipeline has no bus".to_owned()))?;
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop);
        let handle = thread::Builder::new()
            .name(format!("{}-monitor", health.label))
            .spawn(move || {
                while !thread_stop.load(Ordering::Acquire) {
                    if let Some(message) = bus.timed_pop(Some(gst::ClockTime::from_mseconds(
                        PIPELINE_MONITOR_POLL.as_millis() as u64,
                    ))) {
                        match message.view() {
                            gst::MessageView::Error(error) => {
                                health.mark_error(format!(
                                    "{}: {} ({:?})",
                                    health.label,
                                    error.error(),
                                    error.debug()
                                ));
                                break;
                            }
                            gst::MessageView::Eos(_) => {
                                health.mark_eos();
                                break;
                            }
                            gst::MessageView::ClockLost(_) => {
                                // The standard recovery: a PAUSED -> PLAYING
                                // cycle makes the pipeline select a new clock.
                                health.warn_event(
                                    "media_clock_lost",
                                    format!("{} pipeline lost its clock", health.label),
                                );
                                // Restarting while paused would record during the
                                // pause. Resuming selects a new clock anyway.
                                if health.paused.load(Ordering::Acquire) {
                                    continue;
                                }
                                if let Some(pipeline) = weak_pipeline.upgrade() {
                                    let _ = pipeline.set_state(gst::State::Paused);
                                    if let Err(error) = pipeline.set_state(gst::State::Playing) {
                                        warn!(pipeline = %health.label, %error, "could not restart pipeline after clock loss");
                                    }
                                }
                            }
                            gst::MessageView::StateChanged(change)
                                if change
                                    .src()
                                    .is_some_and(|src| src.type_() == gst::Pipeline::static_type()) =>
                            {
                                tracing::info!(
                                    pipeline = %health.label,
                                    from = ?change.old(),
                                    to = ?change.current(),
                                    "media pipeline state changed"
                                );
                            }
                            gst::MessageView::Warning(warning) => {
                                warn!(
                                    pipeline = %health.label,
                                    message = %warning.error(),
                                    debug = ?warning.debug(),
                                    "media pipeline warning"
                                );
                            }
                            _ => {}
                        }
                    }
                    health.check_for_stall();
                    if let Some(pipeline) = weak_pipeline.upgrade() {
                        health.check_device(current_device(&pipeline));
                    }
                }
            })
            .map_err(|error| {
                AppError::Media(format!("could not monitor media pipeline: {error}"))
            })?;
        Ok(Self {
            stop,
            handle: Some(handle),
        })
    }

    fn shutdown(mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

/// Shares the capture pipeline clock and the first encoded frame's timeline origin.
#[derive(Clone)]
pub(crate) struct CaptureTimeline {
    pipeline: gst::Pipeline,
    first_frame: Arc<Mutex<Option<gst::ClockTime>>>,
}

impl CaptureTimeline {
    pub(crate) fn time_ms(&self) -> Option<u64> {
        if self.pipeline.current_state() != gst::State::Playing {
            return None;
        }
        let first = (*self.first_frame.lock().ok()?)?;
        let now = self.pipeline.current_running_time()?;
        now.checked_sub(first).map(|time| time.mseconds())
    }

    pub(crate) fn attach(pipeline: &gst::Pipeline) -> Result<Self, AppError> {
        let first_frame = Arc::new(Mutex::new(None));
        let origin = Arc::clone(&first_frame);
        let pad = pipeline
            .by_name("video_encoder")
            .and_then(|element| element.static_pad("sink"))
            .ok_or_else(|| AppError::Media("capture timeline pad is missing".to_owned()))?;
        pad.add_probe(gst::PadProbeType::BUFFER, move |pad, info| {
            if let Some(pts) = info.buffer().and_then(|buffer| buffer.pts()) {
                let running = pad
                    .sticky_event::<gst::event::Segment>(0)
                    .and_then(|event| {
                        event
                            .segment()
                            .downcast_ref::<gst::ClockTime>()
                            .and_then(|segment| segment.to_running_time(pts))
                    });
                if let Ok(mut first) = origin.lock() {
                    if first.is_none() {
                        *first = running;
                    }
                }
            }
            gst::PadProbeReturn::Ok
        })
        .ok_or_else(|| AppError::Media("could not attach capture timeline".to_owned()))?;
        Ok(Self {
            pipeline: pipeline.clone(),
            first_frame,
        })
    }
}

struct AudioCapture {
    source: &'static str,
    pipeline: gst::Pipeline,
    health: Arc<PipelineHealth>,
    monitor: Option<PipelineMonitor>,
}

impl AudioCapture {
    fn watch(
        source: &'static str,
        node: &str,
        pipeline: gst::Pipeline,
        current_device: fn(&gst::Pipeline) -> Option<String>,
    ) -> Self {
        let health = PipelineHealth::for_audio(source, node);
        let monitor = attach_buffer_probe(&pipeline, "audio_stop_gate", &health)
            .and_then(|()| PipelineMonitor::start(&pipeline, Arc::clone(&health), current_device))
            .map_err(|error| warn!(source, %error, "audio capture will not be monitored"))
            .ok();
        Self {
            source,
            pipeline,
            health,
            monitor,
        }
    }

    fn shutdown_monitor(&mut self) {
        if let Some(monitor) = self.monitor.take() {
            monitor.shutdown();
        }
    }
}

pub struct MediaRecorder {
    timeline: CaptureTimeline,
    pipeline: gst::Pipeline,
    audio_pipelines: Vec<AudioCapture>,
    video_stop_gate: gst::Element,
    video_health: Arc<PipelineHealth>,
    video_monitor: Option<PipelineMonitor>,
    output_path: PathBuf,
    microphone_path: Option<PathBuf>,
    system_audio_path: Option<PathBuf>,
    // Keep the portal-provided remote alive for as long as pipewiresrc uses it.
    _remote_fd: OwnedFd,
}

impl MediaRecorder {
    pub fn start(
        selection: PortalSelection,
        source: &CaptureSource,
        fps: u32,
        options: MediaCaptureOptions<'_>,
    ) -> Result<Self, AppError> {
        configure_gstreamer_plugin_path();
        gst::init().map_err(|error| AppError::Media(error.to_string()))?;

        let crop = crop_fragment(source, &selection)?;
        let even_dimensions = even_dimensions_fragment(source, &selection)?;
        let (width, height) = capture_dimensions(source, &selection)?;
        let encoder = select_h264_encoder(width - width % 2, height - height % 2, fps)?;
        let named_encoder = format!("{encoder} name=video_encoder");
        let encoder_input_caps =
            if encoder.starts_with("x264enc") || encoder.starts_with("openh264enc") {
                format!("video/x-raw,format=I420,framerate={fps}/1 ! ")
            } else {
                format!("video/x-raw,framerate={fps}/1 ! ")
            };
        let location = escape_gst_string(&options.output_path.to_string_lossy());
        let description = format!(
            concat!(
                // Keep a portal disconnect from injecting an early EOS into
                // the muxer. The explicit stop below sends EOS downstream
                // after the stop gate is opened, and MediaStore validation
                // rejects an unusable or zero-duration artifact.
                "pipewiresrc name=screen_source fd={} path={} do-timestamp=true automatic-eos=false on-disconnect=none keepalive-time=1000 use-bufferpool=false always-copy=true ! ",
                "video/x-raw ! ",
                "queue name=video_input_queue ! videoconvert ! {} ! {} ! ",
                "imagefreeze name=video_freeze is-live=true allow-replace=true ! ",
                "valve name=video_stop_gate drop=false drop-mode=transform-to-gap ! ",
                "queue name=video_output_queue ! videorate max-rate={} drop-only=false ! ",
                "{}{} ! ",
                "h264parse ! mp4mux faststart=true ! filesink location=\"{}\"",
            ),
            selection.remote_fd.as_raw_fd(),
            selection.node_id,
            crop,
            even_dimensions,
            fps,
            encoder_input_caps,
                named_encoder,
            location,
        );
        tracing::info!(encoder = %encoder, fps, "starting GStreamer capture pipeline");

        let element =
            gst::parse::launch(&description).map_err(|error| AppError::Media(error.to_string()))?;
        let pipeline = element
            .downcast::<gst::Pipeline>()
            .map_err(|_| AppError::Media("capture pipeline is not a pipeline".to_owned()))?;
        let video_stop_gate = pipeline
            .by_name("video_stop_gate")
            .ok_or_else(|| AppError::Media("capture stop gate is missing".to_owned()))?;
        // pipewiresrc can provide the pipeline clock. When the portal tears
        // the stream down that clock stops advancing and the whole timeline
        // (imagefreeze, encoder, cursor telemetry) freezes with it. The
        // system clock keeps the recording running on a frozen frame instead.
        pipeline.use_clock(Some(&gst::SystemClock::obtain()));
        let video_health = PipelineHealth::new("capture");
        attach_buffer_probe(&pipeline, "video_output_queue", &video_health)?;
        attach_source_probe(&pipeline, "screen_source", &video_health)?;
        let timeline = CaptureTimeline::attach(&pipeline)?;
        set_pipeline_playing(&pipeline, "capture")?;
        let video_monitor = PipelineMonitor::start(&pipeline, Arc::clone(&video_health), |_| None)?;

        let mut audio_pipelines = Vec::new();
        let mut microphone_output_path = None;
        let mut system_audio_output_path = None;
        for (kind, node, path) in [
            (
                "microphone",
                options.microphone_node,
                options.microphone_path,
            ),
            (
                "system audio",
                options.system_audio_node,
                options.system_audio_path,
            ),
        ] {
            let Some(node) = node.filter(|value| !value.trim().is_empty()) else {
                continue;
            };
            let Some(path) = path else {
                warn!(
                    kind,
                    "audio path was not allocated; continuing without track"
                );
                continue;
            };
            match start_audio_pipeline(node, path) {
                Ok(audio_pipeline) => {
                    audio_pipelines.push(AudioCapture::watch(
                        kind,
                        node,
                        audio_pipeline,
                        pulse_device_in_use,
                    ));
                    if kind == "microphone" {
                        microphone_output_path = Some(path.to_path_buf());
                    } else {
                        system_audio_output_path = Some(path.to_path_buf());
                    }
                }
                Err(error) => {
                    warn!(kind, %error, "audio capture unavailable; continuing without track")
                }
            }
        }

        Ok(Self {
            timeline,
            pipeline,
            audio_pipelines,
            video_stop_gate,
            video_health,
            video_monitor: Some(video_monitor),
            output_path: options.output_path.to_path_buf(),
            microphone_path: microphone_output_path,
            system_audio_path: system_audio_output_path,
            _remote_fd: selection.remote_fd,
        })
    }

    pub(crate) fn timeline(&self) -> CaptureTimeline {
        self.timeline.clone()
    }

    pub fn microphone_path(&self) -> Option<&Path> {
        self.microphone_path.as_deref()
    }

    pub fn system_audio_path(&self) -> Option<&Path> {
        self.system_audio_path.as_deref()
    }

    pub fn pause(&self) -> Result<(), AppError> {
        self.transition_recording_pipelines(gst::State::Paused, "pause")?;
        self.set_paused(true);
        Ok(())
    }

    pub fn resume(&self) -> Result<(), AppError> {
        self.transition_recording_pipelines(gst::State::Playing, "resume")?;
        self.set_paused(false);
        Ok(())
    }

    fn set_paused(&self, paused: bool) {
        self.video_health.set_paused(paused);
        for audio in &self.audio_pipelines {
            audio.health.set_paused(paused);
        }
    }

    /// Audio inputs that stopped, or were swapped, while the recording goes on.
    pub fn audio_warnings(&self) -> Vec<AudioWarning> {
        self.audio_pipelines
            .iter()
            .filter_map(|audio| {
                audio.health.audio_problem().map(|problem| AudioWarning {
                    source: audio.source,
                    problem,
                })
            })
            .collect()
    }

    fn transition_recording_pipelines(
        &self,
        target: gst::State,
        operation: &str,
    ) -> Result<(), AppError> {
        let mut pipelines = Vec::with_capacity(self.audio_pipelines.len() + 1);
        pipelines.push(("capture", &self.pipeline));
        pipelines.extend(
            self.audio_pipelines
                .iter()
                // A dead audio input must not block pausing the video.
                .filter(|audio| !audio.health.is_terminal())
                .map(|audio| ("audio", &audio.pipeline)),
        );
        transition_pipelines(&pipelines, target, operation)
    }

    pub fn stop(&mut self) -> Result<MediaStopReport, AppError> {
        // Resume a paused pipeline before EOS so the encoder can flush normally.
        self.resume()?;
        self.video_health.request_stop();
        self.video_health.flush_open_gaps();
        // The monitor owns the pipeline bus while recording. Stop it before
        // finalization so the EOS/Error message has one deterministic reader.
        if let Some(video_monitor) = self.video_monitor.take() {
            video_monitor.shutdown();
        }
        // Stop accepting frames from imagefreeze before sending EOS to the
        // downstream queue. Otherwise the live source can keep the queue's
        // serialized event path occupied indefinitely.
        self.video_stop_gate.set_property("drop", true);
        // Let already queued buffers reach the encoder before its EOS is
        // delivered. This is enough to flush encoder look-ahead without
        // waiting on imagefreeze's intentionally unbounded source.
        thread::sleep(Duration::from_millis(250));
        // The valve is downstream of imagefreeze. With its drop mode enabled
        // above, it stops the live source; EOS at the encoder then flushes the
        // encoder/parser/muxer chain normally.
        let video_end_point = self.pipeline.by_name("video_encoder");
        let video_result = stop_pipeline(
            &self.pipeline,
            video_end_point.as_ref(),
            Some(&self.video_health),
            EOS_TIMEOUT,
        );
        let mut audio_error = None;
        let mut audio_warnings = Vec::new();
        for audio in &mut self.audio_pipelines {
            audio.health.request_stop();
            audio.shutdown_monitor();
            audio_warnings.extend(audio.health.warnings());
            audio_warnings.extend(audio.health.failure());
            let pipeline = &audio.pipeline;
            let audio_end_gate = pipeline.by_name("audio_stop_gate");
            let timeout = if audio.health.is_terminal() {
                FAILED_INPUT_EOS_TIMEOUT
            } else {
                EOS_TIMEOUT
            };
            if let Err(error) = stop_pipeline(pipeline, audio_end_gate.as_ref(), None, timeout) {
                warn!(%error, "audio pipeline did not finalize cleanly");
                audio_error.get_or_insert(error);
            }
        }

        if let Err(error) = video_result {
            return Err(AppError::FinalizationFailed(error.to_string()));
        }
        if let Some(error) = audio_error {
            warn!(%error, "optional audio finalization failed; video remains usable");
        }

        let output_size = std::fs::metadata(&self.output_path)
            .map(|metadata| metadata.len())
            .unwrap_or_default();
        if output_size == 0 {
            return Err(AppError::FinalizationFailed(
                "capture pipeline produced an empty video file".to_owned(),
            ));
        }
        let mut warnings = self.video_health.warnings();
        warnings.extend(audio_warnings);
        Ok(MediaStopReport {
            failure: self.video_health.failure(),
            warnings,
        })
    }
}

fn transition_pipelines(
    pipelines: &[(&str, &gst::Pipeline)],
    target: gst::State,
    operation: &str,
) -> Result<(), AppError> {
    let restore_state = if target == gst::State::Paused {
        gst::State::Playing
    } else {
        gst::State::Paused
    };
    let mut transitioned: Vec<&gst::Pipeline> = Vec::with_capacity(pipelines.len());

    for &(label, pipeline) in pipelines {
        if let Err(error) = pipeline.set_state(target) {
            for pipeline in transitioned {
                let _ = pipeline.set_state(restore_state);
            }
            return Err(AppError::Media(format!(
                "could not {operation} {label} pipeline: {error}"
            )));
        }
        transitioned.push(pipeline);
    }

    Ok(())
}

impl Drop for MediaRecorder {
    fn drop(&mut self) {
        self.video_health.request_stop();
        let _ = self.pipeline.set_state(gst::State::Null);
        for audio in &mut self.audio_pipelines {
            audio.health.request_stop();
            let _ = audio.pipeline.set_state(gst::State::Null);
            audio.shutdown_monitor();
        }
        if let Some(video_monitor) = self.video_monitor.take() {
            video_monitor.shutdown();
        }
    }
}

fn capture_bitrate(width: u32, height: u32, fps: u32) -> u32 {
    let pixels = u64::from(width) * u64::from(height);
    let interpolate = |start_pixels: u64, end_pixels: u64, start: f64, end: f64| {
        let progress = (pixels.saturating_sub(start_pixels) as f64
            / (end_pixels - start_pixels) as f64)
            .clamp(0.0, 1.0);
        (start + (end - start) * progress).round()
    };
    let base = if pixels <= 1280 * 720 {
        12_000_000.0
    } else if pixels <= 1920 * 1080 {
        interpolate(1280 * 720, 1920 * 1080, 12_000_000.0, 24_000_000.0)
    } else {
        interpolate(1920 * 1080, 3840 * 2160, 24_000_000.0, 80_000_000.0)
    };
    (base * (f64::from(fps) / 30.0).max(1.0))
        .round()
        .min(160_000_000.0) as u32
}

fn select_h264_encoder(width: u32, height: u32, fps: u32) -> Result<String, AppError> {
    let keyframe_period = fps.saturating_mul(2);
    let bitrate = capture_bitrate(width, height, fps);
    let bitrate_kbps = bitrate / 1000;
    // Hardware encoders are opt-in (WAYLO_HW_ENCODER=1): with vah264enc the
    // capture pipeline drops frames on static screens (duration mismatch) and
    // ignores the bitrate cap. x264 is the validated path.
    let hardware_opt_in = std::env::var("WAYLO_HW_ENCODER").is_ok_and(|value| value == "1");
    for factory in ["vah264enc", "vaapih264enc", "nvh264enc"] {
        if hardware_opt_in && gst::ElementFactory::find(factory).is_some() {
            return Ok(format!("{factory} bitrate={bitrate_kbps}"));
        }
    }
    if gst::ElementFactory::find("x264enc").is_some() {
        return Ok(format!(
            "x264enc tune=zerolatency speed-preset=veryfast bitrate={bitrate_kbps} key-int-max={keyframe_period}"
        ));
    }
    // OpenH264 is the software fallback commonly available in environments
    // where the x264 GStreamer plugin is not installed.
    if gst::ElementFactory::find("openh264enc").is_some() {
        return Ok(format!(
            "openh264enc usage-type=screen bitrate={bitrate} gop-size=120 enable-frame-skip=false multi-thread=0"
        ));
    }
    Err(AppError::Media(
        "no H.264 encoder is available (install a VA-API, NVENC, or x264 GStreamer plugin)"
            .to_owned(),
    ))
}

pub fn h264_encoder_available() -> bool {
    configure_gstreamer_plugin_path();
    if gst::init().is_err() {
        return false;
    }
    [
        "vah264enc",
        "vaapih264enc",
        "nvh264enc",
        "openh264enc",
        "x264enc",
    ]
    .iter()
    .any(|factory| gst::ElementFactory::find(factory).is_some())
}

/// AppImage bundles GStreamer core libraries, but linuxdeploy does not discover
/// encoder/source plugins that are loaded dynamically. Keep the bundled plugin
/// directory as the system path and add compatible host plugin directories as a
/// fallback, so an installed x264/pipewire plugin remains usable on Linux.
pub fn configure_gstreamer_plugin_path() {
    let mut paths = std::env::var_os("GST_PLUGIN_PATH_1_0")
        .into_iter()
        .flat_map(|value| std::env::split_paths(&value).collect::<Vec<_>>())
        .collect::<Vec<_>>();

    for path in [
        "/usr/lib/gstreamer-1.0",
        "/usr/lib64/gstreamer-1.0",
        "/usr/lib/x86_64-linux-gnu/gstreamer-1.0",
        "/usr/lib/aarch64-linux-gnu/gstreamer-1.0",
    ] {
        let path = Path::new(path);
        if path.is_dir() && !paths.iter().any(|existing| existing == path) {
            paths.push(path.to_path_buf());
        }
    }

    if let Ok(joined) = std::env::join_paths(paths) {
        std::env::set_var("GST_PLUGIN_PATH_1_0", joined);
    }

    // VA-API decoders hand WebKit frames the editor's WebGL preview cannot
    // upload (the preview drops to its plain fallback). Keep software decoding
    // for Waylo's webviews unless the user explicitly overrides the ranks.
    const VA_DECODER_RANKS: &str = "vah264dec:NONE,vah265dec:NONE,vaav1dec:NONE,vavp9dec:NONE";
    let ranks = match std::env::var("GST_PLUGIN_FEATURE_RANK") {
        Ok(existing) if existing.contains("vah264dec") => existing,
        Ok(existing) if !existing.trim().is_empty() => format!("{VA_DECODER_RANKS},{existing}"),
        _ => VA_DECODER_RANKS.to_owned(),
    };
    std::env::set_var("GST_PLUGIN_FEATURE_RANK", ranks);
}

/// WAV has no timestamps: without this, whatever is lost in the middle is cut out and the rest
/// plays early. The tolerance leaves normal jitter alone; the editor aligns the start.
const FILL_AUDIO_GAPS: &str = "audiorate skip-to-first=true tolerance=500000000";

fn start_audio_pipeline(node: &str, output_path: &Path) -> Result<gst::Pipeline, AppError> {
    let device = escape_gst_string(node);
    let location = escape_gst_string(&output_path.to_string_lossy());
    let description = format!(
        concat!(
            "pulsesrc name=audio_source device=\"{}\" do-timestamp=true ! ",
            "valve name=audio_stop_gate drop=false drop-mode=transform-to-gap ! ",
            "queue ! audioconvert ! audioresample ! ",
            "audio/x-raw,rate=48000,channels=2 ! {} ! wavenc ! ",
            "filesink location=\"{}\"",
        ),
        device, FILL_AUDIO_GAPS, location
    );
    let element =
        gst::parse::launch(&description).map_err(|error| AppError::Media(error.to_string()))?;
    let pipeline = element
        .downcast::<gst::Pipeline>()
        .map_err(|_| AppError::Media("audio pipeline is not a pipeline".to_owned()))?;
    // pulsesrc would provide the clock, and that clock stops together with the input.
    pipeline.use_clock(Some(&gst::SystemClock::obtain()));
    set_pipeline_playing(&pipeline, "audio")?;
    Ok(pipeline)
}

/// The input the sound server is really recording from, which may not be the chosen one.
fn pulse_device_in_use(pipeline: &gst::Pipeline) -> Option<String> {
    let source = pipeline.by_name("audio_source")?;
    source.find_property("current-device")?;
    source.property::<Option<String>>("current-device")
}

fn set_pipeline_playing(pipeline: &gst::Pipeline, label: &str) -> Result<(), AppError> {
    pipeline
        .set_state(gst::State::Playing)
        .map_err(|error| pipeline_state_error(pipeline, label, error))?;

    if let Some(message) = pipeline_bus_error(pipeline, label, 1_000) {
        let _ = pipeline.set_state(gst::State::Null);
        eprintln!("GStreamer pipeline error: {message}");
        return Err(AppError::Media(message));
    }
    Ok(())
}

fn pipeline_state_error(
    pipeline: &gst::Pipeline,
    label: &str,
    state_error: gst::StateChangeError,
) -> AppError {
    let bus_error = pipeline_bus_error(pipeline, label, 1_000);
    let message = bus_error.unwrap_or_else(|| format!("{label}: {state_error}"));
    eprintln!("GStreamer pipeline error: {message}");
    let _ = pipeline.set_state(gst::State::Null);
    AppError::Media(message)
}

fn pipeline_bus_error(pipeline: &gst::Pipeline, label: &str, timeout_ms: u64) -> Option<String> {
    let bus = pipeline.bus()?;
    let message = bus.timed_pop_filtered(
        gst::ClockTime::from_mseconds(timeout_ms),
        &[gst::MessageType::Error],
    )?;
    match message.view() {
        gst::MessageView::Error(error) => {
            Some(format!("{label}: {} ({:?})", error.error(), error.debug()))
        }
        _ => None,
    }
}

fn stop_pipeline(
    pipeline: &gst::Pipeline,
    source: Option<&gst::Element>,
    health: Option<&PipelineHealth>,
    eos_timeout: gst::ClockTime,
) -> Result<(), AppError> {
    if health.is_none_or(|health| !health.is_terminal()) {
        pipeline
            .set_state(gst::State::Playing)
            .map_err(|error| pipeline_state_error(pipeline, "capture resume for stop", error))?;
    }

    // Do not let a portal disconnect inject a second terminal event while the
    // explicit EOS is travelling through the downstream gate.
    if let Some(screen_source) = pipeline.by_name("screen_source") {
        screen_source.set_property_from_str("on-disconnect", "none");
    }

    if health.is_none_or(|health| !health.is_terminal()) {
        tracing::debug!("GStreamer stop: sending EOS");
        let eos_sent = source
            .map(|source| source.send_event(gst::event::Eos::new()))
            .unwrap_or_else(|| pipeline.send_event(gst::event::Eos::new()));
        tracing::debug!(eos_sent, "GStreamer stop: EOS dispatched");
        if !eos_sent {
            tracing::debug!("GStreamer stop EOS was already handled by the pipeline");
        }

        if let Some(bus) = pipeline.bus() {
            tracing::debug!("GStreamer stop: waiting for EOS");
            let message = bus.timed_pop_filtered(
                eos_timeout,
                &[gst::MessageType::Eos, gst::MessageType::Error],
            );
            tracing::debug!("GStreamer stop: bus wait completed");
            match message {
                Some(message) => match message.view() {
                    gst::MessageView::Eos(_) => {}
                    gst::MessageView::Error(error) => {
                        return Err(AppError::Media(format!(
                            "GStreamer pipeline error while stopping: {} ({:?})",
                            error.error(),
                            error.debug()
                        )));
                    }
                    _ => {
                        return Err(AppError::Media(
                            "unexpected GStreamer message while stopping".to_owned(),
                        ));
                    }
                },
                None => {
                    return Err(AppError::Media(
                        "timed out waiting for GStreamer pipeline to finish".to_owned(),
                    ));
                }
            }
        } else if health.is_some() {
            return Err(AppError::Media(
                "media pipeline has no bus while stopping".to_owned(),
            ));
        }
    }
    tracing::debug!("GStreamer stop: setting pipeline NULL");
    pipeline
        .set_state(gst::State::Null)
        .map(|_| ())
        .map_err(|error| AppError::Media(error.to_string()))
}

fn attach_buffer_probe(
    pipeline: &gst::Pipeline,
    element_name: &str,
    health: &Arc<PipelineHealth>,
) -> Result<(), AppError> {
    let element = pipeline
        .by_name(element_name)
        .ok_or_else(|| AppError::Media(format!("capture element {element_name} is missing")))?;
    let pad = element.static_pad("sink").ok_or_else(|| {
        AppError::Media(format!("capture element {element_name} has no sink pad"))
    })?;
    let health = Arc::clone(health);
    pad.add_probe(gst::PadProbeType::BUFFER, move |_pad, info| {
        if info.buffer().is_some() {
            health.record_buffer();
        }
        gst::PadProbeReturn::Ok
    })
    .ok_or_else(|| AppError::Media(format!("could not monitor buffers on {element_name}")))?;
    Ok(())
}

fn attach_source_probe(
    pipeline: &gst::Pipeline,
    element_name: &str,
    health: &Arc<PipelineHealth>,
) -> Result<(), AppError> {
    let element = pipeline
        .by_name(element_name)
        .ok_or_else(|| AppError::Media(format!("capture element {element_name} is missing")))?;
    let pad = element.static_pad("src").ok_or_else(|| {
        AppError::Media(format!("capture element {element_name} has no src pad"))
    })?;
    let health = Arc::clone(health);
    pad.add_probe(gst::PadProbeType::BUFFER, move |_pad, info| {
        if info.buffer().is_some() {
            health.record_source_buffer();
        }
        gst::PadProbeReturn::Ok
    })
    .ok_or_else(|| AppError::Media(format!("could not monitor buffers on {element_name}")))?;
    Ok(())
}

fn crop_fragment(source: &CaptureSource, selection: &PortalSelection) -> Result<String, AppError> {
    let CaptureSource::Region {
        x,
        y,
        width,
        height,
    } = source
    else {
        return Ok("identity".to_owned());
    };

    let source_width = selection
        .width
        .ok_or_else(|| AppError::Media("portal did not provide stream width".to_owned()))?;
    let source_height = selection
        .height
        .ok_or_else(|| AppError::Media("portal did not provide stream height".to_owned()))?;
    let crop_x = i64::from(*x) - i64::from(selection.x);
    let crop_y = i64::from(*y) - i64::from(selection.y);
    if crop_x < 0 || crop_y < 0 || *width == 0 || *height == 0 {
        return Err(AppError::InvalidState(
            "invalid region dimensions".to_owned(),
        ));
    }

    let crop_x = u32::try_from(crop_x)
        .map_err(|_| AppError::InvalidState("invalid region x coordinate".to_owned()))?;
    let crop_y = u32::try_from(crop_y)
        .map_err(|_| AppError::InvalidState("invalid region y coordinate".to_owned()))?;
    let right = source_width.saturating_sub(crop_x.saturating_add(*width));
    let bottom = source_height.saturating_sub(crop_y.saturating_add(*height));
    if crop_x.saturating_add(*width) > source_width
        || crop_y.saturating_add(*height) > source_height
    {
        return Err(AppError::InvalidState(
            "region exceeds selected stream bounds".to_owned(),
        ));
    }

    Ok(format!(
        "videocrop left={} top={} right={} bottom={} ! video/x-raw",
        crop_x, crop_y, right, bottom
    ))
}

fn capture_dimensions(
    source: &CaptureSource,
    selection: &PortalSelection,
) -> Result<(u32, u32), AppError> {
    let (width, height) = match source {
        CaptureSource::Monitor | CaptureSource::Window => (
            selection
                .width
                .ok_or_else(|| AppError::Media("portal did not provide stream width".to_owned()))?,
            selection.height.ok_or_else(|| {
                AppError::Media("portal did not provide stream height".to_owned())
            })?,
        ),
        CaptureSource::Region { width, height, .. } => (*width, *height),
    };

    if width < 2 || height < 2 {
        return Err(AppError::Media(format!(
            "capture stream is too small for H.264 encoding ({width}x{height})"
        )));
    }

    Ok((width, height))
}

fn even_dimensions_fragment(
    source: &CaptureSource,
    selection: &PortalSelection,
) -> Result<String, AppError> {
    let (width, height) = capture_dimensions(source, selection)?;

    let right = width % 2;
    let bottom = height % 2;
    if right == 0 && bottom == 0 {
        return Ok("identity".to_owned());
    }

    tracing::debug!(
        source = ?source,
        width,
        height,
        output_width = width - right,
        output_height = height - bottom,
        "cropping odd capture dimension before H.264 encoding"
    );
    Ok(format!(
        "videocrop right={} bottom={} ! video/x-raw",
        right, bottom
    ))
}

fn escape_gst_string(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

#[cfg(test)]
mod tests {
    use super::{
        even_dimensions_fragment, transition_pipelines, AudioCapture, AudioProblem, AudioWarning,
        MediaRecorder, PipelineHealth, FIRST_FRAME_TIMEOUT, OUTPUT_STALL_THRESHOLD,
        RECOVERY_THRESHOLD, SOURCE_GAP_THRESHOLD,
    };
    use crate::capture::{CaptureSource, PortalSelection};
    use gstreamer as gst;
    use gstreamer::prelude::*;
    use std::fs::File;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::thread;
    use std::time::{Duration, Instant};

    fn selection(width: u32, height: u32) -> PortalSelection {
        PortalSelection {
            source_type: None,
            node_id: 1,
            remote_fd: File::open("/dev/null")
                .expect("test should open /dev/null")
                .into(),
            x: 0,
            y: 0,
            position: Some((0, 0)),
            width: Some(width),
            height: Some(height),
        }
    }

    #[test]
    fn capture_quality_budget_scales_with_pixels_and_frame_rate() {
        for (width, height, expected) in [
            (1280, 720, 12_000_000),
            (1920, 1080, 24_000_000),
            (2560, 1440, 38_518_519),
            (3840, 2160, 80_000_000),
        ] {
            assert_eq!(super::capture_bitrate(width, height, 30), expected);
            assert_eq!(super::capture_bitrate(width, height, 60), expected * 2);
        }
        assert_eq!(super::capture_bitrate(7680, 4320, 60), 160_000_000);
        assert_eq!(super::capture_bitrate(1600, 900, 30), 17_400_000);
    }

    #[test]
    fn capture_dimensions_use_selected_region_and_validate_stream_size() {
        assert_eq!(
            super::capture_dimensions(&CaptureSource::Monitor, &selection(1919, 1079)).unwrap(),
            (1919, 1079)
        );
        assert_eq!(
            super::capture_dimensions(&CaptureSource::Window, &selection(2560, 1440)).unwrap(),
            (2560, 1440)
        );
        let region = CaptureSource::Region {
            x: 0,
            y: 0,
            width: 1280,
            height: 720,
        };
        assert_eq!(
            super::capture_dimensions(&region, &selection(3840, 2160)).unwrap(),
            (1280, 720)
        );
        assert!(super::capture_dimensions(&CaptureSource::Monitor, &selection(1, 1080)).is_err());
    }

    #[test]
    fn intentional_eos_is_not_reported_as_recording_failure() {
        let health = PipelineHealth::new("test");
        health.request_stop();
        health.mark_eos();

        assert!(health.is_terminal());
        assert!(health.failure().is_none());
    }

    #[test]
    fn unexpected_eos_is_reported() {
        let health = PipelineHealth::new("test");
        health.mark_eos();

        assert_eq!(
            health.failure().expect("EOS should be reported").code,
            "media_unexpected_eos"
        );
    }

    #[test]
    fn missing_first_frame_is_reported_as_stall() {
        let health = PipelineHealth::new("test");
        *health
            .waiting_since
            .lock()
            .expect("health lock should not be poisoned") =
            Instant::now() - FIRST_FRAME_TIMEOUT - Duration::from_secs(1);

        health.check_for_stall();

        assert_eq!(
            health.failure().expect("stall should be reported").code,
            "media_stalled"
        );
    }

    #[test]
    fn crops_odd_window_dimensions_before_h264_encoding() {
        assert_eq!(
            even_dimensions_fragment(&CaptureSource::Window, &selection(861, 201))
                .expect("odd window dimensions should be normalized"),
            "videocrop right=1 bottom=1 ! video/x-raw"
        );
    }

    #[test]
    fn keeps_even_monitor_dimensions_unchanged() {
        assert_eq!(
            even_dimensions_fragment(&CaptureSource::Monitor, &selection(1920, 1080))
                .expect("even monitor dimensions should be accepted"),
            "identity"
        );
    }

    #[test]
    #[ignore = "requires a working H.264 GStreamer encoder"]
    fn quality_encoder_preserves_capture_units_and_pause_timeline() {
        gst::init().unwrap();
        let encoder = super::select_h264_encoder(1280, 720, 60).unwrap();
        let expected_native_bitrate = if encoder.starts_with("openh264enc") {
            24_000_000
        } else {
            24_000
        };
        let pipeline = gst::parse::launch(&format!(
            "videotestsrc is-live=true pattern=ball ! video/x-raw,width=1280,height=720,framerate=60/1 ! videoconvert ! video/x-raw,format=I420 ! {encoder} name=video_encoder ! fakesink sync=true"
        )).unwrap().downcast::<gst::Pipeline>().unwrap();
        assert_eq!(
            pipeline
                .by_name("video_encoder")
                .unwrap()
                .property::<u32>("bitrate"),
            expected_native_bitrate
        );
        let timeline = super::CaptureTimeline::attach(&pipeline).unwrap();
        super::set_pipeline_playing(&pipeline, "quality fixture").unwrap();
        thread::sleep(Duration::from_millis(200));
        let before = timeline.time_ms().unwrap();
        assert!(before >= 100);
        transition_pipelines(
            &[("quality fixture", &pipeline)],
            gst::State::Paused,
            "pause",
        )
        .unwrap();
        assert!(timeline.time_ms().is_none());
        thread::sleep(Duration::from_millis(250));
        transition_pipelines(
            &[("quality fixture", &pipeline)],
            gst::State::Playing,
            "resume",
        )
        .unwrap();
        thread::sleep(Duration::from_millis(120));
        let after = timeline.time_ms().unwrap();
        pipeline.set_state(gst::State::Null).unwrap();
        assert!(
            (80..220).contains(&(after - before)),
            "pause leaked into encoded capture timeline: {}",
            after - before
        );
    }

    #[test]
    fn capture_timeline_tracks_frames_and_excludes_pause() {
        gst::init().unwrap();
        let pipeline = gst::parse::launch(
            "videotestsrc is-live=true ! identity name=video_encoder ! fakesink sync=true",
        )
        .unwrap()
        .downcast::<gst::Pipeline>()
        .unwrap();
        let timeline = super::CaptureTimeline::attach(&pipeline).unwrap();
        assert!(timeline.time_ms().is_none());
        super::set_pipeline_playing(&pipeline, "test").unwrap();
        thread::sleep(Duration::from_millis(180));
        let before = timeline.time_ms().unwrap();
        assert!(before >= 100, "timeline did not advance: {before}");
        super::transition_pipelines(&[("test", &pipeline)], gst::State::Paused, "pause").unwrap();
        assert!(timeline.time_ms().is_none());
        thread::sleep(Duration::from_millis(200));
        super::transition_pipelines(&[("test", &pipeline)], gst::State::Playing, "resume").unwrap();
        thread::sleep(Duration::from_millis(100));
        let after = timeline.time_ms().unwrap();
        assert!(
            (70..180).contains(&(after - before)),
            "pause leaked into timeline: {}",
            after - before
        );
        pipeline.set_state(gst::State::Null).unwrap();
    }

    #[test]
    fn pipeline_pause_stops_buffers_and_resume_restarts_them() {
        gst::init().expect("GStreamer should initialize for the pipeline test");
        let element = gst::parse::launch(
            "videotestsrc is-live=true ! video/x-raw,framerate=30/1 ! identity name=probe ! fakesink sync=true",
        )
        .expect("test pipeline should parse");
        let pipeline = element
            .downcast::<gst::Pipeline>()
            .expect("test pipeline should be a pipeline");
        let probe = pipeline.by_name("probe").expect("probe should exist");
        let pad = probe
            .static_pad("src")
            .expect("probe should have a source pad");
        let buffer_count = Arc::new(AtomicUsize::new(0));
        let count_for_probe = Arc::clone(&buffer_count);
        pad.add_probe(gst::PadProbeType::BUFFER, move |_pad, _info| {
            count_for_probe.fetch_add(1, Ordering::Relaxed);
            gst::PadProbeReturn::Ok
        })
        .expect("buffer probe should attach");

        pipeline
            .set_state(gst::State::Playing)
            .expect("test pipeline should start");
        thread::sleep(Duration::from_millis(350));
        let before_pause = buffer_count.load(Ordering::Relaxed);
        assert!(
            before_pause >= 5,
            "pipeline should produce frames before pause"
        );

        transition_pipelines(&[("test", &pipeline)], gst::State::Paused, "pause")
            .expect("pipeline pause should succeed");
        thread::sleep(Duration::from_millis(250));
        let while_paused = buffer_count.load(Ordering::Relaxed);
        assert!(
            while_paused <= before_pause + 1,
            "pipeline should not keep producing frames while paused"
        );

        transition_pipelines(&[("test", &pipeline)], gst::State::Playing, "resume")
            .expect("pipeline resume should succeed");
        thread::sleep(Duration::from_millis(350));
        let after_resume = buffer_count.load(Ordering::Relaxed);
        let _ = pipeline.set_state(gst::State::Null);

        assert!(
            after_resume >= while_paused + 5,
            "pipeline should produce frames again after resume"
        );
    }

    #[test]
    fn reports_output_stall_once_without_failing_the_recording() {
        let health = PipelineHealth::new("capture");
        let stalled_at = Instant::now() - OUTPUT_STALL_THRESHOLD - Duration::from_millis(10);
        *health.last_buffer.lock().unwrap() = Some(stalled_at);

        health.check_for_stall();
        health.check_for_stall();

        let codes: Vec<_> = health.warnings().into_iter().map(|w| w.code).collect();
        assert_eq!(codes, vec!["media_output_stalled"]);
        assert!(health.failure().is_none());

        health.record_buffer();
        assert!(health.output_stalled_since.lock().unwrap().is_none());
    }

    #[test]
    fn reports_screen_source_gap_when_frames_resume() {
        let health = PipelineHealth::new("capture");
        let now = Instant::now();
        *health.last_buffer.lock().unwrap() = Some(now);
        *health.last_source_buffer.lock().unwrap() =
            Some(now - SOURCE_GAP_THRESHOLD - Duration::from_millis(10));

        health.check_for_stall();
        assert!(health.warnings().is_empty(), "gap is reported when it closes");

        health.record_source_buffer();
        let warnings = health.warnings();
        assert_eq!(warnings.len(), 1);
        assert_eq!(warnings[0].code, "screen_source_gap");
    }

    #[test]
    fn flushes_an_open_source_gap_at_stop() {
        let health = PipelineHealth::new("capture");
        let now = Instant::now();
        *health.last_buffer.lock().unwrap() = Some(now);
        *health.last_source_buffer.lock().unwrap() =
            Some(now - SOURCE_GAP_THRESHOLD - Duration::from_millis(10));
        health.check_for_stall();

        health.flush_open_gaps();

        assert_eq!(health.warnings().len(), 1);
    }

    #[test]
    fn audio_input_is_lost_after_an_error_or_a_stall() {
        let health = PipelineHealth::for_audio("microphone", "mic");
        assert_eq!(health.audio_problem(), None);
        health.check_for_gaps(Instant::now() - OUTPUT_STALL_THRESHOLD);
        assert_eq!(health.audio_problem(), Some(AudioProblem::Stopped));
        let back = Instant::now();
        for ms in (0..=1_000).step_by(100) {
            assert_eq!(health.audio_problem(), Some(AudioProblem::Stopped));
            health.record_buffer_at(back + Duration::from_millis(ms));
        }
        assert_eq!(health.audio_problem(), None);
        health.mark_error("device removed".to_owned());
        assert_eq!(health.audio_problem(), Some(AudioProblem::Stopped));
    }

    #[test]
    fn a_stray_buffer_after_a_pause_is_not_a_recovery() {
        let health = PipelineHealth::for_audio("microphone", "mic");
        health.check_for_gaps(Instant::now() - OUTPUT_STALL_THRESHOLD);
        health.set_paused(true);
        health.set_paused(false);
        let now = Instant::now();
        // Two leftovers far apart are not a steady input either.
        health.record_buffer_at(now);
        health.record_buffer_at(now + RECOVERY_THRESHOLD * 2);
        assert_eq!(health.audio_problem(), Some(AudioProblem::Stopped));
    }

    /// Fails instead of hanging the whole suite when `check` blocks on a lock.
    fn within(limit: Duration, check: impl FnOnce() + Send + 'static) {
        let (done, finished) = std::sync::mpsc::channel();
        let running = thread::spawn(move || {
            check();
            let _ = done.send(());
        });
        if finished.recv_timeout(limit) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
            panic!("still running after {limit:?}");
        }
        running.join().unwrap();
    }

    #[test]
    fn an_input_silent_after_a_pause_can_still_come_back() {
        within(Duration::from_secs(10), || {
            // One that worked is missed soon; one that never did gets the time to start.
            for (worked, silence) in [(true, OUTPUT_STALL_THRESHOLD), (false, FIRST_FRAME_TIMEOUT)]
            {
                let health = PipelineHealth::for_audio("microphone", "mic");
                if worked {
                    health.record_buffer();
                }
                health.set_paused(true);
                health.set_paused(false);
                let long_ago = Instant::now() - silence;
                *health.waiting_since.lock().unwrap() = long_ago;
                if let Some(last_buffer) = health.last_buffer.lock().unwrap().as_mut() {
                    *last_buffer = long_ago;
                }
                health.check_for_stall();
                assert_eq!(health.audio_problem(), Some(AudioProblem::Stopped));
                assert!(health.failure().is_none(), "a failure would never clear");
            }
        });
    }

    #[test]
    fn notices_another_input_only_when_it_changes() {
        let problem_after = |node: &str, devices: &[&str]| {
            let health = PipelineHealth::for_audio("microphone", node);
            for device in devices {
                health.check_device(Some((*device).to_owned()));
            }
            health.check_device(None);
            (health.audio_problem(), health.warnings().len())
        };
        let switched = Some(AudioProblem::Switched);
        assert_eq!(problem_after("mic", &["mic", "mic"]), (None, 0));
        assert_eq!(
            problem_after("mic", &["mic", "mic2", "mic2"]),
            (switched, 1)
        );
        assert_eq!(problem_after("mic", &["saida.monitor"]), (switched, 1));
        assert_eq!(problem_after("mic", &["mic2", "mic"]), (None, 1));
        for default in ["default", "@DEFAULT_SOURCE@", ""] {
            assert_eq!(problem_after(default, &["mic", "mic"]), (None, 0));
            assert_eq!(problem_after(default, &["mic", "mic2"]), (switched, 1));
        }
    }

    /// A recorder with test sources. Closing the valve `cut` silences the microphone.
    fn recorder(
        directory: &std::path::Path,
        current_device: fn(&gst::Pipeline) -> Option<String>,
    ) -> MediaRecorder {
        gst::init().unwrap();
        let launch = |description: &str| {
            let pipeline = gst::parse::launch(description)
                .unwrap()
                .downcast::<gst::Pipeline>()
                .unwrap();
            super::set_pipeline_playing(&pipeline, "test").unwrap();
            pipeline
        };
        let output_path = directory.join("capture.raw");
        let pipeline = launch(&format!(
            "videotestsrc is-live=true ! video/x-raw,width=64,height=64 ! valve name=video_stop_gate ! identity name=video_encoder ! filesink location=\"{}\"",
            output_path.display()
        ));
        let microphone = launch(
            "audiotestsrc is-live=true ! valve name=cut ! valve name=audio_stop_gate ! fakesink",
        );
        let video_health = PipelineHealth::new("capture");
        MediaRecorder {
            timeline: super::CaptureTimeline::attach(&pipeline).unwrap(),
            audio_pipelines: vec![AudioCapture::watch(
                "microphone",
                "mic",
                microphone,
                current_device,
            )],
            video_stop_gate: pipeline.by_name("video_stop_gate").unwrap(),
            video_monitor: None,
            video_health,
            pipeline,
            output_path,
            microphone_path: None,
            system_audio_path: None,
            _remote_fd: File::open("/dev/null").unwrap().into(),
        }
    }

    #[test]
    fn audio_lost_in_the_middle_becomes_silence() {
        gst::init().unwrap();
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("microphone.wav");
        let pipeline = gst::parse::launch(&format!(
            "audiotestsrc name=source is-live=true ! valve name=cut ! audioconvert ! audio/x-raw,format=S16LE,rate=48000,channels=2 ! {} ! wavenc ! filesink location=\"{}\"",
            super::FILL_AUDIO_GAPS,
            path.display()
        ))
        .unwrap()
        .downcast::<gst::Pipeline>()
        .unwrap();
        super::set_pipeline_playing(&pipeline, "test").unwrap();
        let cut = pipeline.by_name("cut").unwrap();
        // The bus check above already waits for a second of sound.
        cut.set_property("drop", true);
        thread::sleep(Duration::from_secs(2));
        cut.set_property("drop", false);
        thread::sleep(Duration::from_secs(1));
        // A pause is not recorded, so it must not become silence.
        for state in [gst::State::Paused, gst::State::Playing] {
            transition_pipelines(&[("test", &pipeline)], state, "pause").unwrap();
            thread::sleep(Duration::from_millis(1_000));
        }
        let source = pipeline.by_name("source").unwrap();
        super::stop_pipeline(&pipeline, Some(&source), None, super::EOS_TIMEOUT).unwrap();

        let samples: Vec<i16> = std::fs::read(&path).unwrap()[44..]
            .chunks_exact(4)
            .map(|frame| i16::from_le_bytes([frame[0], frame[1]]))
            .collect();
        let seconds = samples.len() as f64 / 48_000.0;
        assert!((4.5..5.6).contains(&seconds), "wrong length: {seconds} s");
        let silent = samples
            .chunks(480)
            .filter(|chunk| chunk.iter().all(|sample| *sample == 0))
            .count() as f64
            / 100.0;
        assert!((1.5..2.5).contains(&silent), "wrong silence: {silent} s");
    }

    fn wait_for_problem(recorder: &MediaRecorder, problem: Option<AudioProblem>) {
        let expected: Vec<_> = problem
            .map(|problem| AudioWarning {
                source: "microphone",
                problem,
            })
            .into_iter()
            .collect();
        let deadline = Instant::now() + Duration::from_secs(8);
        while recorder.audio_warnings() != expected {
            assert!(Instant::now() < deadline, "never became {expected:?}");
            thread::sleep(Duration::from_millis(50));
        }
    }

    #[test]
    fn recorder_warns_while_the_microphone_is_gone_even_across_a_pause() {
        let directory = tempfile::tempdir().unwrap();
        let recorder = recorder(directory.path(), |_| Some("mic".to_owned()));
        let cut = recorder.audio_pipelines[0].pipeline.by_name("cut").unwrap();
        thread::sleep(Duration::from_millis(300));
        assert!(recorder.audio_warnings().is_empty());

        cut.set_property("drop", true);
        wait_for_problem(&recorder, Some(AudioProblem::Stopped));
        recorder.pause().unwrap();
        recorder.resume().unwrap();
        cut.set_property("drop", false);
        thread::sleep(Duration::from_millis(100));
        cut.set_property("drop", true);
        for _ in 0..40 {
            assert_eq!(recorder.audio_warnings().len(), 1, "false recovery");
            thread::sleep(Duration::from_millis(50));
        }
        cut.set_property("drop", false);
        wait_for_problem(&recorder, None);

        // Nothing is expected to arrive during a pause.
        recorder.pause().unwrap();
        thread::sleep(OUTPUT_STALL_THRESHOLD + Duration::from_millis(500));
        assert!(recorder.audio_warnings().is_empty());
    }

    #[test]
    fn recorder_warns_when_the_server_records_another_input() {
        let directory = tempfile::tempdir().unwrap();
        let recorder = recorder(directory.path(), |_| Some("saida.monitor".to_owned()));
        wait_for_problem(&recorder, Some(AudioProblem::Switched));
    }

    #[test]
    fn recorder_pauses_and_reports_a_microphone_that_failed() {
        let directory = tempfile::tempdir().unwrap();
        let mut recorder = recorder(directory.path(), |_| None);
        let microphone = recorder.audio_pipelines[0].pipeline.clone();
        gst::element_error!(microphone, gst::CoreError::Failed, ["device removed"]);
        wait_for_problem(&recorder, Some(AudioProblem::Stopped));
        let _ = microphone.set_state(gst::State::Null);
        recorder.pause().unwrap();
        assert_eq!(microphone.current_state(), gst::State::Null);
        let report = recorder.stop().unwrap();
        assert!(report.failure.is_none());
        assert!(report
            .warnings
            .iter()
            .any(|warning| warning.code == "media_pipeline_error"));
    }
}
