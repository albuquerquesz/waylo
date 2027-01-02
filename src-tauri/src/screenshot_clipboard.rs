//! Puts screenshots on the clipboard and swaps a copy made before something was covered.

use crate::error::AppError;
use crate::screenshot::png_dimensions;
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, PoisonError};

/// Seconds to wait for the program that owns the clipboard, which may never answer.
const PASTE_TIMEOUT: &str = "5";

/// What Waylo last put on the clipboard, and the capture it came from. One process takes a
/// capture and edits it, so this only needs to live in memory.
struct LastCopy {
    original: PathBuf,
    png: Vec<u8>,
}
static LAST_COPY: Mutex<Option<LastCopy>> = Mutex::new(None);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ClipboardUpdate {
    Replaced,
    /// The clipboard does not hold a copy of this capture, so it was left alone.
    NotOurs,
    /// The clipboard may still hold the older copy.
    Failed,
}

enum Clipboard {
    Png(Vec<u8>),
    SomethingElse,
    Unreadable,
}

pub fn copy(original: &Path, png: &[u8]) -> Result<(), AppError> {
    write_clipboard(png)?;
    *LAST_COPY.lock().unwrap_or_else(PoisonError::into_inner) = Some(LastCopy {
        original: original.to_owned(),
        png: png.to_owned(),
    });
    Ok(())
}

/// Replaces the copy of this capture with `png`, only while the clipboard still holds it.
pub fn replace_copy(original: &Path, png: &[u8]) -> ClipboardUpdate {
    let mut last = LAST_COPY.lock().unwrap_or_else(PoisonError::into_inner);
    replace_last(&mut last, original, png, read_clipboard, write_clipboard)
}

fn replace_last(
    last: &mut Option<LastCopy>,
    original: &Path,
    png: &[u8],
    read: impl FnOnce() -> Clipboard,
    write: impl FnOnce(&[u8]) -> Result<(), AppError>,
) -> ClipboardUpdate {
    let Some(copy) = last.as_mut().filter(|copy| copy.original == original) else {
        return ClipboardUpdate::NotOurs;
    };
    match read() {
        Clipboard::Png(current) if same_image(&current, &copy.png) => {}
        Clipboard::Png(_) | Clipboard::SomethingElse => return ClipboardUpdate::NotOurs,
        Clipboard::Unreadable => return ClipboardUpdate::Failed,
    }
    if let Err(error) = write(png) {
        tracing::warn!(%error, "could not replace the screenshot on the clipboard");
        return ClipboardUpdate::Failed;
    }
    copy.png = png.to_owned();
    ClipboardUpdate::Replaced
}

/// Clipboard managers may encode the image again, so equal pixels count as the same image.
fn same_image(a: &[u8], b: &[u8]) -> bool {
    if a == b {
        return true;
    }
    if png_dimensions(a).is_none() || png_dimensions(a) != png_dimensions(b) {
        return false;
    }
    match (image::load_from_memory(a), image::load_from_memory(b)) {
        (Ok(a), Ok(b)) => a.to_rgba8() == b.to_rgba8(),
        _ => false,
    }
}

fn read_clipboard() -> Clipboard {
    let output = Command::new("timeout")
        .args([PASTE_TIMEOUT, "wl-paste", "--type", "image/png"])
        .stdin(Stdio::null())
        .output();
    match output {
        Ok(output) if output.status.success() => Clipboard::Png(output.stdout),
        Ok(output) if holds_no_png(&String::from_utf8_lossy(&output.stderr)) => {
            Clipboard::SomethingElse
        }
        Ok(output) => {
            tracing::warn!(status = %output.status, "could not read the clipboard");
            Clipboard::Unreadable
        }
        Err(error) => {
            tracing::warn!(%error, "could not read the clipboard");
            Clipboard::Unreadable
        }
    }
}

/// wl-paste exits with 1 for every failure; these messages mean it did look at the clipboard.
fn holds_no_png(stderr: &str) -> bool {
    [
        "Nothing is copied",
        "No selection",
        "No suitable type of content copied",
        "not available as requested type",
    ]
    .iter()
    .any(|message| stderr.contains(message))
}

