Language: EN | [简中](README.zh-CN.md)

<p align="center">
  <img width="220" alt="Recordly Logo" src="https://github.com/user-attachments/assets/414b8838-6731-45d4-a815-6e3c0aa1fe52" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Linux%20%7C%20Hyprland-111827?style=for-the-badge" alt="Linux Hyprland" />
  <img src="https://img.shields.io/badge/open%20source-AGPL3.0-2563eb?style=for-the-badge" alt="AGPL 3.0 license" />
</p>

### Create polished demo videos in minutes
[Recordly](https://www.recordly.dev) is your **open-source screen recorder** and editor for **walkthroughs, demos, product videos**, and more. 
**Accepting PRs.**

<img width="1280" height="720" alt="MP4 to GIF export (4)" src="https://github.com/user-attachments/assets/e6d68606-5fc0-4f70-99cd-7521982dc13b" />


---
### Backed by the community
<a href="https://coderabbit.link/recordly"><img width="400" alt="CodeRabbit Typemark" src="https://github.com/user-attachments/assets/3926ecfd-8652-4f2d-8da8-ac7641017cf5" /></a>

---

## What is Recordly?

Recordly is a desktop app for recording and editing screen captures with motion-driven presentation tools built in. Instead of sending raw footage to a motion designer just to add zooms, cursor polish, or a styled background, Recordly handles that workflow in one place for free.

Recordly runs exclusively on **Linux with Hyprland and Wayland**.

The Tauri runtime uses the XDG ScreenCast portal, PipeWire, and GStreamer. It
supports monitor, window, and `slurp` region capture, separate
microphone/system-audio sidecars, pause/resume, and Hyprland cursor telemetry.
Other desktop environments, X11 sessions, macOS, and Windows are unsupported.

---

# Core Features

## Auto-zooms, cursor polish, and styled frames
Recordly can automatically emphasize activity with zoom suggestions, smooth cursor movement, add motion effects, and place the final composition inside a styled frame with wallpapers, colors, gradients, blur, padding, and shadows.

<p>
  <img src="./docs/media/feature1.gif" width="450" alt="Recordly cursor and zoom demo video">
</p>

## Dynamic webcam bubble overlays
Add webcam footage as an overlay bubble, position it with presets or custom coordinates, mirror it, control shadow and roundness, and optionally make it react to zoom so it stays visually balanced during motion.

<p>
  <img src="./docs/media/feature2.gif" width="450" alt="Recordly webcam overlay demo video">
</p>

## Timeline editing built for demos
Use drag-and-drop timeline tools for zooms, trims, speed regions, annotations, extra audio regions, and crop-aware edits. Save and reopen work as `.project` project files.

<p>
  <img width="450" alt="timeline editor" src="https://github.com/user-attachments/assets/3692bd8f-7b8d-4a93-b696-d17c828487ea" />
</p>

## Extensions & Marketplace

Recordly has a community-driven extension system. Anyone can build and publish extensions that add new capabilities to Recordly — cursor click sounds, device frames, browser mockups, wallpapers, render hooks, settings panels, and more.

Browse and install community extensions from the [Recordly Marketplace](https://marketplace.recordly.dev/extensions).

---

## All Features

### Recording

- Record an entire display or a single app window
- Jump directly from recording into the editor
- Capture microphone audio and system audio
- Use native capture backends where supported
- Resume editing from saved `.project` project files
- Open existing recordings or existing project files from the app

### Timeline and Editing

- Drag-and-drop timeline editing
- Trim unwanted sections
- Add manual zoom regions
- Use automatic zoom suggestions based on cursor activity
- Add speed-up and slow-down regions
- Add text, image, and figure annotations
- Add extra audio regions on the timeline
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
- Size control
- Preset positions and custom X/Y placement
- Margin control
- Roundness control
- Shadow control
- Optional zoom-reactive webcam scaling

### Frame Styling and Backgrounds

- Built-in wallpapers
- Runtime wallpaper discovery from the wallpapers directory
- Custom uploaded backgrounds
- Solid color backgrounds
- Gradient backgrounds
- Frame padding
- Rounded corners
- Background blur
- Drop shadows
- Aspect ratio presets for the final frame

### Export

- MP4 export
- GIF export
- Export quality selection
- GIF frame-rate selection
- GIF loop toggle
- GIF size presets
- Aspect ratio and output dimension controls
- Reveal exported files in the system file manager

### Workflow and Usability

- Customizable keyboard shortcuts
- In-app shortcut reference
- Feedback and issue links from the editor
- Project persistence for editor preferences
- Faster preview recovery after export
---

# Screenshots

<p align="center">
  <img src="https://i.postimg.cc/8CrQtGJf/Screenshot-2026-04-30-at-5-11-52-pm.png" width="700" alt="Recordly recording interface screenshot">
</p>

<p align="center">
  <img src="https://i.postimg.cc/pLSMfrTM/Screenshot-2026-04-30-at-5-11-45-pm.png" width="700" alt="Recordly editor screenshot">
</p>

<p align="center">
  <img src="https://i.postimg.cc/Zn9VY6bg/Screenshot-2026-03-18-at-6-32-59-pm.png" width="700" alt="Recordly timeline screenshot">
</p>

---

# Installation

## Download a build

Prebuilt releases are available at:

https://github.com/webadderallorg/Recordly/releases

---

## Arch Linux / Manjaro (yay)

Install from the AUR ([recordly-bin](https://aur.archlinux.org/packages/recordly-bin)):

```bash
yay -S recordly-bin
```

PKGBUILD, desktop entry, release sync, and optional **local-from-source** packaging live in **[recordly-aur](https://github.com/firtoz/recordly-aur)** so this repository stays free of Arch release chores. For maintainer contact and how the package is updated, see that repo or the AUR package page.

### Arch Linux + Hyprland runtime dependencies

The Wayland capture path intentionally uses system multimedia components. Install the portal, PipeWire session manager, GStreamer plugins, and region picker before launching the Tauri build:

```bash
sudo pacman -S xdg-desktop-portal xdg-desktop-portal-hyprland \
  pipewire wireplumber gst-plugin-pipewire gst-plugins-base \
  gst-plugins-good gst-plugins-ugly gst-libav grim slurp wl-clipboard
```

Ensure PipeWire/WirePlumber are running in the user session. The encoder selection prefers an available VA-API/NVENC H.264 plugin and falls back to `x264enc`.

---

## Build from source

### Prerequisites

**Linux (Ubuntu/Debian):**

```bash
sudo apt install build-essential cmake libx11-dev libxtst-dev libxrandr-dev libxt-dev
```

For the Hyprland Tauri runtime:

```bash
npm install
npm run desktop:dev
# production packages: npm run desktop:build
```

### Steps

```bash
git clone https://github.com/webadderallorg/Recordly.git pico
cd pico
npm install
npm run desktop:dev
```

For packaged builds:

```bash
npm run build
```

---

# System Requirements

| Platform | Minimum version | Notes |
|---|---|---|
| **Linux** | Hyprland + Wayland | Tauri + XDG ScreenCast + PipeWire/GStreamer. |

---

# Usage

## Record

1. Launch Pico; it starts in the background with a tray icon.
2. Right-click the icon and choose **Abrir gravador**.
3. Select a screen or window and configure audio options.
4. Start recording.
5. Stop recording to open the editor.

Right-click Pico's tray icon to open the recorder, start or stop recording,
capture the full screen or a selected area, or quit Pico. `Ctrl+Shift+R` toggles
recording globally; the HUD appears while a recording is active. Hiding the HUD
does not stop recording or quit Pico.

## Screenshot

The packaged binary also has an independent screenshot workflow. It does not
start, stop, or otherwise affect an active recording:

```bash
pico screenshot          # full screen
pico screenshot --area   # select an area
```

Each capture is stored under `~/Pictures/Pico/Screenshots`, copied
to the Wayland clipboard when `wl-copy` is available, and opened in the
Screenshot Editor. The original PNG remains untouched; annotations and frame
settings are saved in a neighboring `.pico.json` file.

On Hyprland 0.56 or newer, Pico registers three global shortcuts when the
packaged app starts: `Ctrl+Print` captures the full screen,
`Ctrl+Shift+Print` selects an area, and `Ctrl+Shift+R` toggles recording. Pico
adds its background app to the user's XDG Autostart on first launch, so the tray
and shortcuts return at login. No Hyprland bind is required. If the compositor
rejects a shortcut because it is already in use, Pico reports that and the CLI
commands above remain available.

Older Hyprland versions can still use manual binds:

```ini
bind = $mainMod, S, exec, pico screenshot
bind = $mainMod SHIFT, S, exec, pico screenshot --area
```

## Edit

Inside the editor you can:

- add trims, zooms, speed regions, and annotations
- tune cursor behavior and preview volume
- style the frame with wallpapers, colors, gradients, blur, padding, and corners
- add or adjust webcam overlay footage
- add extra audio regions
- crop the frame and choose an aspect ratio

Save your work anytime as a `.project` project.

## Export

Export options include:

- **MP4** for standard video output
- **GIF** for lightweight sharing and loops

You can adjust format-specific settings such as quality, GIF frame rate, GIF looping, and output size before export.

---

# Limitations

### Cursor capture

Recordly renders a polished cursor overlay on top of the recording. In the
Hyprland runtime, cursor telemetry is sampled through `hyprctl` and persisted
beside the recording.

### System audio

**Linux**
- Usually requires PipeWire

---

# How It Works

Recordly combines a Hyprland capture layer with a renderer-driven editor and export pipeline.

**Capture**
- Tauri coordinates the Hyprland desktop application
- XDG ScreenCast negotiates the capture stream
- PipeWire/GStreamer encode video and optional audio sidecars

**Editing**
- Timeline regions define zooms, trims, speed changes, audio overlays, and annotations
- Cursor and webcam styling are applied in the editor state

**Rendering**
- Scene composition is handled by **PixiJS**

**Export**
- The same scene logic used in preview is rendered into exported MP4 or GIF output

**Projects**
- `.project` files store the source media path plus editor state so work can be reopened later

---

# Contribution

Contributions are welcome.

Areas where help is especially useful:

- Linux capture and cursor behavior
- Export performance and stability
- UI and UX refinement
- Localisation work
- Additional editor tools and workflow polish

Please keep pull requests focused, test recording/edit/export flows, and avoid unrelated refactors.

See `CONTRIBUTING.md` for guidelines.

---

# Community

Bug reports and feature requests:

https://github.com/webadderallorg/Recordly/issues

Pull requests are welcome.

---

# Hall of Supporters

[![Ko-Fi](https://img.shields.io/badge/Ko--fi-F16061?style=for-the-badge&logo=ko-fi&logoColor=white)](https://ko-fi.com/webadderall)

- Tom Egan @tomegan on X
- Robin Ebers @robinebers on X
- Tadees
- buildwithfur
- piccinato
- Tobias
- Anonymous Supporter
- Tandava Appadoo
- Digitalfastmind
- Roberto Marcelino
- Tony
- Rajan RK
- Francesco
- Erwan
- Anonymous supporter

---

# License

Recordly is licensed under the **AGPL 3.0**.

---

# Credits

## Acknowledgements

Recordly originally started as a fork of [OpenScreen](https://github.com/siddharthvaddem/openscreen). Over 80% of code has diverged since.
Many features of OpenScreen such as its zoom animations are directly ported from early versions of Recordly.

Created by  
[@webadderall](https://x.com/webadderall)

---
