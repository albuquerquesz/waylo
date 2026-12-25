//! Read only mouse button presses and touchpad taps while recording. Never grab devices.
use crate::touchpad_tap::{TapDecoder, ABS_MT_POSITION_X, ABS_MT_POSITION_Y};
use std::fs::{self, File, OpenOptions};
use std::io::Read;
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::time::{Duration, Instant};

const EV_KEY: u16 = 1;
const BTN_LEFT: u16 = 0x110;
const BTN_RIGHT: u16 = 0x111;
const BTN_MIDDLE: u16 = 0x112;
const BTN_TOOL_FINGER: u16 = 0x145;

#[repr(C)]
#[derive(Clone, Copy)]
struct InputEvent {
    time: libc::timeval,
    kind: u16,
    code: u16,
    value: i32,
}

fn interaction(kind: u16, code: u16, value: i32) -> Option<&'static str> {
    if kind != EV_KEY || value != 1 {
        return None;
    }
    match code {
        BTN_LEFT => Some("click"),
        BTN_RIGHT => Some("right-click"),
        BTN_MIDDLE => Some("middle-click"),
        _ => None,
    }
}

/// Without the setting, keep physical clicks only instead of guessing.
fn tapping_enabled(reply: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(reply).is_ok_and(|option| {
        // Older Hyprland reports this option as an int, newer ones as a bool.
        option["int"] == 1 || option["bool"] == true
    })
}

fn query_tap_to_click() -> bool {
    std::process::Command::new("hyprctl")
        .args(["getoption", "input:touchpad:tap-to-click", "-j"])
        .output()
        .is_ok_and(|output| output.status.success() && tapping_enabled(&output.stdout))
}

/// Touchpad resolution in units per millimeter, or a 100 mm wide guess.
fn units_per_mm(file: &File, axis: u16) -> f64 {
    // struct input_absinfo: value, minimum, maximum, fuzz, flat, resolution.
    let mut info = [0i32; 6];
    // EVIOCGABS(axis), from linux/input.h.
    let request = 0x8000_0000u64
        | ((std::mem::size_of_val(&info) as u64) << 16)
        | (u64::from(b'E') << 8)
        | (0x40 + u64::from(axis));
    // SAFETY: ioctl writes one input_absinfo into a live buffer of that size.
    let result = unsafe {
        libc::ioctl(
            file.as_raw_fd(),
            request as libc::c_ulong,
            info.as_mut_ptr(),
        )
    };
    if result >= 0 && info[5] > 0 {
        f64::from(info[5])
    } else {
        (f64::from(info[2].saturating_sub(info[1])) / 100.0).max(1.0)
    }
}

struct Device {
    tap: Option<TapDecoder>,
    file: File,
    path: std::path::PathBuf,
    dropped: bool,
}

#[derive(Default)]
pub(crate) struct CursorButtons {
    devices: Vec<Device>,
    last_scan: Option<Instant>,
    tap_to_click: bool,
}

impl CursorButtons {
    fn refresh(&mut self) {
        if self
            .last_scan
            .is_some_and(|scan| scan.elapsed() < Duration::from_secs(2))
        {
            return;
        }
        let first_scan = self.last_scan.is_none();
        self.last_scan = Some(Instant::now());
        if first_scan {
            self.tap_to_click = query_tap_to_click();
        }
        let Ok(entries) = fs::read_dir("/dev/input") else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !entry.file_name().to_string_lossy().starts_with("event")
                || self.devices.iter().any(|device| device.path == path)
            {
                continue;
            }
            let Ok(file) = OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NONBLOCK | libc::O_CLOEXEC)
                .open(&path)
            else {
                continue;
            };
            let mut bits = [0u8; 96];
            // EVIOCGBIT(EV_KEY, sizeof(bits)), from linux/input.h.
            let request =
                0x8000_0000u64 | ((bits.len() as u64) << 16) | (u64::from(b'E') << 8) | 0x21;
            // SAFETY: ioctl writes at most the requested size to a live buffer.
            let result = unsafe {
                libc::ioctl(
                    file.as_raw_fd(),
                    request as libc::c_ulong,
                    bits.as_mut_ptr(),
                )
            };
            if result < 0
                || ![BTN_LEFT, BTN_RIGHT, BTN_MIDDLE]
                    .iter()
                    .any(|code| bits[*code as usize / 8] & (1 << (*code % 8)) != 0)
            {
                continue;
            }
            let finger = usize::from(BTN_TOOL_FINGER);
            let is_touchpad = bits[finger / 8] & (1 << (finger % 8)) != 0;
            let tap = (self.tap_to_click && is_touchpad).then(|| {
                TapDecoder::new((
                    units_per_mm(&file, ABS_MT_POSITION_X),
                    units_per_mm(&file, ABS_MT_POSITION_Y),
                ))
            });
            self.devices.push(Device {
                tap,
                file,
                path,
                dropped: false,
            });
        }
        if first_scan && self.devices.is_empty() {
            tracing::warn!("mouse click telemetry unavailable: no readable evdev pointer devices");
        }
    }

    pub(crate) fn poll(&mut self) -> Vec<&'static str> {
        self.refresh();
        let mut presses = Vec::new();
        self.devices.retain_mut(|device| {
            let mut bytes = [0u8; std::mem::size_of::<InputEvent>()];
            loop {
                match device.file.read(&mut bytes) {
                    Ok(size) if size == bytes.len() => {
                        // SAFETY: input_event has only integer fields; evdev returned a complete event.
                        let event = unsafe {
                            std::ptr::read_unaligned(bytes.as_ptr().cast::<InputEvent>())
                        };
                        if event.kind == 0 && event.code == 3 {
                            device.dropped = true;
                            if let Some(tap) = &mut device.tap {
                                tap.reset();
                            }
                        } else if event.kind == 0 && event.code == 0 {
                            device.dropped = false;
                        } else if !device.dropped {
                            if let Some(press) = interaction(event.kind, event.code, event.value) {
                                presses.push(press);
                            }
                            if let Some(tap) = &mut device.tap {
                                let time_ms = event.time.tv_sec * 1000 + event.time.tv_usec / 1000;
                                presses.extend(tap.event(
                                    time_ms,
                                    event.kind,
                                    event.code,
                                    event.value,
                                ));
                            }
                        }
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => return true,
                    Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                    _ => return false,
                }
            }
        });
        presses
    }
}

