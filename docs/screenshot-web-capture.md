# Web screenshot capture

## Workflow

Choose **Capturar site** in Waylo's tray, enter an HTTP/HTTPS URL, and open the page. The Chromium window is interactive: scroll to the section, dismiss popups, wait for the desired animation state, then return to Waylo and capture.

The default desktop viewport is 1280 × 832 CSS pixels with device density 2, producing a 2560 × 1664 PNG. A mobile profile (402 × 874 CSS pixels at density 3, producing 1206 × 2622 pixels) exists in the capture backend but is not selectable in the interface at the moment. It uses Chromium mobile and touch emulation, not Safari. Browser window resizing does not change the capture viewport. Browser zoom that changes the viewport is rejected; reopen the page to restore it. Fonts and visible images are awaited before capture, with a 30-second page readiness deadline. Persistent network connections do not block readiness.

The original PNG is saved untouched alongside a version-1 sidecar containing optional `capture` metadata and `export.width`. New web documents start with publication width 1920. Legacy documents omit these fields and keep original-size export. The editor composes from source pixels, never its fitted preview. Publication export skips effect supersampling's intermediate downsample and resizes the completed composition once using Lanczos3. Smaller images are never enlarged. Copy, export, and autosave use the same output size.

2× density improves rasterized contours; it cannot make arbitrarily small text readable in a reduced presentation. A closer section or less dense layout is still necessary when text is too small.

## Responsive recapture

Recapturing a web screenshot with another profile was tied to the device frames and was removed together with them. The backend command stays for a future profile selector.

## Browser

Waylo does not bundle a browser. Web capture uses a Chromium based browser installed on the system, searched on `PATH` in this order: `chromium`, `chromium-browser`, `google-chrome-stable`, `google-chrome`, `brave`. On Arch Linux install it with `sudo pacman -S chromium`. When none is found, the capture window shows that instruction.

`npm run prepare:web-browser` still prepares the stable Linux x64 Chrome for Testing pinned by `src-tauri/resources/browser-manifest.json`. It is used only by development builds and by the browser integration tests, and it is not packaged. The archive is cached under `$XDG_CACHE_HOME/waylo-build` (or `~/.cache/waylo-build`) and checked against SHA-256.

The application uses Rust `chromiumoxide` over CDP. Chromium's sandbox remains enabled. Each capture uses a temporary profile and only one active session. Cancellation interrupts page navigation/readiness and waits for cleanup. Browser process startup has a 15-second deadline; cancellation during launch waits for that bounded startup before closing the process. Completion, cancellation, controller close, and Waylo exit terminate the managed browser and remove its profile. Network requests originate locally from Chromium; no screenshot service is used.


## Validation

```bash
npm run prepare:web-browser
npx vitest run src/components/screenshot-editor
cargo test --manifest-path src-tauri/Cargo.toml --lib web_capture
cargo test --manifest-path src-tauri/Cargo.toml --lib screenshot_publication
cargo test --manifest-path src-tauri/Cargo.toml --lib real_browser_captures -- --ignored
```

The browser integration test uses only a local HTTP fixture and temporary output directory, checking loaded fonts, actual 2× PNG dimensions, scrolled content, duplicate sessions, closed browsers, and cancellation cleanup. It requires a local TTF font: default `/usr/share/fonts/liberation/LiberationSans-Regular.ttf`, override with `WAYLO_TEST_FONT`. Release validation must also exercise the visible Chromium window and capture through the packaged app, including copied/exported/autosaved PNG parity.
