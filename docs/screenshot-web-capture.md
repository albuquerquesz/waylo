# Web screenshot capture

## Workflow

Choose **Capturar site** in Pico's tray, enter an HTTP/HTTPS URL, and open the page. The bundled Chromium window is interactive: scroll to the section, dismiss popups, wait for the desired animation state, then return to Pico and capture.

The viewport is fixed at 1280 × 832 CSS pixels with device density 2, producing a 2560 × 1664 PNG. Browser window resizing does not change the capture viewport. Browser zoom that changes the viewport is rejected; reopen the page to restore it. Fonts and visible images are awaited before capture, with a 30-second page readiness deadline. Persistent network connections do not block readiness.

The original PNG is saved untouched alongside a version-1 sidecar containing optional `capture` metadata and `export.width`. New web documents start with the MacBook frame and publication width 1920. Legacy documents omit these fields and keep original-size export. The editor composes from source pixels, never its fitted preview. Publication export skips effect supersampling's intermediate downsample and resizes the completed composition once using Lanczos3. Smaller images are never enlarged. Copy, export, and autosave use the same output size.

2× density improves rasterized contours; it cannot make arbitrarily small text readable in a reduced presentation. A closer section or less dense layout is still necessary when text is too small.

## Browser packaging

`npm run prepare:web-browser` prepares the stable Linux x64 Chrome for Testing (Chromium engine) pinned by `src-tauri/resources/browser-manifest.json`. The archive is cached under `$XDG_CACHE_HOME/pico-build` (or `~/.cache/pico-build`), checked against SHA-256, and extracted with executable modes and bundled licenses intact. Credits are available through the browser's `chrome://credits` page. Desktop builds run this preparation automatically, verify the browser's shared-library dependencies, and include the complete browser resource directory. End users need neither Node nor an installed Chromium; no first-use download occurs.

The application uses Rust `chromiumoxide` over CDP. Chromium's sandbox remains enabled. Each capture uses a temporary profile and only one active session. Cancellation interrupts page navigation/readiness and waits for cleanup. Browser process startup has a 15-second deadline; cancellation during launch waits for that bounded startup before closing the process. Completion, cancellation, controller close, and Pico exit terminate the managed browser and remove its profile. Network requests originate locally from Chromium; no screenshot service is used.

Updating the browser requires changing its pinned revision/URL/checksum together, running capture tests, and rebuilding the desktop bundles. Keep browser security updates part of Pico releases. The AppImage retains the existing Linux runtime baseline; verify browser shared-library dependencies in the release environment.

## Validation

```bash
npm run prepare:web-browser
npx vitest run src/components/screenshot-editor
cargo test --manifest-path src-tauri/Cargo.toml --lib web_capture
cargo test --manifest-path src-tauri/Cargo.toml --lib screenshot_publication
cargo test --manifest-path src-tauri/Cargo.toml --lib real_browser_captures -- --ignored
```

The browser integration test uses only a local HTTP fixture and temporary output directory, checking loaded fonts, actual 2× PNG dimensions, scrolled content, duplicate sessions, closed browsers, and cancellation cleanup. It requires a local TTF font: default `/usr/share/fonts/liberation/LiberationSans-Regular.ttf`, override with `PICO_TEST_FONT`. Release validation must also exercise the visible Chromium window and capture through the packaged app, including copied/exported/autosaved PNG parity.
