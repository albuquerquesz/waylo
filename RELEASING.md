# Releasing Waylo

Waylo ships for Linux with Hyprland and Wayland only. The bundle is built with Tauri (AppImage and deb).

## What the workflow does

`.github/workflows/release.yml` runs on a tag like `v0.1.0` or by manual dispatch. It:

- installs the Tauri, PipeWire and GStreamer build dependencies on ubuntu-24.04
- runs `npm ci`, the frontend build and `cargo test`
- builds the bundle with `npm run desktop:build`
- uploads `src-tauri/target/release/bundle/` as the `screen-recorder-linux` artifact

The workflow does not publish a GitHub Release yet. Attaching the AppImage to the release is tracked in `BACKLOG.md`.

## Cutting a release

1. Bump `version` in `package.json` and in `src-tauri/tauri.conf.json` (and `src-tauri/Cargo.toml`) to the same value.
2. Commit, then tag: `git tag v1.4.1 && git push origin v1.4.1`.
3. Download the artifact from the workflow run and test the AppImage on Arch with Hyprland.
4. Publish the GitHub Release and attach the AppImage.

## Local build

```bash
NO_STRIP=1 APPIMAGE_EXTRACT_AND_RUN=1 npm run desktop:build
```

The bundle is written to `src-tauri/target/release/bundle/appimage/`.
