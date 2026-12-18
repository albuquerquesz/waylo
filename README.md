<p align="center">
  <img width="220" alt="Waylo logo" src="docs/brand/waylo/logo.png" />
</p>

### A Recordly fork for Arch Linux + Hyprland.

**Waylo** is an independent, open-source fork of **[Recordly](https://github.com/webadderallorg/Recordly)** tailored for **Arch Linux + Hyprland on Wayland**. Record a demo, grab a screenshot, and ship it with auto-zooms, a styled frame, and annotations, all from one tray icon.

Waylo is not an official Recordly release and is not affiliated with or endorsed by the Recordly project.

## What is Waylo?

Waylo lives in your tray. One shortcut starts a recording; another captures a screenshot straight into an editor. When you stop, the footage opens in a timeline where you add zooms, smooth the cursor, drop it into a styled background, and export an MP4 or GIF. No motion designer, no second app.

Waylo runs exclusively on **Linux with Hyprland and Wayland**. Other desktop environments, X11 sessions, macOS, and Windows are unsupported.

Under the hood, the Tauri runtime uses the XDG ScreenCast portal, PipeWire, and GStreamer. It supports monitor, window, and `slurp` region capture, separate microphone and system-audio sidecars, pause/resume, and Hyprland cursor telemetry.

---

# Core Features

## Screenshots that look finished

Capture the full screen or an area with `Ctrl+Print` / `Ctrl+Shift+Print`. The Screenshot Editor opens right away with:

- annotation tools: rectangle, ellipse, arrow, pen, highlighter, blur, text
- a gradient catalog plus your own saved gradients
- 3D tilt presets (front, left, right, top, bottom, isometric) with fine X/Y/Z control
- padding, rounded corners, and drop shadow
- undo/redo with `Ctrl+Z` / `Ctrl+Shift+Z`
- fit-to-window preview and a 100% inspection mode that maps one image pixel to one physical display pixel, with scrolling for large captures
- device mockups that fill the screen with native capture pixels; use Navigate to drag the image and choose the visible crop

Every edit autosaves. The original PNG stays untouched; the composed result lands next to it as `Screenshot-*-edited.png`, with source pixels preserved at their native resolution so text and UI stay crisp.

## Auto-zooms, cursor polish, and styled frames

Waylo emphasizes activity with zoom suggestions, smooths cursor movement, adds motion effects, and places the final composition inside a styled frame with wallpapers, colors, gradients, blur, padding, and shadows.

## Dynamic webcam bubble overlays

Add webcam footage as an overlay bubble, position it with presets or custom coordinates, mirror it, control shadow and roundness, and make it react to zoom so it stays balanced during motion.

## Timeline editing built for demos

Drag-and-drop timeline tools for zooms, trims, speed regions, annotations, extra audio regions, and crop-aware edits. Save and reopen work as `.project` files.

<p>
  <img width="450" alt="Waylo timeline editor" src="https://github.com/user-attachments/assets/3692bd8f-7b8d-4a93-b696-d17c828487ea" />
</p>

---

## All Features

### Recording

- Record an entire display or a single app window
- Jump directly from recording into the editor
- Capture microphone audio and system audio
- Pause and resume a recording
- Resume editing from saved `.project` files
- Open existing recordings or project files from the app

### Screenshots

- Full-screen and area capture from the tray, global shortcuts, or the `waylo screenshot` CLI
- **Capturar site** in the tray opens an interactive Chromium preview (uses the Chromium installed on your system). Capture the visible section at 1280 × 832 CSS pixels with 2× density, after fonts and visible images load.
- Web captures open in a MacBook mockup and default to a 1920 px PNG for publication. Choose **Original** to keep the full composition; copying, exporting, and autosave share the selected size.
- Prefers `grim` on Hyprland, with the XDG Screenshot portal as fallback
- Copies the framed capture to the Wayland clipboard and shows a corner thumbnail that does not take focus. Edit opens the Screenshot Editor.
- Screenshot Editor with annotations, gradients, 3D tilt, padding, and shadow
- Autosave to a `.waylo.json` sidecar plus a composed `-edited.png`
- Irreversible blur regions you can select, move and resize; share the `-edited.png`, not the original. See [blur regions](docs/screenshot-blur.md).
- Pixel-perfect source composition with supersampled effects

Web capture uses a separate temporary browser profile. Scroll, dismiss cookie banners, and return to Waylo to capture. Personal browser sessions are not imported. Only the visible viewport is captured; text size depends on the site's layout, while 2× density improves edge definition. See [web capture packaging and validation](docs/screenshot-web-capture.md).

### Timeline and Editing

- Drag-and-drop timeline editing
- Trim unwanted sections
- Add manual zoom regions
- Automatic zoom suggestions based on cursor activity
- Speed-up and slow-down regions
- Text, image, and figure annotations
- Extra audio regions on the timeline
- Crop the recorded frame
- Save and reopen projects with editor state preserved

### Cursor Controls

- Show or hide the rendered cursor overlay
- Cursor size adjustment
- Cursor smoothing
- Cursor motion blur
- Cursor click bounce
- Cursor sway
- Cursor loop mode for cleaner looping exports
- Styled cursor assets for the rendered overlay

### Webcam Overlay

- Enable or disable webcam overlay footage
- Upload, replace, or remove webcam footage
- Mirror webcam footage
- Size, margin, roundness, and shadow controls
- Preset positions and custom X/Y placement
- Optional zoom-reactive webcam scaling

### Frame Styling and Backgrounds

- Built-in wallpapers and runtime wallpaper discovery
- Custom uploaded backgrounds
- Solid color and gradient backgrounds
- Frame padding, rounded corners, background blur, drop shadows
- Aspect ratio presets for the final frame

### Export

- MP4 export
- GIF export with frame-rate, loop, and size presets
- Export quality selection
- Aspect ratio and output dimension controls
- Reveal exported files in the system file manager

### Workflow and Usability

- Resident tray app with global shortcuts and XDG Autostart
- Customizable keyboard shortcuts with an in-app reference
- Project persistence for editor preferences
- Localised UI (11 languages)

---

# Screenshots

<p align="center">
  <img src="https://i.postimg.cc/8CrQtGJf/Screenshot-2026-04-30-at-5-11-52-pm.png" width="700" alt="Waylo recording interface">
</p>

<p align="center">
  <img src="https://i.postimg.cc/pLSMfrTM/Screenshot-2026-04-30-at-5-11-45-pm.png" width="700" alt="Waylo editor">
</p>

<p align="center">
  <img src="https://i.postimg.cc/Zn9VY6bg/Screenshot-2026-03-18-at-6-32-59-pm.png" width="700" alt="Waylo timeline">
</p>

---

# Installation

## Download a build

Prebuilt AppImages are published at:

https://github.com/albuquerquesz/waylo/releases

Waylo is in pre-release (v0.1.0): expect rough edges and please open an issue when something breaks. Verify the download with `SHA256SUMS.txt` from the same release.

Make the AppImage executable and place it on your `PATH` (for example `~/.local/bin/waylo`) so the `waylo` CLI and the desktop entry both work.

Quick install of the latest pre-release into `~/.local/bin`:

```bash
cd "$(mktemp -d)"
base=https://github.com/albuquerquesz/waylo/releases/download/v0.1.0
curl -fLO "$base/Waylo_0.1.0_amd64.AppImage" -O "$base/SHA256SUMS.txt"
sha256sum --ignore-missing -c SHA256SUMS.txt
install -Dm755 Waylo_0.1.0_amd64.AppImage ~/.local/bin/waylo
waylo
```

If the AppImage fails to start, run it from a terminal and check the error. A missing `libfuse2` is the usual cause; run it with `APPIMAGE_EXTRACT_AND_RUN=1 waylo` or install `fuse2`. A `.deb` is also published for Debian-based systems, but only Arch + Hyprland is supported.

## Arch Linux + Hyprland runtime dependencies

The Wayland capture path intentionally uses system multimedia components. Install the portal, PipeWire session manager, GStreamer plugins, and the screenshot tools before launching Waylo:

```bash
sudo pacman -S xdg-desktop-portal xdg-desktop-portal-hyprland \
  pipewire wireplumber gst-plugin-pipewire gst-plugins-base \
  gst-plugins-good gst-plugins-ugly gst-libav grim slurp wl-clipboard chromium
```

Ensure PipeWire/WirePlumber are running in the user session. The encoder prefers an available VA-API/NVENC H.264 plugin and falls back to `x264enc`.

---

## Build from source

### Prerequisites

Node.js, npm, and a Rust toolchain, plus the Tauri Linux build dependencies for your distribution.

### Steps

```bash
git clone https://github.com/albuquerquesz/waylo.git
cd waylo
npm install
npm run desktop:dev
```

For a packaged AppImage:

```bash
NO_STRIP=1 APPIMAGE_EXTRACT_AND_RUN=1 npm run desktop:build
```

The bundle is written to `src-tauri/target/release/bundle/appimage/`.

---

# System Requirements

| Platform | Minimum version | Notes |
|---|---|---|
| **Linux** | Hyprland + Wayland | Tauri + XDG ScreenCast + PipeWire/GStreamer. Global shortcuts need Hyprland 0.56 or newer. |

---

# Usage

## Record

1. Launch Waylo. It starts in the background with a tray icon.
2. Right-click the icon and choose **Abrir gravador**.
3. Select a screen or window and configure audio options.
4. Start recording.
5. Stop recording to open the editor.

Right-click the tray icon to open the recorder, start or stop recording, capture the full screen or a selected area, or quit Waylo. `Alt+R` toggles recording globally; the HUD appears while a recording is active. Hiding the HUD does not stop recording or quit Waylo.

## Screenshot

Screenshots run independently of recording and never interrupt an active session:

```bash
waylo screenshot          # full screen
waylo screenshot --area   # select an area
```

Each capture is stored under `~/Pictures/Waylo/Screenshots`. The original PNG stays untouched. Waylo frames it with the default padding, radius, and solid background, copies that framed PNG to the Wayland clipboard when `wl-copy` is available, and writes the same bytes as `Screenshot-*-edited.png`. A thumbnail sits in the corner for a few seconds without taking focus. **Editar** opens the Screenshot Editor. Annotations and later frame changes still autosave to the neighboring `.waylo.json` file.

On Hyprland 0.56 or newer, Waylo registers three global shortcuts when it starts: `Ctrl+Print` captures the full screen, `Ctrl+Shift+Print` selects an area, and `Alt+R` toggles recording. Waylo adds itself to XDG Autostart on first launch, so the tray and shortcuts return at login. No Hyprland bind is required. If the compositor rejects a shortcut because it is already in use, Waylo reports that and the CLI commands above remain available.

Older Hyprland versions can still use manual binds:

```ini
bind = $mainMod, S, exec, waylo screenshot
bind = $mainMod SHIFT, S, exec, waylo screenshot --area
```

## Edit

Inside the video editor you can:

- add trims, zooms, speed regions, and annotations
- tune cursor behavior and preview volume
- style the frame with wallpapers, colors, gradients, blur, padding, and corners
- add or adjust webcam overlay footage
- add extra audio regions
- crop the frame and choose an aspect ratio

Save your work anytime as a `.project` file.

## Export

- **MP4** for standard video output
- **GIF** for lightweight sharing and loops

Adjust quality, GIF frame rate, GIF looping, and output size before export.

---

# Limitations

### Cursor capture

Waylo renders a polished cursor overlay on top of the recording. Cursor telemetry is sampled through `hyprctl` and persisted beside the recording.

### System audio

Requires PipeWire.

---

# How It Works

Waylo combines a Hyprland capture layer with a renderer-driven editor and export pipeline.

**Capture**
- Tauri coordinates the Hyprland desktop application
- XDG ScreenCast negotiates the recording stream
- PipeWire/GStreamer encode video and optional audio sidecars
- `grim` (or the XDG Screenshot portal) captures screenshots

**Editing**
- Timeline regions define zooms, trims, speed changes, audio overlays, and annotations
- Cursor and webcam styling are applied in the editor state
- The Screenshot Editor composes background, tilt, and annotations on a canvas, with a WebGL2 perspective warp

**Rendering**
- Scene composition is handled by **PixiJS**

**Export**
- The same scene logic used in preview is rendered into exported MP4 or GIF output
- Screenshot source pixels stay at native resolution; effects and perspective use internal supersampling

**Projects**
- `.project` files store the source media path plus editor state so work can be reopened later
- `.waylo.json` sidecars store screenshot edits next to the original PNG

---

# Contribution

Contributions are welcome.

Areas where help is especially useful:

- Hyprland capture and cursor behavior
- Screenshot Editor tools and polish
- Export performance and stability
- UI and UX refinement
- Localisation work

Please keep pull requests focused, test recording/screenshot/edit/export flows, and avoid unrelated refactors.

See `CONTRIBUTING.md` for guidelines.

---

# Community

Bug reports and feature requests:

https://github.com/albuquerquesz/waylo/issues

Pull requests are welcome.

---

# License

Waylo is licensed under the **AGPL 3.0**.

---

# Credits

Waylo is derived from [Recordly](https://github.com/webadderallorg/Recordly), by webadderall. Recordly started as a fork of OpenScreen, by Siddharth Vaddem (2025). See [LICENSE.md](LICENSE.md) for licensing and original attribution.

Maintained by [@albuquerquesz](https://github.com/albuquerquesz).
