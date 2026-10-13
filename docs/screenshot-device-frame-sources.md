# Screenshot device frame sources

Waylo’s screenshot editor wraps captures in official Apple Product Bezel PNGs (MacBook / iPhone).

## 1. Apple Product Bezels (current)

**What:** Official PNG frames from [Apple Design Resources](https://developer.apple.com/design/resources/) (Product Bezels section).

**In repo:** [`src/assets/device-frames/`](../src/assets/device-frames/) — MacBook Air M5 13″ Midnight, iPhone 17 Pro Deep Blue Portrait.

**Pros:** Hardware-identical chassis, notch, and keyboard. Screenshot composites into the transparent screen hole.

**Cons:** ~1 MB+ per PNG in the app bundle; [Apple Design Resources License](../src/assets/device-frames/LICENSE-APPLE-DESIGN-RESOURCES.txt) limits use to mock-ups of UIs for Apple-platform software (review before broad marketing of arbitrary desktop screenshots).

**Canvas integration:** `DeviceTemplate` holds frame size, screen cutout rect, and `chromeSrc`. [`loadDeviceChrome`](../src/components/screenshot-editor/screenshotDevices.ts) loads the PNG. [`paintDeviceContent`](../src/components/screenshot-editor/screenshotCanvas.ts) draws native screenshot pixels at integer coordinates, clips them to the full device screen, then draws the bezel on top. Both devices use fill placement with bounded crop positions. The screenshot starts at the top and centered horizontally; Navigate drags the crop, with undo/redo and autosave after release. Legacy letterboxed documents migrate on load.

**Reference behavior:** Inspection of [Shots](https://shots.so/) on 2026-10-03 confirmed a proportional cover fit, a device-screen mask, and initial top alignment. Waylo follows that framing while sizing the device around the source pixels instead of enlarging the screenshot to a fixed screen resolution. The screenshot's visible interior remains pixel-identical in flat PNG exports; the bezel masks the notch and curved screen edges. Perspective still requires resampling.

**Refresh:** See [`src/assets/device-frames/README.md`](../src/assets/device-frames/README.md) and [`scripts/measure-device-bezel.mjs`](../scripts/measure-device-bezel.mjs).

---

## 2. mockify (CDN-vendored Apple PNGs)

**Link:** [Mecury-Labs/mockify](https://github.com/Mecury-Labs/mockify)

**What:** React component + Apple bezel PNGs (default unpkg CDN).

**When to use:** Avoid committing large PNGs; acceptable runtime/network dependency.

**Canvas migration:** Vendor the same PNGs locally (or pin CDN URLs), copy cutout geometry into `DEVICE_TEMPLATES`, keep `chromeSrc` loading — no React component required.

---

## 3. MIT SVG / CSS libraries

| Project | Mac | iPhone | License |
|---------|-----|--------|---------|
| [shadcn iPhone 15 Pro](https://www.shadcn.io/components/iphone-15-pro) | — | SVG | MIT (component) |
| [react-mockframe](https://github.com/mbdev3/react-mockframe) | MacBook Pro | Several | MIT |
| [react-device-mockup](https://github.com/jung-youngmin/react-device-mockup) | — | CSS/div | MIT |

**When to use:** Apple license is a blocker. These are drawn frames, not product photos — bezels and the keyboard deck will not match a real Mac.

---

## Switching approach (checklist)

1. Add or replace files under `src/assets/device-frames/`.
2. Run `node scripts/measure-device-bezel.mjs <frame.png>` → update `geometry.json` and `DEVICE_TEMPLATES`.
3. Update `src/assets/device-frames/README.md` (source DMG, file name, date).
4. Run `npx vitest run src/components/screenshot-editor/screenshotDevices.test.ts` and smoke-test export in the editor.
