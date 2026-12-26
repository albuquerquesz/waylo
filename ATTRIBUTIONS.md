# Attributions

Waylo is released under the GNU AGPL v3 (see `LICENSE.md`).

## Code

- **Recordly** by webadderall, licensed under AGPL v3: https://github.com/webadderallorg/Recordly. Waylo is derived from Recordly and is not affiliated with or endorsed by it. The Recordly name and branding are not used.
- **OpenScreen** by Siddharth Vaddem (2025), licensed under MIT: the origin of Recordly. Its MIT notice is kept in `LICENSE.md`.

## Dependencies

Libraries installed through npm and Cargo keep their own licenses. See `package.json`, `package-lock.json` and `src-tauri/Cargo.lock`.

- **web-demuxer** (https://github.com/bilibili/web-demuxer) is bundled as a WebAssembly module. Its main code is MIT and its `lib/` directory contains FFmpeg-derived code under the LGPL.

## Bundled images and cursors

Original work of this project: the app icon, the cursor drawings in `src/assets/cursors/waylo/` and `src/assets/cursors/custom/minimal-cursor.svg`, and the `waylo-light.jpg` and `waylo-dark.jpg` wallpapers (generated gradients).

Some other bundled wallpapers do not have a documented source and license. They are being replaced with original work or with assets whose source and license are recorded here (see `BACKLOG.md`, item 23).
