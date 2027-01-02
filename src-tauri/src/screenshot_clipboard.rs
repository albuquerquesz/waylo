//! Puts screenshots on the clipboard and swaps a copy made before something was covered.

use crate::error::AppError;
use serde::Serialize;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, PoisonError};

/// Seconds to wait for the program that owns the clipboard, which may never answer.
const PASTE_TIMEOUT: &str = "5";

/// What Waylo put on the clipboard for one capture. One process takes a capture and edits it, so
/// this only needs to live in memory.
struct Copies {
    original: PathBuf,
    latest: Vec<u8>,
    /// Earlier ones, which a clipboard history can bring back.
    older: Vec<u64>,
}
static COPIES: Mutex<Option<Copies>> = Mutex::new(None);

impl Copies {
    fn remember(&mut self, png: &[u8]) {
        let previous = std::mem::replace(&mut self.latest, png.to_owned());
        self.older.extend(fingerprint(&previous));
    }

    /// Clipboard managers may encode the image again, so equal pixels count as the same image.
    fn include(&self, png: &[u8]) -> bool {
        png == self.latest
            || fingerprint(png).is_some_and(|image| {
                self.older.contains(&image) || fingerprint(&self.latest) == Some(image)
            })
    }
}

fn fingerprint(png: &[u8]) -> Option<u64> {
    let image = image::load_from_memory(png).ok()?.to_rgba8();
    let mut hasher = DefaultHasher::new();
    image.dimensions().hash(&mut hasher);
    image.as_raw().hash(&mut hasher);
    Some(hasher.finish())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ClipboardUpdate {
    Replaced,
    /// The clipboard does not hold a copy of this capture, so it was left alone.
    NotOurs,
    /// The clipboard may still hold the older copy.
    Failed,
}

#[cfg_attr(test, derive(Clone))]
enum Clipboard {
    Png(Vec<u8>),
    SomethingElse,
    Unreadable,
}

pub fn copy(original: &Path, png: &[u8]) -> Result<(), AppError> {
    let mut copies = COPIES.lock().unwrap_or_else(PoisonError::into_inner);
    copy_with(&mut copies, original, png, write_clipboard)
}

fn copy_with(
    copies: &mut Option<Copies>,
    original: &Path,
    png: &[u8],
    write: impl FnOnce(&[u8]) -> Result<(), AppError>,
) -> Result<(), AppError> {
    write(png)?;
    match copies.as_mut().filter(|copies| copies.original == original) {
        Some(copies) => copies.remember(png),
        None => {
            *copies = Some(Copies {
                original: original.to_owned(),
                latest: png.to_owned(),
                older: Vec::new(),
            });
        }
    }
    Ok(())
}

/// Replaces the copy of this capture with `png`, only while the clipboard still holds one.
pub fn replace_copy(original: &Path, png: &[u8]) -> ClipboardUpdate {
    let mut copies = COPIES.lock().unwrap_or_else(PoisonError::into_inner);
    replace_with(&mut copies, original, png, read_clipboard, write_clipboard)
}

fn replace_with(
    copies: &mut Option<Copies>,
    original: &Path,
    png: &[u8],
    mut read: impl FnMut() -> Clipboard,
    write: impl FnOnce(&[u8]) -> Result<(), AppError>,
) -> ClipboardUpdate {
    let Some(copies) = copies.as_mut().filter(|copies| copies.original == original) else {
        return ClipboardUpdate::NotOurs;
    };
    // Comparing takes time, so it only counts if the clipboard is still the same afterwards.
    let mut checked = None;
    loop {
        match read() {
            Clipboard::Png(current) if checked.as_ref() == Some(&current) => break,
            Clipboard::Png(current) if copies.include(&current) => checked = Some(current),
            Clipboard::Png(_) | Clipboard::SomethingElse => return ClipboardUpdate::NotOurs,
            Clipboard::Unreadable => return ClipboardUpdate::Failed,
        }
    }
    if let Err(error) = write(png) {
        tracing::warn!(%error, "could not replace the screenshot on the clipboard");
        return ClipboardUpdate::Failed;
    }
    copies.remember(png);
    ClipboardUpdate::Replaced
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

    fn ours() -> Option<Copies> {
        let mut copies = None;
        let first = png(200, CompressionType::Fast);
        copy_with(&mut copies, Path::new(CAPTURE), &first, |_| Ok(())).unwrap();
        copies
    }

    /// Runs the swap against pretend clipboard reads, the last one repeating; returns the
    /// outcome and what was written.
    fn swap(
        copies: &mut Option<Copies>,
        original: &str,
        reads: &[Clipboard],
        works: bool,
    ) -> (ClipboardUpdate, Option<Vec<u8>>) {
        let mut written = None;
        let mut reads = reads.iter();
        let mut current = reads.next().expect("a read");
        let outcome = replace_with(
            copies,
            Path::new(original),
            b"covered",
            || {
                let answer = current.clone();
                current = reads.next().unwrap_or(current);
                answer
            },
            |bytes| {
                if !works {
                    return Err(AppError::Storage("wl-copy failed".into()));
                }
                written = Some(bytes.to_vec());
                Ok(())
            },
        );
        (outcome, written)
    }

    #[test]
    fn replaces_its_own_copy_and_remembers_the_new_one() {
        let mut copies = ours();
        let first = Clipboard::Png(png(200, CompressionType::Fast));
        for clipboard in [
            first.clone(),
            Clipboard::Png(b"covered".to_vec()),
            // A clipboard history brought the first one back.
            first,
        ] {
            let (outcome, written) = swap(&mut copies, CAPTURE, &[clipboard], true);
            assert_eq!(outcome, ClipboardUpdate::Replaced);
            assert_eq!(written.as_deref(), Some(b"covered".as_slice()));
        }
    }

    #[test]
    fn remembers_every_copy_of_one_capture_but_not_the_ones_that_failed() {
        let mut copies = ours();
        let mut copy = |original: &str, shade, result: Result<(), AppError>| {
            let bytes = png(shade, CompressionType::Fast);
            let _ = copy_with(&mut copies, Path::new(original), &bytes, |_| result);
        };
        copy(CAPTURE, 150, Ok(()));
        copy(
            CAPTURE,
            100,
            Err(AppError::Storage("wl-copy failed".into())),
        );
        let known = |copies: &Option<Copies>, shade| {
            let copies = copies.as_ref().expect("copies should be kept");
            copies.include(&png(shade, CompressionType::Best))
        };
        assert_eq!(
            [200, 150, 100].map(|shade| known(&copies, shade)),
            [true, true, false]
        );
        let bytes = png(50, CompressionType::Fast);
        copy_with(
            &mut copies,
            Path::new("/captures/b.png"),
            &bytes,
            |_| Ok(()),
        )
        .unwrap();
        assert_eq!([200, 50].map(|shade| known(&copies, shade)), [false, true]);
    }

    #[test]
    fn leaves_alone_what_was_copied_during_the_check() {
        let first = Clipboard::Png(png(200, CompressionType::Best));
        for later in [
            Clipboard::SomethingElse,
            Clipboard::Png(png(90, CompressionType::Fast)),
        ] {
            let (outcome, written) = swap(&mut ours(), CAPTURE, &[first.clone(), later], true);
            assert_eq!((outcome, written), (ClipboardUpdate::NotOurs, None));
        }
    }

    #[test]
    fn recognizes_its_copy_after_a_clipboard_manager_encodes_it_again() {
        let again = png(200, CompressionType::Best);
        assert_ne!(again, png(200, CompressionType::Fast));
        assert_eq!(
            swap(&mut ours(), CAPTURE, &[Clipboard::Png(again)], true).0,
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
            let (outcome, written) = swap(&mut ours(), original, &[clipboard], true);
            assert_eq!(outcome, ClipboardUpdate::NotOurs);
            assert_eq!(written, None);
        }
    }

    #[test]
    fn reports_when_the_old_copy_may_still_be_there() {
        let mut copies = ours();
        let (outcome, written) = swap(&mut copies, CAPTURE, &[Clipboard::Unreadable], true);
        assert_eq!((outcome, written), (ClipboardUpdate::Failed, None));
        let first = [Clipboard::Png(png(200, CompressionType::Fast))];
        assert_eq!(
            swap(&mut copies, CAPTURE, &first, false).0,
            ClipboardUpdate::Failed
        );
        // Still known, so the next edit tries again.
        assert_eq!(
            swap(&mut copies, CAPTURE, &first, true).0,
            ClipboardUpdate::Replaced
        );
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
