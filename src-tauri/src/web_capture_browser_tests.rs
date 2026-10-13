use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, Ordering};

struct FixtureServer {
    url: String,
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl FixtureServer {
    fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = stop.clone();
        let thread = std::thread::spawn(move || {
            while !stopped.load(Ordering::Relaxed) {
                if let Ok((mut stream, _)) = listener.accept() {
                    let mut request = [0; 4096];
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
                    let length = stream.read(&mut request).unwrap_or(0);
                    let request = String::from_utf8_lossy(&request[..length]);
                    if request.contains("GET /font.ttf ") {
                        std::thread::sleep(Duration::from_millis(200));
                        let font = std::env::var("WAYLO_TEST_FONT").unwrap_or_else(|_| {
                            "/usr/share/fonts/liberation/LiberationSans-Regular.ttf".into()
                        });
                        let body =
                            std::fs::read(font).expect("Set WAYLO_TEST_FONT to a local TTF file");
                        let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: font/ttf\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                        let _ = stream.write_all(&body);
                    } else if request.contains("GET /image.png ") {
                        std::thread::sleep(Duration::from_millis(200));
                        let image = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
                            40,
                            40,
                            image::Rgba([70, 110, 180, 255]),
                        ));
                        let mut body = std::io::Cursor::new(Vec::new());
                        image.write_to(&mut body, image::ImageFormat::Png).unwrap();
                        let body = body.into_inner();
                        let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                        let _ = stream.write_all(&body);
                    } else if request.contains("GET /never ") {
                        let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 1000000\r\n\r\n<html>");
                        while !stopped.load(Ordering::Relaxed) {
                            std::thread::sleep(Duration::from_millis(20));
                        }
                    } else {
                        let body = r#"<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>@font-face{font-family:Fixture;src:url('/font.ttf')}body{margin:0;font-family:Fixture,sans-serif}section{height:1000px;padding:24px;box-sizing:border-box;background:#ffffff}section+section{background:#206040}.columns{display:grid;grid-template-columns:1fr 1fr}.columns span{height:30px;background:#d08020}.columns span+span{background:#2060b0}@media(max-width:600px){.columns{grid-template-columns:1fr}}h1{margin:0;font-size:28px}p{font-size:14px}.animated{animation:reveal .2s forwards}@keyframes reveal{from{opacity:0}to{opacity:1}}</style><section><div class="columns"><span>First</span><span>Second</span></div><h1 class="animated">Typography at 2×</h1><p>Small text, real font rendering, no bitmap enlargement.</p><img src="/image.png" alt="Delayed image" width="40" height="40"></section><section><h1>Scrolled viewport</h1></section>"#;
                        let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
                    }
                } else {
                    std::thread::sleep(Duration::from_millis(10));
                }
            }
        });
        Self {
            url,
            stop,
            thread: Some(thread),
        }
    }
}

impl Drop for FixtureServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            thread.join().unwrap();
        }
    }
}

fn executable() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/chromium/chrome-linux64/chrome")
}

#[tokio::test]
async fn cancellation_interrupts_pending_and_already_cancelled_tasks() {
    let (sender, mut receiver) = watch::channel(0);
    sender.send_modify(|epoch| *epoch += 1);
    let result = cancellable::<()>(&mut receiver, std::future::pending()).await;
    assert_eq!(result.unwrap_err(), "Web capture cancelled");
}