fn write_clipboard(png: &[u8]) -> Result<(), AppError> {
    let mut child = Command::new("wl-copy")
        .args(["--type", "image/png"])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|error| AppError::Storage(format!("wl-copy is unavailable: {error}")))?;
    child
        .stdin
        .take()
        .ok_or_else(|| AppError::Storage("could not open wl-copy stdin".into()))?
        .write_all(png)
        .map_err(|error| AppError::Storage(error.to_string()))?;
    let status = child
        .wait()
        .map_err(|error| AppError::Storage(error.to_string()))?;
    if status.success() {
        Ok(())
    } else {
        Err(AppError::Storage("wl-copy failed".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    use image::{ExtendedColorType, ImageEncoder};

    const CAPTURE: &str = "/captures/a.png";

    fn png(shade: u8, compression: CompressionType) -> Vec<u8> {
        let mut bytes = Vec::new();
        PngEncoder::new_with_quality(&mut bytes, compression, FilterType::NoFilter)
            .write_image(&[shade; 64 * 64 * 3], 64, 64, ExtendedColorType::Rgb8)
            .expect("test image should encode");
        bytes
    }

    /// Runs the swap against a pretend clipboard; returns the outcome and what was written.
    fn swap(
        original: &str,
        clipboard: Clipboard,
        works: bool,
    ) -> (ClipboardUpdate, Option<Vec<u8>>, Vec<u8>) {
        let mut last = Some(LastCopy {
            original: CAPTURE.into(),
            png: png(200, CompressionType::Fast),
        });
        let mut written = None;
        let outcome = replace_last(
            &mut last,
            Path::new(original),
            b"covered",
            || clipboard,
            |bytes| {
                if !works {
                    return Err(AppError::Storage("wl-copy failed".into()));
                }
                written = Some(bytes.to_vec());
                Ok(())
            },
        );
        (outcome, written, last.expect("copy should be kept").png)
    }

    #[test]
    fn replaces_its_own_copy_and_remembers_the_new_one() {
        let (outcome, written, last) = swap(
            CAPTURE,
            Clipboard::Png(png(200, CompressionType::Fast)),
            true,
        );
        assert_eq!(outcome, ClipboardUpdate::Replaced);
        assert_eq!(written.as_deref(), Some(b"covered".as_slice()));
        assert_eq!(last, b"covered");
    }

    #[test]
    fn recognizes_its_copy_after_a_clipboard_manager_encodes_it_again() {
        let again = png(200, CompressionType::Best);
        assert_ne!(again, png(200, CompressionType::Fast));
        assert_eq!(
            swap(CAPTURE, Clipboard::Png(again), true).0,
            ClipboardUpdate::Replaced
        );
    }

    #[test]
    fn never_touches_what_someone_else_copied() {
        for (original, clipboard) in [
            (CAPTURE, Clipboard::SomethingElse),
            (CAPTURE, Clipboard::Png(png(90, CompressionType::Fast))),
            (CAPTURE, Clipboard::Png(b"not a png".to_vec())),
            // A copy of another capture is not replaced by this one.
            (
                "/captures/b.png",
                Clipboard::Png(png(200, CompressionType::Fast)),
            ),
        ] {
            let (outcome, written, _) = swap(original, clipboard, true);
            assert_eq!(outcome, ClipboardUpdate::NotOurs);
            assert_eq!(written, None);
        }
    }

    #[test]
    fn reports_when_the_old_copy_may_still_be_there() {
        let (outcome, written, _) = swap(CAPTURE, Clipboard::Unreadable, true);
        assert_eq!((outcome, written), (ClipboardUpdate::Failed, None));
        let ours = png(200, CompressionType::Fast);
        let (outcome, _, last) = swap(CAPTURE, Clipboard::Png(ours.clone()), false);
        assert_eq!(outcome, ClipboardUpdate::Failed);
        // Still known, so the next edit tries again.
        assert_eq!(last, ours);
    }

    #[test]
    fn tells_an_empty_clipboard_from_one_it_could_not_read() {
        assert!(holds_no_png("Nothing is copied"));
        assert!(holds_no_png(
            "Clipboard content is not available as requested type \"image/png\""
        ));
        assert!(!holds_no_png("Failed to connect to a Wayland server"));
        assert!(!holds_no_png(""));
    }
}
