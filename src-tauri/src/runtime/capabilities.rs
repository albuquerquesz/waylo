use super::types::{CapabilityStatus, RuntimeCapabilities};
use crate::capture::CaptureCapabilities;
use crate::media;
use std::path::Path;

pub fn detect() -> RuntimeCapabilities {
    let legacy = CaptureCapabilities::detect();
    let wayland_session = std::env::var_os("WAYLAND_DISPLAY").is_some();
    let compositor = if std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some() {
        Some("hyprland".to_owned())
    } else {
        None
    };
    let compositor_supported = wayland_session && compositor.as_deref() == Some("hyprland");

    let portal = if legacy.portal_available && compositor_supported {
        CapabilityStatus::available()
    } else if !compositor_supported {
        CapabilityStatus::unavailable(
            "A Hyprland Wayland session is required for portal capture.",
            "Start the application from Hyprland on Wayland.",
        )
    } else {
        CapabilityStatus::unavailable(
            "The xdg-desktop-portal Hyprland backend was not found.",
            "Install and start xdg-desktop-portal and xdg-desktop-portal-hyprland.",
        )
    };

    let pipewire = if legacy.pipewire_available {
        CapabilityStatus::available()
    } else {
        CapabilityStatus::unavailable(
            "PipeWire tools are not available.",
            "Start PipeWire/WirePlumber and install the PipeWire utilities.",
        )
    };
    let gstreamer = if legacy.gstreamer_available {
        CapabilityStatus::available()
    } else {
        CapabilityStatus::unavailable(
            "GStreamer 1.0 tools are not available.",
            "Install GStreamer and its base/good/bad/ugly plugin packages.",
        )
    };
    let h264_encoder = if media::h264_encoder_available() {
        CapabilityStatus::available()
    } else {
        CapabilityStatus::unavailable(
            "No H.264 GStreamer encoder is available.",
            "Install OpenH264, x264, or a VA-API/NVENC H.264 encoder plugin.",
        )
    };

    let capture_status = |available: bool, reason: &str, action: &str| {
        if available {
            CapabilityStatus::available()
        } else {
            CapabilityStatus::unavailable(reason, action)
        }
    };

    RuntimeCapabilities {
        platform: "linux".to_owned(),
        wayland_session,
        compositor,
        compositor_supported,
        portal,
        pipewire,
        gstreamer,
        h264_encoder,
        monitor_capture: capture_status(
            legacy.monitor && compositor_supported,
            "Monitor capture is unavailable from the current portal session.",
            "Check the desktop portal and retry the capture.",
        ),
        window_capture: capture_status(
            legacy.window && compositor_supported,
            "Window capture is unavailable from the current portal session.",
            "Check the desktop portal and retry the capture.",
        ),
        region_capture: capture_status(
            legacy.region && compositor_supported,
            "Region selection requires the slurp utility and portal capture.",
            "Install slurp and check the desktop portal.",
        ),
        microphone: capture_status(
            legacy.microphone,
            "No PipeWire/PulseAudio microphone source was detected.",
            "Connect a microphone or continue without microphone audio.",
        ),
        system_audio: capture_status(
            legacy.system_audio,
            "System audio capture is unavailable.",
            "Start PulseAudio/PipeWire compatibility and retry.",
        ),
        cursor_telemetry: capture_status(
            legacy.cursor_polling && command_exists("hyprctl"),
            "Hyprland cursor telemetry is unavailable.",
            "Run the application inside Hyprland; video capture can continue without telemetry.",
        ),
    }
}

fn command_exists(command: &str) -> bool {
    std::env::var_os("PATH")
        .into_iter()
        .flat_map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
        .any(|directory| Path::new(&directory).join(command).is_file())
}

#[cfg(test)]
mod tests {
    use super::detect;

    #[test]
    fn capability_probe_is_serializable_without_a_desktop() {
        let capabilities = detect();
        let value = serde_json::to_value(capabilities).expect("capabilities should serialize");
        assert!(value.get("portal").is_some());
        assert!(value.get("h264Encoder").is_some());
        assert!(value.get("cursorTelemetry").is_some());
    }
}
