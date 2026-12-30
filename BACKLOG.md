# Waylo backlog
Owner: Waylo agent. Order is priority, highest first. Status: todo, doing, done, blocked.
Push, PR, merge, build, tests and AppImage go through the Zeca Coding agent.
| # | Item | Why | Status |
|---|---|---|---|
| 1 | Drop foreign-platform scripts, macOS/Windows native binaries, Homebrew docs, legacy upstream storage key | Dead weight for a Linux/Hyprland-only app; keeps upstream traces | done (branch chore/remove-foreign-platform-leftovers) |
| 2 | Remove `electron/` (18 MB), `vite.config.ts`, electron dependencies and electron-env types | Tauri is the only runtime. `src/vite-env.d.ts` still references `electron/electron-env`, so move those types into `src/` first | done (PR #2) |
| 3 | Regenerate `package-lock.json` after the dependency cleanup | Required by item 2; needs a machine with enough memory (Zeca) | done (PR #2) |
| 4 | Make `release.yml` attach the AppImage and deb to a GitHub Release with checksums | No release exists, so there is nothing to install | done (PR #3, #5, #6) |
| 5 | AUR package `waylo-bin` (PKGBUILD) | Arch is the target audience; AppImage alone is awkward | done in repo (PR #10, #15); publishing to the AUR needs the owner account |
| 6 | Rename `tauriElectronCompat` and `window.electronAPI` bridge to a Waylo name | 66 files still use the Electron-shaped API | part 1 done (PR #20): `window.wayloAPI` and `tauriWayloBridge.ts` renamed (61 files, tsc and 907 tests green); still to do: replace the bridge with the domain interfaces from the Wayland runtime spec |
| 7 | Replace the 40 inherited wallpapers with a curated Waylo pack | Owner priority: better backgrounds | todo |
| 8 | Add an About screen crediting Recordly and OpenScreen | LICENSE.md requires attribution in the UI | done (PR #9) |
| 9 | Remaining `openscreen-*` names in `electron/ipc/paths/binaries.ts` | Goes away with item 2 | done with item 2 |
| 10 | Feature ideas: instant replay buffer, region picker speed, local captions (whisper), README-sized GIF preset, screenshot OCR | Fill the gaps in the capture and edit flow | todo |
| 11 | Shrink the bundle: the AppImage artifact is 1.3 GB because Chrome for Testing is bundled for web capture. Download it on first use instead | Smaller download is the first impression of the release | done (PR #8: AppImage 117 MB, deb 45 MB; needs system Chromium for web capture) |
| 12 | Remove dead announcements code (getAnnouncements returns null, announcements.json, components, docs) | Unused feature inherited from upstream | done (branch chore/remove-announcements) |
| 15 | README quick install snippet with checksum check and AppImage troubleshooting | First-run friction | done (branch docs/readme-install) |
| 13 | Strict CSP and narrower asset scope in tauri.conf.json | `csp: null` and `$HOME/**` scope; needs testing in the running app | todo |
| 14 | Translate the feedback dialog title and description in the 9 locales still using the old contact copy | Misleading text | done (branch fix/i18n-feedback-copy) |
| 16 | Remove stray upstream file `still on this.md` and the duplicate `.md` issue templates (the `.yml` forms stay) | Two templates per type confuse reporters | done (branch chore/remove-stray-files) |
| 17 | Apple Product Bezel PNGs (MacBook, iPhone) were embedded in the repo and app; the Apple Design Resources license forbids embedding and non-Apple UI use | Legal risk after launch. Luna chose option A on 20/12 (not legal advice). Removed in branch fix/remove-apple-device-frames; v0.1.1 ships without them | done (PR #23, v0.1.1 published; v0.1.0 notes edited 20/12; unpublishing v0.1.0 is the Victor decision) |
| 18 | v0.2: generic device frames drawn in canvas, not copying any Apple product shape | Gives the mockup feature back without third party art | todo |
| 19 | Remove the now unreachable web recapture path (prepare_recapture, openWebRecapture, mobile profile) or expose a profile selector | Dead code after the device selector was removed | todo |
| 20 | Audit the repo for other third party assets (fonts, icons, images, sounds) with incompatible licenses; remove `build/` macOS entitlements | Same risk class as item 17 | done (26/12: removed unused upstream demo media in docs/media, macOS entitlements and leftover images; no bundled fonts or sounds; npm licenses checked in package-lock.json, Cargo crates not audited) |
| 21 | v0.1.2 (target 27/12/2026), first by risk: remove system cursor sets (`src/assets/cursors/macos`, `tahoe`, `windows11`) and their styles; keep `custom/minimal-cursor.svg` or draw own cursors | Apple and Microsoft cursor designs without a license | done |
| 22 | v0.1.2: remove the 11 wallpapers named after macOS releases and the 2 iPad ones; replace the default (`tahoe-light.jpg`) with an own gradient (`linear-gradient` strings are already supported as wallpaper values; touches wallpapers.ts, VideoPlayback.tsx, modernVideoExporter.ts, projectPersistence.ts and tests) | Apple system wallpapers; default swap needs CI because it cannot be built on the agent host | done |
| 25 | v0.1.2: ship `LICENSE.md` (with the OpenScreen MIT notice), `ATTRIBUTIONS.md` and npm and Cargo license notices inside the AppImage and deb | The packages carried none of them | done (branch agentes/waylo/third-party-notices) |
| 26 | Notices for the system libraries linuxdeploy copies into the AppImage (WebKitGTK, GTK, GStreamer and others) | Item 25 covers only npm and Cargo | todo |
| 23 | v0.1.2: wallpapers with unknown origin (about 25 files, 36 MB): keep only those with a proven source and free license, record them in `ATTRIBUTIONS.md`, replace the rest with generated gradients or textures | Unknown license | todo |
| 24 | Default wallpaper as own gradient in v0.1.1 | Not done: no image tools on the agent host and a default swap touches the exporter; moved to item 22 so the legal fix is not delayed | moved to 22 |
| 25 | Count touchpad taps as clicks for automatic zoom when Hyprland `tap-to-click` is on (approach from Recordly PR 1474). Known limit: does not mimic libinput palm or disable-while-typing filtering, and reads the setting once per recording | Tap users got no click zoom at all | done locally (branch fix/touchpad-tap-click; needs CI and a real touchpad test) |
| 28 | Native webcam recording with FFmpeg/V4L2, plus software video decoding in the webviews and opt-in hardware encoding | WebKitGTK cannot record the webcam reliably | done (branch feat/native-webcam) |
| 29 | Native webcam keeps recording while the screen recording is paused, so it drifts out of sync after a pause | Wrong lip sync in paused recordings | done (branch agentes/waylo/webcam-pause; needs a check with a real camera) |
| 30 | Native webcam ignores the camera picked in the UI and requires MJPEG input | Wrong camera or no webcam on some setups | done (branch agentes/waylo/webcam-device; needs a real camera test) |
| 31 | Imported audio sped up in the preview but played at 1x in the export, and moved or got cut inside sped up clips in the export (related to Recordly PR 1510) | What you hear while editing did not match the file | done (branch agentes/waylo/imported-audio-speed; needs a check in the running app) |