#[tokio::test]
#[ignore = "Requires bundled Chromium and a TTF font; run prepare:web-browser first"]
async fn real_browser_captures_loaded_fonts_scrolled_viewport_and_cleans_up() {
    let fixture = FixtureServer::start();
    let state = WebCaptureState::default();
    let directory = tempfile::tempdir().unwrap();
    let headless = std::env::var_os("WAYLO_TEST_HEADED").is_none();
    let preview = state
        .start_browser(
            executable(),
            &fixture.url,
            headless,
            CaptureProfile::Desktop,
        )
        .await
        .unwrap();
    assert_eq!(
        (preview.width, preview.height, preview.density),
        (1280, 832, 2.0)
    );
    let profile;
    {
        let slot = state.0.session.lock().await;
        let session = slot.as_ref().unwrap();
        profile = session._profile.path().to_owned();
        let fonts: String = session
            .page
            .evaluate("document.fonts.status")
            .await
            .unwrap()
            .into_value()
            .unwrap();
        assert_eq!(fonts, "loaded");
        let image_loaded: bool = session
            .page
            .evaluate("document.images[0].complete && document.images[0].naturalWidth === 40")
            .await
            .unwrap()
            .into_value()
            .unwrap();
        assert!(image_loaded);
        if let Some(path) = std::env::var_os("WAYLO_TEST_ARTIFACTS") {
            let path = PathBuf::from(path);
            std::fs::create_dir_all(&path).unwrap();
            let png = session
                .page
                .screenshot(
                    ScreenshotParams::builder()
                        .format(CaptureScreenshotFormat::Png)
                        .build(),
                )
                .await
                .unwrap();
            let sample =
                save_capture(&path, &png, &fixture.url, CaptureProfile::Desktop, None).unwrap();
            std::fs::write(path.join("source.png"), &png).unwrap();
            std::fs::copy(sample.sidecar_path, path.join("source.waylo.json")).unwrap();
            use chromiumoxide::cdp::browser_protocol::emulation::SetDeviceMetricsOverrideParams;
            session
                .page
                .execute(SetDeviceMetricsOverrideParams::new(
                    WIDTH as i64,
                    HEIGHT as i64,
                    1.0,
                    false,
                ))
                .await
                .unwrap();
            let one_x = session
                .page
                .screenshot(
                    ScreenshotParams::builder()
                        .format(CaptureScreenshotFormat::Png)
                        .build(),
                )
                .await
                .unwrap();
            assert_eq!(screenshot::png_dimensions(&one_x), Some((WIDTH, HEIGHT)));
            std::fs::write(path.join("source-1x.png"), one_x).unwrap();
            session
                .page
                .execute(SetDeviceMetricsOverrideParams::new(
                    WIDTH as i64,
                    HEIGHT as i64,
                    DENSITY,
                    false,
                ))
                .await
                .unwrap();
        }
        session
            .page
            .evaluate("(() => { const style = document.createElement('style'); style.textContent = '::-webkit-scrollbar { width: 18px; background: #ff00ff; } ::-webkit-scrollbar-thumb { background: #ff00ff; }'; document.head.append(style); window.scrollTo(0, 1000); })()")
            .await
            .unwrap();
        if !headless {
            ready(&session.page, session.capture_profile).await.unwrap();
            let png = session
                .page
                .screenshot(
                    ScreenshotParams::builder()
                        .format(CaptureScreenshotFormat::Png)
                        .full_page(false)
                        .build(),
                )
                .await
                .unwrap();
            let before = image::load_from_memory(&png).unwrap().into_rgba8();
            assert_eq!(before.get_pixel(2559, 1200).0, [255, 0, 255, 255]);
        }
    }
    assert!(state
        .start_browser(
            executable(),
            &fixture.url,
            headless,
            CaptureProfile::Desktop
        )
        .await
        .is_err());
    let result = state.capture_into(directory.path()).await.unwrap();
    let image = image::open(&result.original_path).unwrap().into_rgba8();
    assert_eq!(image.dimensions(), (2560, 1664));
    assert_eq!(image.get_pixel(2000, 1200).0, [32, 96, 64, 255]);
    // The scrolled page background must reach the right edge without scrollbar pixels.
    assert_eq!(image.get_pixel(2559, 1200).0, [32, 96, 64, 255]);
    assert!(!profile.exists());
    assert!(state.0.session.lock().await.is_none());
    assert!(state.capture_into(directory.path()).await.is_err());
    state
        .start_browser(
            executable(),
            &fixture.url,
            headless,
            CaptureProfile::Desktop,
        )
        .await
        .unwrap();
    state
        .0
        .session
        .lock()
        .await
        .as_mut()
        .unwrap()
        .browser
        .kill()
        .await;
    assert!(state.capture_into(directory.path()).await.is_err());
    assert!(state.0.session.lock().await.is_none());
    let opening = state.clone();
    let url = format!("{}/never", fixture.url);
    let task = tokio::spawn(async move {
        opening
            .start_browser(executable(), &url, headless, CaptureProfile::Desktop)
            .await
    });
    tokio::time::sleep(Duration::from_millis(600)).await;
    state.cancel().await;
    assert!(tokio::time::timeout(Duration::from_secs(3), task)
        .await
        .unwrap()
        .unwrap()
        .is_err());
    assert!(state.0.session.lock().await.is_none());
}

