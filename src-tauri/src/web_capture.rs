use chromiumoxide::cdp::browser_protocol::page::CaptureScreenshotFormat;
use chromiumoxide::cdp::browser_protocol::emulation::SetScrollbarsHiddenParams;
use chromiumoxide::{
    browser::{Browser, BrowserConfig},
    handler::viewport::Viewport,
    page::{Page, ScreenshotParams},
};
use futures::StreamExt;
use serde::Serialize;
use std::{
    future::Future,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use tempfile::TempDir;
use tokio::{
    sync::{watch, Mutex},
    task::JoinHandle,
};

use crate::screenshot::{self, ScreenshotCaptureResult};

pub const WIDTH: u32 = 1280;
pub const HEIGHT: u32 = 832;
pub const DENSITY: f64 = 2.0;
const TIMEOUT: Duration = Duration::from_secs(30);

// Wait for the current viewport's resources, not unrelated analytics/network traffic.
const READY_SCRIPT: &str = r#"(async () => {
    if (document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve, {once: true}));
    await document.fonts.ready;
    const visible = [...document.images].filter(image => {
        const r = image.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    });
    await Promise.all(visible.map(image => image.decode().catch(() => {})));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {url: location.href, width: innerWidth, height: innerHeight, density: devicePixelRatio};
})()"#;

#[derive(Clone, Default)]
pub struct WebCaptureState(Arc<Inner>);

struct Inner {
    operation: Mutex<()>,
    session: Mutex<Option<Session>>,
    cancel: watch::Sender<u64>,
}

impl Default for Inner {
    fn default() -> Self {
        Self {
            operation: Mutex::new(()),
            session: Mutex::new(None),
            cancel: watch::channel(0).0,
        }
    }
}

struct Session {
    browser: Browser,
    page: Page,
    handler: JoinHandle<()>,
    _profile: TempDir,
}

impl Session {
    async fn close(mut self) {
        let _ = tokio::time::timeout(Duration::from_secs(2), self.browser.close()).await;
        if tokio::time::timeout(Duration::from_secs(2), self.browser.wait())
            .await
            .is_err()
        {
            let _ = self.browser.kill().await;
        }
        self.handler.abort();
        let _ = self.handler.await;
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebCapturePreview {
    url: String,
    width: u32,
    height: u32,
    density: f64,
}

fn validate_url(value: &str) -> Result<String, String> {
    let url = url::Url::parse(value.trim()).map_err(|_| "Enter a valid HTTP or HTTPS URL")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("Only HTTP and HTTPS URLs are supported".into());
    }
    Ok(url.to_string())
}

fn browser_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let root = app.path().resource_dir().map_err(|e| e.to_string())?;
    let bundled = root.join("resources/chromium/chrome-linux64/chrome");
    if bundled.is_file() {
        return Ok(bundled);
    }
    #[cfg(debug_assertions)]
    {
        let development =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/chromium/chrome-linux64/chrome");
        if development.is_file() {
            return Ok(development);
        }
    }
    Err("The bundled capture browser is missing. Reinstall Pico.".into())
}

async fn cancellable<T>(
    cancel: &mut watch::Receiver<u64>,
    task: impl Future<Output = Result<T, String>>,
) -> Result<T, String> {
    tokio::select! {
        _ = cancel.changed() => Err("Web capture cancelled".into()),
        result = tokio::time::timeout(TIMEOUT, task) => result.map_err(|_| "The page did not become ready within 30 seconds. Try again.")?,
    }
}

impl WebCaptureState {
    pub async fn start(
        &self,
        app: &tauri::AppHandle,
        value: &str,
    ) -> Result<WebCapturePreview, String> {
        validate_url(value)?;
        self.start_browser(browser_path(app)?, value, false).await
    }

