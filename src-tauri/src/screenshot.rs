use crate::error::AppError;
use crate::screenshot_clipboard;
use crate::wallpaper_backup::keep_original_with_removed_wallpaper;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ScreenshotMode {
    Screen,
    Area,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScreenshotCaptureResult {
    pub original_path: String,
    pub sidecar_path: String,
    pub width: u32,
    pub height: u32,
    pub clipboard_copied: bool,
}

pub fn screenshot_directory() -> Result<PathBuf, AppError> {
    let base = std::env::var_os("XDG_PICTURES_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Pictures")))
        .ok_or_else(|| AppError::Storage("could not resolve the Pictures directory".into()))?;
    let directory = base.join("Waylo").join("Screenshots");
    fs::create_dir_all(&directory).map_err(|error| AppError::Storage(error.to_string()))?;
    Ok(directory)
}

pub fn capture(mode: ScreenshotMode) -> Result<ScreenshotCaptureResult, AppError> {
    let directory = screenshot_directory()?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| AppError::Storage(error.to_string()))?
        .as_secs();
    let base = directory.join(format!("Screenshot-{stamp}"));
    let original = base.with_extension("png");
    let sidecar = PathBuf::from(format!("{}.waylo.json", base.display()));
    let png = capture_png(mode)?;
    let (width, height) = png_dimensions(&png)
        .ok_or_else(|| AppError::Capture("captured image is not a valid PNG".into()))?;
    atomic_write(&original, &png)?;
    let document = serde_json::json!({
        "version": 1,
        "source": { "path": original.file_name().unwrap_or_default(), "width": width, "height": height },
        "frame": {
            "padding": crate::screenshot_frame::PADDING,
            "radius": crate::screenshot_frame::RADIUS,
            "shadow": crate::screenshot_frame::SHADOW,
            "background": { "kind": "solid", "color": crate::screenshot_frame::BACKGROUND }
        },
        "annotations": []
    });
    atomic_write(&sidecar, &serde_json::to_vec_pretty(&document).unwrap())?;
    let framed = crate::screenshot_frame::frame_default_png(&png).ok();
    let clipboard_png = framed.as_deref().unwrap_or(png.as_slice());
    let clipboard_copied = screenshot_clipboard::copy(&original, clipboard_png).is_ok();
    if let Some(bytes) = &framed {
        let _ = atomic_write(&edited_path(&original), bytes);
    }
    Ok(ScreenshotCaptureResult {
        original_path: original.to_string_lossy().into_owned(),
        sidecar_path: sidecar.to_string_lossy().into_owned(),
        width,
        height,
        clipboard_copied,
    })
}

fn prefer_grim_capture() -> bool {
    std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some()
        || std::env::var("XDG_CURRENT_DESKTOP")
            .map(|value| value.to_ascii_lowercase().contains("hyprland"))
            .unwrap_or(false)
}

fn capture_png(mode: ScreenshotMode) -> Result<Vec<u8>, AppError> {
    if prefer_grim_capture() {
        return capture_from_grim(mode).or_else(|grim_error| {
            tracing::warn!(%grim_error, "grim screenshot failed, falling back to portal");
            capture_from_portal(mode).and_then(|png| {
                png_dimensions(&png).ok_or_else(|| {
                    AppError::Portal("screenshot portal returned an invalid PNG".into())
                })?;
                Ok(png)
            })
        });
    }

    capture_from_portal(mode)
        .and_then(|png| {
            png_dimensions(&png).ok_or_else(|| {
                AppError::Portal("screenshot portal returned an invalid PNG".into())
            })?;
            Ok(png)
        })
        .or_else(|portal_error| {
            tracing::warn!(%portal_error, "screenshot portal unavailable, falling back to grim");
            capture_from_grim(mode)
        })
}

fn capture_from_portal(mode: ScreenshotMode) -> Result<Vec<u8>, AppError> {
    use ashpd::desktop::screenshot::{AvailableTargets, Screenshot};
    let target = match mode {
        ScreenshotMode::Screen => AvailableTargets::Screen,
        ScreenshotMode::Area => AvailableTargets::Area,
    };
    let response = tauri::async_runtime::block_on(async {
        Screenshot::request()
            .interactive(matches!(mode, ScreenshotMode::Area))
            .target(target)
            .send()
            .await
    })
    .map_err(|error| AppError::Portal(error.to_string()))?
    .response()
    .map_err(|error| AppError::Portal(error.to_string()))?;
    let uri = response.uri().as_str();
    let file_path = uri
        .strip_prefix("file://")
        .ok_or_else(|| AppError::Portal("portal returned a non-file screenshot URI".into()))?;
    let decoded =
        urlencoding::decode(file_path).map_err(|error| AppError::Portal(error.to_string()))?;
    fs::read(decoded.as_ref()).map_err(|error| AppError::Portal(error.to_string()))
}

