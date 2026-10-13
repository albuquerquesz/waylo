# Web screenshot capture

## Workflow

Choose **Capturar site** in Waylo's tray, enter an HTTP/HTTPS URL, and open the page. The bundled Chromium window is interactive: scroll to the section, dismiss popups, wait for the desired animation state, then return to Waylo and capture.

The default desktop viewport is 1280 × 832 CSS pixels with device density 2, producing a 2560 × 1664 PNG. The iPhone profile uses 402 × 874 CSS pixels at density 3, producing 1206 × 2622 pixels matching the current iPhone artwork. Chromium mobile and touch emulation are enabled for that profile; this is not Safari emulation. Browser window resizing does not change the capture viewport. Browser zoom that changes the viewport is rejected; reopen the page to restore it. Fonts and visible images are awaited before capture, with a 30-second page readiness deadline. Persistent network connections do not block readiness.

The original PNG is saved untouched alongside a version-1 sidecar containing optional `capture` metadata and `export.width`. New web documents start with the MacBook frame and publication width 1920. Legacy documents omit these fields and keep original-size export. The editor composes from source pixels, never its fitted preview. Publication export skips effect supersampling's intermediate downsample and resizes the completed composition once using Lanczos3. Smaller images are never enlarged. Copy, export, and autosave use the same output size.

2× density improves rasterized contours; it cannot make arbitrarily small text readable in a reduced presentation. A closer section or less dense layout is still necessary when text is too small.

## Responsive recapture

For a web screenshot, choosing a device whose profile differs from the image opens
a new interactive capture at the original URL. Review the responsive page, scroll,
dismiss popups or sign in, then confirm. Waylo saves a new PNG and sidecar and opens
another editor; the original document, annotations and history stay unchanged.
The new document keeps background, padding, radius, shadow, tilt and export size,
but starts without annotations and with centered/top-aligned device content.

Returning from iPhone to MacBook requests desktop recapture. Choosing no device
only removes the frame. A profile already matching the capture does not recapture;
neither do screenshots without web metadata. Older version-1 documents infer
profiles from viewport and density; unknown metrics require recapture. New captures
write optional `capture.profile` metadata without changing the document version.
Each review uses a temporary browser profile, so previous login and scroll state
are not transferred. Sites without responsive layouts are not rewritten by Waylo.
Cancellation or failure leaves the original untouched and closes the temporary
browser. An existing capture window must be closed before starting another.

## Browser packaging

`npm run prepare:web-browser` prepares the stable Linux x64 Chrome for Testing (Chromium engine) pinned by `src-tauri/resources/browser-manifest.json`. The archive is cached under `$XDG_CACHE_HOME/waylo-build` (or `~/.cache/waylo-build`), checked against SHA-256, and extracted with executable modes and bundled licenses intact. Credits are available through the browser's `chrome://credits` page. Desktop builds run this preparation automatically, verify the browser's shared-library dependencies, and include the complete browser resource directory. End users need neither Node nor an installed Chromium; no first-use download occurs.

The application uses Rust `chromiumoxide` over CDP. Chromium's sandbox remains enabled. Each capture uses a temporary profile and only one active session. Cancellation interrupts page navigation/readiness and waits for cleanup. Browser process startup has a 15-second deadline; cancellation during launch waits for that bounded startup before closing the process. Completion, cancellation, controller close, and Waylo exit terminate the managed browser and remove its profile. Network requests originate locally from Chromium; no screenshot service is used.

Updating the browser requires changing its pinned revision/URL/checksum together, running capture tests, and rebuilding the desktop bundles. Keep browser security updates part of Waylo releases. The AppImage retains the existing Linux runtime baseline; verify browser shared-library dependencies in the release environment.

## Validation

```bash
npm run prepare:web-browser
npx vitest run src/components/screenshot-editor
cargo test --manifest-path src-tauri/Cargo.toml --lib web_capture
cargo test --manifest-path src-tauri/Cargo.toml --lib screenshot_publication
cargo test --manifest-path src-tauri/Cargo.toml --lib real_browser_captures -- --ignored
```

The browser integration test uses only a local HTTP fixture and temporary output directory, checking loaded fonts, actual 2× PNG dimensions, scrolled content, duplicate sessions, closed browsers, and cancellation cleanup. It requires a local TTF font: default `/usr/share/fonts/liberation/LiberationSans-Regular.ttf`, override with `WAYLO_TEST_FONT`. Release validation must also exercise the visible Chromium window and capture through the packaged app, including copied/exported/autosaved PNG parity.