    async fn start_browser(
        &self,
        executable: PathBuf,
        value: &str,
        headless: bool,
    ) -> Result<WebCapturePreview, String> {
        let url = validate_url(value)?;
        let _operation = self
            .0
            .operation
            .try_lock()
            .map_err(|_| "A web capture operation is already active")?;
        if self.0.session.lock().await.is_some() {
            return Err("Close the current preview before opening another page".into());
        }
        let mut cancel = self.0.cancel.subscribe();
        let profile = tempfile::Builder::new()
            .prefix("pico-web-")
            .tempdir()
            .map_err(|e| e.to_string())?;
        let config = BrowserConfig::builder()
            .chrome_executable(executable)
            .user_data_dir(profile.path())
            .window_size(WIDTH, HEIGHT + 100)
            .viewport(Viewport {
                width: WIDTH,
                height: HEIGHT,
                device_scale_factor: Some(DENSITY),
                ..Default::default()
            })
            .respect_https_errors()
            .launch_timeout(Duration::from_secs(15))
            .request_timeout(TIMEOUT)
            .arg("--no-first-run");
        let config = if headless {
            config
        } else {
            config.with_head().arg("--ozone-platform=wayland")
        }
        .build()
        .map_err(|e| e.to_string())?;
        // Let the bounded launch finish so chromiumoxide can reap its child on error.
        // Dropping its startup future can otherwise orphan the browser process.
        let (browser, mut events) = Browser::launch(config).await.map_err(|e| e.to_string())?;
        let handler = tokio::spawn(async move {
            while let Some(result) = events.next().await {
                if result.is_err() {
                    break;
                }
            }
        });
        let page = match cancellable(&mut cancel, async {
            browser
                .new_page("about:blank")
                .await
                .map_err(|e| e.to_string())
        })
        .await
        {
            Ok(page) => page,
            Err(error) => {
                let mut browser = browser;
                let _ = tokio::time::timeout(Duration::from_secs(2), browser.close()).await;
                if tokio::time::timeout(Duration::from_secs(2), browser.wait())
                    .await
                    .is_err()
                {
                    let _ = browser.kill().await;
                }
                handler.abort();
                let _ = handler.await;
                return Err(error);
            }
        };
        let session = Session {
            browser,
            page,
            handler,
            _profile: profile,
        };
        let result = cancellable(&mut cancel, async {
            session.page.goto(&url).await.map_err(|e| e.to_string())?;
            ready(&session.page).await
        })
        .await;
        let result = match result {
            Ok(result) => result,
            Err(error) => {
                session.close().await;
                return Err(error);
            }
        };
        let mut slot = self.0.session.lock().await;
        if cancel.has_changed().unwrap_or(true) {
            drop(slot);
            session.close().await;
            return Err("Web capture cancelled".into());
        }
        *slot = Some(session);
        Ok(result)
    }

    pub async fn capture(&self) -> Result<ScreenshotCaptureResult, String> {
        self.capture_into(&screenshot::screenshot_directory().map_err(|e| e.to_string())?)
            .await
    }

    async fn capture_into(&self, directory: &Path) -> Result<ScreenshotCaptureResult, String> {
        let _operation = self
            .0
            .operation
            .try_lock()
            .map_err(|_| "A web capture operation is already active")?;
        let mut cancel = self.0.cancel.subscribe();
        let session = self
            .0
            .session
            .lock()
            .await
            .take()
            .ok_or("Open a page before capturing")?;
        let result = cancellable(&mut cancel, async {
            // Keep scrolling available in the preview; omit scrollbar chrome from the export.
            session.page.execute(SetScrollbarsHiddenParams::new(true)).await.map_err(|e| e.to_string())?;
            // Headed Chromium can retain native scrollbar painting despite the emulation flag.
            // Hide scrollbar widgets without changing overflow or the current scroll position.
            session.page.evaluate(r#"(() => {
                const style = document.createElement('style');
                style.textContent = '* { scrollbar-width: none !important; } ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }';
                document.documentElement.append(style);
            })()"#).await.map_err(|e| e.to_string())?;
            let preview = ready(&session.page).await?;
            let png = session.page.screenshot(ScreenshotParams::builder().format(CaptureScreenshotFormat::Png).full_page(false).build()).await.map_err(|e| e.to_string())?;
            // Reject changes in browser zoom/metrics rather than silently exporting a different density.
            if screenshot::png_dimensions(&png) != Some((WIDTH * 2, HEIGHT * 2)) {
                return Err("The browser returned unexpected capture dimensions. Reopen the page and try again.".into());
            }
            save_capture(directory, &png, &preview.url)
        }).await;
        session.close().await;
        if cancel.has_changed().unwrap_or(true) {
            if let Ok(capture) = result {
                let _ = std::fs::remove_file(capture.original_path);
                let _ = std::fs::remove_file(capture.sidecar_path);
            }
            return Err("Web capture cancelled".into());
        }
        result
    }

    pub async fn cancel(&self) {
        self.0
            .cancel
            .send_modify(|epoch| *epoch = epoch.wrapping_add(1));
        let session = self.0.session.lock().await.take();
        if let Some(session) = session {
            session.close().await;
        }
        // Cancellation completes only after a pending launch/capture has cleaned up.
        let _settled = self.0.operation.lock().await;
    }
}