fn capture_from_grim(mode: ScreenshotMode) -> Result<Vec<u8>, AppError> {
    let geometry = match mode {
        ScreenshotMode::Screen => None,
        ScreenshotMode::Area => {
            let output = Command::new("slurp")
                .args(["-f", "%x,%y,%w,%h"])
                .output()
                .map_err(|error| AppError::Capture(format!("slurp is unavailable: {error}")))?;
            if !output.status.success() {
                return Err(AppError::Capture("area selection was cancelled".into()));
            }
            let value = String::from_utf8_lossy(&output.stdout).trim().to_owned();
            if value.is_empty() {
                return Err(AppError::Capture(
                    "area selection returned no geometry".into(),
                ));
            }
            Some(value)
        }
    };
    let mut command = Command::new("grim");
    command.args(["-t", "png"]);
    if let Some(geometry) = geometry {
        let parts: Vec<&str> = geometry.split(',').collect();
        if parts.len() != 4 || parts.iter().any(|part| part.parse::<i32>().is_err()) {
            return Err(AppError::Capture("slurp returned invalid geometry".into()));
        }
        command.args([
            "-g",
            &format!("{},{} {}x{}", parts[0], parts[1], parts[2], parts[3]),
        ]);
    }
    command.arg("-");
    let output = command
        .output()
        .map_err(|error| AppError::Capture(format!("grim is unavailable: {error}")))?;
    if !output.status.success() {
        return Err(AppError::Capture(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ));
    }
    Ok(output.stdout)
}

pub fn load_document(path: &Path) -> Result<serde_json::Value, AppError> {
    serde_json::from_slice(&fs::read(path).map_err(|error| AppError::Storage(error.to_string()))?)
        .map_err(|error| AppError::Storage(error.to_string()))
}
pub fn save_document(path: &Path, document: &serde_json::Value) -> Result<(), AppError> {
    keep_original_with_removed_wallpaper(path)?;
    atomic_write(path, &serde_json::to_vec_pretty(document).unwrap())
}
pub fn write_export(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    atomic_write(path, bytes)
}

pub fn copy_background_asset(
    sidecar_path: &Path,
    source_path: &Path,
) -> Result<String, AppError> {
    let sidecar_name = sidecar_path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| AppError::Storage("invalid screenshot sidecar path".into()))?;
    let stem = sidecar_name
        .strip_suffix(".waylo.json")
        .ok_or_else(|| AppError::Storage("invalid screenshot sidecar name".into()))?;
    let source = source_path
        .canonicalize()
        .map_err(|error| AppError::Storage(error.to_string()))?;
    if !source.is_file() {
        return Err(AppError::Storage("background source is not a file".into()));
    }
    let extension = source
        .extension()
        .and_then(|extension| extension.to_str())
        .filter(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "png" | "jpg" | "jpeg" | "webp" | "avif"
            )
        })
        .ok_or_else(|| AppError::Storage("unsupported background image format".into()))?;
    let assets_name = format!("{stem}.assets");
    let assets_dir = sidecar_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(&assets_name);
    fs::create_dir_all(&assets_dir).map_err(|error| AppError::Storage(error.to_string()))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| AppError::Storage(error.to_string()))?
        .as_nanos();
    let file_name = format!("background-{stamp}.{}", extension.to_ascii_lowercase());
    let destination = assets_dir.join(&file_name);
    let temporary = destination.with_extension(format!("{}.tmp", extension.to_ascii_lowercase()));
    fs::copy(&source, &temporary).map_err(|error| AppError::Storage(error.to_string()))?;
    fs::rename(&temporary, &destination).map_err(|error| AppError::Storage(error.to_string()))?;
    // Retain earlier versions so screenshot history can undo background changes.
    Ok(format!("local:{assets_name}/{file_name}"))
}

pub fn edited_path(original: &Path) -> PathBuf {
    let stem = original
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("Screenshot");
    original.with_file_name(format!("{stem}-edited.png"))
}

pub fn open_toast(app: &tauri::AppHandle, image_path: &str) -> Result<(), AppError> {
    let original = PathBuf::from(image_path);
    let preview = edited_path(&original);
    let preview_path = if preview.is_file() {
        preview
    } else {
        original
    };
    let url = format!(
        "index.html?windowType=screenshot-toast&imagePath={}&previewPath={}",
        urlencoding::encode(image_path),
        urlencoding::encode(&preview_path.to_string_lossy())
    );
    let (x, y) = toast_origin(app);
    let window = tauri::WebviewWindowBuilder::new(
        app,
        "screenshot-toast",
        tauri::WebviewUrl::App(url.into()),
    )
    .title("Waylo")
    .inner_size(300.0, 220.0)
    .position(x, y)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible_on_all_workspaces(true)
    .shadow(false)
    .build()
    .map_err(|error| AppError::Window(error.to_string()))?;
    window
        .set_focusable(false)
        .map_err(|error| AppError::Window(error.to_string()))?;
    Ok(())
}