#[tokio::test]
#[ignore = "Requires bundled Chromium and a TTF font"]
async fn real_browser_responsive_recapture_preserves_original_and_effects() {
    let fixture = FixtureServer::start();
    let state = WebCaptureState::default();
    let directory = tempfile::tempdir().unwrap();
    let headless = std::env::var_os("WAYLO_TEST_HEADED").is_none();
    state
        .start_browser(
            executable(),
            &fixture.url,
            headless,
            CaptureProfile::Desktop,
        )
        .await
        .unwrap();
    let original = state.capture_into(directory.path()).await.unwrap();
    let original_png = std::fs::read(&original.original_path).unwrap();
    let original_sidecar = std::fs::read(&original.sidecar_path).unwrap();
    let frame = serde_json::json!({"padding": 72, "radius": 22, "shadow": 31,
        "background": {"kind": "gradient", "from": "#123456", "to": "#abcdef", "angle": 45},
        "tilt": {"x": 10, "y": 5, "z": 0},
        "device": {"model": "macbook", "contentMode": "fill", "panX": 0.3, "panY": -0.2}});
    let request = WebCaptureRequest {
        url: fixture.url.clone(),
        profile: CaptureProfile::Iphone,
        frame: frame.clone(),
        export: Some(serde_json::json!({"width": null})),
    };
    state.prepare_recapture(request.clone()).await.unwrap();
    assert!(state.prepare_recapture(request.clone()).await.is_err());
    let preview = state
        .start_browser(executable(), &fixture.url, headless, CaptureProfile::Iphone)
        .await
        .unwrap();
    assert_eq!(
        (preview.width, preview.height, preview.density),
        (402, 874, 3.0)
    );
    let profile;
    {
        let slot = state.0.session.lock().await;
        let session = slot.as_ref().unwrap();
        profile = session._profile.path().to_owned();
        let metrics: serde_json::Value = session.page.evaluate("JSON.stringify({width:innerWidth,height:innerHeight,density:devicePixelRatio,touch:navigator.maxTouchPoints,columns:getComputedStyle(document.querySelector('.columns')).gridTemplateColumns,overflow:document.documentElement.scrollWidth>innerWidth})").await.unwrap().into_value::<String>().map(|value| serde_json::from_str(&value).unwrap()).unwrap();
        assert_eq!(metrics["width"], 402);
        assert_eq!(metrics["height"], 874);
        assert_eq!(metrics["density"], 3);
        assert!(metrics["touch"].as_u64().unwrap() > 0);
        assert_eq!(metrics["overflow"], false);
        assert_eq!(
            metrics["columns"]
                .as_str()
                .unwrap()
                .split_whitespace()
                .count(),
            1
        );
    }
    {
        let slot = state.0.session.lock().await;
        slot.as_ref()
            .unwrap()
            .page
            .evaluate("window.scrollTo(0, 1000)")
            .await
            .unwrap();
    }
    let mobile = state.capture_into(directory.path()).await.unwrap();
    assert_eq!(
        image::open(&mobile.original_path)
            .unwrap()
            .into_rgba8()
            .dimensions(),
        (1206, 2622)
    );
    let pixels = image::open(&mobile.original_path).unwrap().into_rgba8();
    assert_eq!(pixels.get_pixel(1205, 1200).0, [32, 96, 64, 255]);
    assert!(!profile.exists());
    let document = screenshot::load_document(Path::new(&mobile.sidecar_path)).unwrap();
    assert_eq!(document["capture"]["profile"], "iphone");
    assert_eq!(document["frame"]["background"], frame["background"]);
    assert_eq!(document["frame"]["tilt"], frame["tilt"]);
    for field in ["padding", "radius", "shadow"] {
        assert_eq!(document["frame"][field], frame[field]);
    }
    assert_eq!(document["frame"]["device"]["model"], "iphone");
    assert_eq!(document["frame"]["device"]["panY"], -1);
    assert_eq!(document["annotations"], serde_json::json!([]));
    assert!(document["export"]["width"].is_null());
    state.cancel().await;
    assert!(state.request().await.is_none());
    state
        .prepare_recapture(WebCaptureRequest {
            profile: CaptureProfile::Desktop,
            ..request.clone()
        })
        .await
        .unwrap();
    state
        .start_browser(
            executable(),
            &fixture.url,
            headless,
            CaptureProfile::Desktop,
        )
        .await
        .unwrap();
    let desktop = state.capture_into(directory.path()).await.unwrap();
    assert_eq!((desktop.width, desktop.height), (2560, 1664));
    state.cancel().await;
    // Cancelling a reviewed page must not produce or modify any capture files.
    let file_count = std::fs::read_dir(directory.path()).unwrap().count();
    state.prepare_recapture(request).await.unwrap();
    state
        .start_browser(executable(), &fixture.url, headless, CaptureProfile::Iphone)
        .await
        .unwrap();
    let cancelled_profile = state
        .0
        .session
        .lock()
        .await
        .as_ref()
        .unwrap()
        ._profile
        .path()
        .to_owned();
    state.cancel().await;
    assert!(!cancelled_profile.exists());
    assert!(state.request().await.is_none());
    assert_eq!(
        std::fs::read_dir(directory.path()).unwrap().count(),
        file_count
    );
    assert_eq!(std::fs::read(original.original_path).unwrap(), original_png);
    assert_eq!(
        std::fs::read(original.sidecar_path).unwrap(),
        original_sidecar
    );
}