async fn ready(page: &Page) -> Result<WebCapturePreview, String> {
    let result: serde_json::Value = page
        .evaluate(READY_SCRIPT)
        .await
        .map_err(|e| e.to_string())?
        .into_value()
        .map_err(|e| e.to_string())?;
    if result["width"].as_u64() != Some(u64::from(WIDTH))
        || result["height"].as_u64() != Some(u64::from(HEIGHT))
        || result["density"].as_f64() != Some(DENSITY)
    {
        return Err(
            "The page viewport changed. Reopen the page to restore capture settings.".into(),
        );
    }
    Ok(WebCapturePreview {
        url: validate_url(
            result["url"]
                .as_str()
                .ok_or("The page has no capture URL")?,
        )?,
        width: WIDTH,
        height: HEIGHT,
        density: DENSITY,
    })
}

fn save_capture(
    directory: &Path,
    png: &[u8],
    url: &str,
) -> Result<ScreenshotCaptureResult, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let name = format!("WebScreenshot-{stamp}");
    let original = directory.join(format!("{name}.png"));
    let sidecar = directory.join(format!("{name}.pico.json"));
    let document = serde_json::json!({
        "version": 1,
        "source": { "path": format!("{name}.png"), "width": WIDTH * 2, "height": HEIGHT * 2 },
        "capture": { "kind": "web", "url": url, "viewport": { "width": WIDTH, "height": HEIGHT }, "density": DENSITY },
        "export": { "width": 1920 },
        "frame": { "padding": 48, "radius": 18, "shadow": 24, "background": { "kind": "solid", "color": "#202124" }, "device": { "model": "macbook", "contentMode": "fill", "panX": 0, "panY": -1 } },
        "annotations": []
    });
    screenshot::atomic_write(&original, png).map_err(|e| e.to_string())?;
    if let Err(error) = screenshot::atomic_write(
        &sidecar,
        &serde_json::to_vec_pretty(&document).map_err(|e| e.to_string())?,
    ) {
        let _ = std::fs::remove_file(&original);
        return Err(error.to_string());
    }
    Ok(ScreenshotCaptureResult {
        original_path: original.to_string_lossy().into_owned(),
        sidecar_path: sidecar.to_string_lossy().into_owned(),
        width: WIDTH * 2,
        height: HEIGHT * 2,
        clipboard_copied: false,
    })
}

pub fn open_window(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("web-capture") {
        let _ = window.show();
        return window.set_focus().map_err(|e| e.to_string());
    }
    let window = tauri::WebviewWindowBuilder::new(
        app,
        "web-capture",
        tauri::WebviewUrl::App("index.html?windowType=web-capture".into()),
    )
    .title("Pico • Capturar site")
    .inner_size(560.0, 360.0)
    .min_inner_size(420.0, 320.0)
    .resizable(true)
    .build()
    .map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

pub fn open_editor(app: &tauri::AppHandle, result: &ScreenshotCaptureResult) -> Result<(), String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    tauri::WebviewWindowBuilder::new(
        app,
        format!("screenshot-editor-{stamp}"),
        tauri::WebviewUrl::App(
            format!(
                "index.html?windowType=screenshot-editor&imagePath={}",
                urlencoding::encode(&result.original_path)
            )
            .into(),
        ),
    )
    .title("Pico • Screenshot Editor")
    .inner_size(1200.0, 820.0)
    .resizable(true)
    .build()
    .map_err(|e| e.to_string())?
    .set_focus()
    .map_err(|e| e.to_string())
}

#[cfg(test)]
#[path = "web_capture_browser_tests.rs"]
mod browser_tests;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn permits_web_and_local_urls_only() {
        assert_eq!(
            validate_url(" http://localhost:5173/ ").unwrap(),
            "http://localhost:5173/"
        );
        assert!(validate_url("https://example.com").is_ok());
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hello",
            "not-a-url",
        ] {
            assert!(validate_url(url).is_err());
        }
    }
    #[test]
    fn persists_web_capture_defaults_without_touching_pixels() {
        let directory = tempfile::tempdir().unwrap();
        let bytes = b"original-pixels";
        let result = save_capture(directory.path(), bytes, "https://example.com/").unwrap();
        assert_eq!(std::fs::read(&result.original_path).unwrap(), bytes);
        let document = screenshot::load_document(Path::new(&result.sidecar_path)).unwrap();
        assert_eq!(document["source"]["width"], 2560);
        assert!(document["source"]["path"].is_string());
        assert_eq!(document["capture"]["density"], 2.0);
        assert_eq!(document["export"]["width"], 1920);
        assert_eq!(document["frame"]["device"]["contentMode"], "fill");
    }
}