fn toast_origin(app: &tauri::AppHandle) -> (f64, f64) {
    let width = 300.0;
    let height = 220.0;
    let margin = 16.0;
    let Some(window) = app.get_webview_window("main") else {
        return (margin, margin);
    };
    let Ok(Some(monitor)) = window.current_monitor() else {
        return (margin, margin);
    };
    let Ok(scale) = window.scale_factor() else {
        return (margin, margin);
    };
    let scale = scale.max(1.0);
    let work = monitor.work_area();
    let x = work.position.x as f64 / scale + work.size.width as f64 / scale - width - margin;
    let y = work.position.y as f64 / scale + work.size.height as f64 / scale - height - margin;
    (x.max(0.0), y.max(0.0))
}

pub fn open_editor(app: &tauri::AppHandle, image_path: &str) -> Result<(), AppError> {
    let url = format!(
        "index.html?windowType=screenshot-editor&imagePath={}",
        urlencoding::encode(image_path)
    );
    let window = tauri::WebviewWindowBuilder::new(
        app,
        "screenshot-editor",
        tauri::WebviewUrl::App(url.into()),
    )
    .title("Screenshot Editor")
    .inner_size(1200.0, 820.0)
    .resizable(true)
    .build()
    .map_err(|error| AppError::Window(error.to_string()))?;
    if let Some(main) = app.get_webview_window("main") {
        main.close()
            .map_err(|error| AppError::Window(error.to_string()))?;
    }
    window
        .set_focus()
        .map_err(|error| AppError::Window(error.to_string()))
}

pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let temporary = path.with_extension(format!(
        "{}.tmp",
        path.extension().and_then(|x| x.to_str()).unwrap_or("file")
    ));
    replace_file(&temporary, path, bytes).map_err(|error| AppError::Storage(error.to_string()))
}

/// Writes `bytes` to `temporary` and moves it over `path`.
pub(crate) fn replace_file(temporary: &Path, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    fs::write(temporary, bytes)
        .and_then(|()| fs::rename(temporary, path))
        .inspect_err(|_| {
            // A partial file would keep taking space on a full disk.
            let _ = fs::remove_file(temporary);
        })
}
pub(crate) fn png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        Some((
            u32::from_be_bytes(bytes[16..20].try_into().ok()?),
            u32::from_be_bytes(bytes[20..24].try_into().ok()?),
        ))
    } else {
        None
    }
}

pub fn parse_cli(args: &[String]) -> Result<Option<ScreenshotMode>, String> {
    if args.get(1).map(String::as_str) != Some("screenshot") {
        return Ok(None);
    }
    let mut mode = ScreenshotMode::Screen;
    let mut explicit_mode = false;
    for arg in args.iter().skip(2) {
        match arg.as_str() {
            "--screen" => {
                if explicit_mode && !matches!(mode, ScreenshotMode::Screen) {
                    return Err("--screen and --area cannot be combined".into());
                }
                mode = ScreenshotMode::Screen;
                explicit_mode = true;
            }
            "--area" => {
                if explicit_mode && !matches!(mode, ScreenshotMode::Area) {
                    return Err("--screen and --area cannot be combined".into());
                }
                mode = ScreenshotMode::Area;
                explicit_mode = true;
            }
            value => return Err(format!("unknown screenshot option: {value}")),
        }
    }
    Ok(Some(mode))
}

#[cfg(test)]
mod tests {
    use super::{parse_cli, prefer_grim_capture, replace_file, ScreenshotMode};

    #[test]
    fn leaves_no_temporary_file_behind() {
        let directory = tempfile::tempdir().unwrap();
        let (temporary, path) = (directory.path().join("a.tmp"), directory.path().join("a"));
        replace_file(&temporary, &path, b"saved").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"saved");
        // The write works and the move does not.
        let folder = directory.path().join("folder");
        std::fs::create_dir(&folder).unwrap();
        assert!(replace_file(&temporary, &folder, b"lost").is_err());
        assert!(!temporary.exists());
    }

    #[test]
    fn defaults_to_screen() {
        assert!(matches!(
            parse_cli(&["app".into(), "screenshot".into()]).unwrap(),
            Some(ScreenshotMode::Screen)
        ));
    }
    #[test]
    fn parses_area() {
        assert!(matches!(
            parse_cli(&["app".into(), "screenshot".into(), "--area".into()]).unwrap(),
            Some(ScreenshotMode::Area)
        ));
    }
    #[test]
    fn rejects_conflicting_modes() {
        assert!(parse_cli(&[
            "app".into(),
            "screenshot".into(),
            "--screen".into(),
            "--area".into()
        ])
        .is_err());
    }
    #[test]
    fn prefers_grim_when_hyprland_signature_is_set() {
        // SAFETY: this test process exclusively owns the env var for the assertion window.
        unsafe {
            std::env::set_var("HYPRLAND_INSTANCE_SIGNATURE", "test-signature");
        }
        assert!(prefer_grim_capture());
        unsafe {
            std::env::remove_var("HYPRLAND_INSTANCE_SIGNATURE");
        }
    }
}