#[cfg(test)]
pub(crate) fn test_device() -> (CursorButtons, std::os::unix::net::UnixStream) {
    let (reader, writer) = std::os::unix::net::UnixStream::pair().unwrap();
    reader.set_nonblocking(true).unwrap();
    let fd: std::os::fd::OwnedFd = reader.into();
    (
        CursorButtons {
            devices: vec![Device {
                tap: None,
                file: File::from(fd),
                path: "fixture".into(),
                dropped: false,
            }],
            last_scan: Some(Instant::now()),
            tap_to_click: false,
        },
        writer,
    )
}

#[cfg(test)]
pub(crate) fn emit_test_event(
    writer: &mut std::os::unix::net::UnixStream,
    kind: u16,
    code: u16,
    value: i32,
) {
    use std::io::Write;
    let mut bytes = vec![0u8; std::mem::size_of::<InputEvent>()];
    let offset = std::mem::size_of::<libc::timeval>();
    bytes[offset..offset + 2].copy_from_slice(&kind.to_ne_bytes());
    bytes[offset + 2..offset + 4].copy_from_slice(&code.to_ne_bytes());
    bytes[offset + 4..offset + 8].copy_from_slice(&value.to_ne_bytes());
    writer.write_all(&bytes).unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_mouse_button_down_creates_clicks() {
        assert_eq!(interaction(EV_KEY, BTN_LEFT, 1), Some("click"));
        assert_eq!(interaction(EV_KEY, BTN_RIGHT, 1), Some("right-click"));
        assert_eq!(interaction(EV_KEY, BTN_MIDDLE, 1), Some("middle-click"));
        for value in [0, 2] {
            assert_eq!(interaction(EV_KEY, BTN_LEFT, value), None);
        }
        assert_eq!(interaction(EV_KEY, 30, 1), None);
        assert_eq!(interaction(2, BTN_LEFT, 1), None);
    }

    #[test]
    fn drains_events_once_and_discards_overrun_until_sync() {
        let (mut buttons, mut writer) = test_device();
        emit_test_event(&mut writer, EV_KEY, BTN_LEFT, 1);
        emit_test_event(&mut writer, EV_KEY, BTN_LEFT, 0);
        emit_test_event(&mut writer, EV_KEY, 30, 1);
        emit_test_event(&mut writer, 0, 3, 0); // SYN_DROPPED
        emit_test_event(&mut writer, EV_KEY, BTN_RIGHT, 1);
        emit_test_event(&mut writer, 0, 0, 0); // SYN_REPORT
        emit_test_event(&mut writer, EV_KEY, BTN_MIDDLE, 1);
        assert_eq!(buttons.poll(), vec!["click", "middle-click"]);
        assert!(buttons.poll().is_empty());
    }

    #[test]
    fn reads_tap_to_click_as_int_or_bool() {
        assert!(tapping_enabled(br#"{"int": 1}"#));
        assert!(tapping_enabled(br#"{"bool": true}"#));
        for reply in [
            &br#"{"int": 0}"#[..],
            br#"{"bool": false}"#,
            b"no such option",
        ] {
            assert!(!tapping_enabled(reply));
        }
    }

    #[test]
    #[ignore = "requires readable mouse devices"]
    fn live_mouse_devices_are_available() {
        let mut buttons = CursorButtons::default();
        buttons.refresh();
        assert!(!buttons.devices.is_empty());
    }
}
