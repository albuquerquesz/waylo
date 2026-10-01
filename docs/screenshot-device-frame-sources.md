# Screenshot device frame sources

Pico’s screenshot editor can wrap captures in device chrome (MacBook / iPhone). This document lists approaches tried or available, in priority order.

## 1. Apple Product Bezels (current)

**What:** Official PNG frames from [Apple Design Resources](https://developer.apple.com/design/resources/) (Product Bezels section).

**In repo:** [`src/assets/device-frames/`](../src/assets/device-frames/) — MacBook Air M5 13″ Midnight, iPhone 17 Pro Deep Blue Portrait.

**Pros:** Best visual fidelity; correct proportions and Dynamic Island / notch art.

**Cons:** ~1 MB+ per PNG in the app bundle; [Apple Design Resources License](../src/assets/device-frames/LICENSE-APPLE-DESIGN-RESOURCES.txt) limits use to mock-ups of UIs for Apple-platform software (review before broad marketing of arbitrary desktop screenshots).

**Canvas integration:** `DeviceTemplate` holds frame size, screen cutout rect, and `chromeSrc` (Vite URL). [`loadDeviceChrome`](../src/components/screenshot-editor/screenshotDevices.ts) loads PNG into `HTMLImageElement`; [`paintDeviceContent`](../src/components/screenshot-editor/screenshotCanvas.ts) clips screenshot to the screen, then draws the bezel on top.

**Refresh:** See [`src/assets/device-frames/README.md`](../src/assets/device-frames/README.md) and [`scripts/measure-device-bezel.mjs`](../scripts/measure-device-bezel.mjs).

---

## 2. mockify (CDN-vendored Apple PNGs)

**Link:** [Mecury-Labs/mockify](https://github.com/Mecury-Labs/mockify)

**What:** React component + Apple bezel PNGs (default unpkg CDN).

**When to use:** Avoid committing large PNGs; acceptable runtime/network dependency.

**Canvas migration:** Vendor the same PNGs locally (or pin CDN URLs), copy cutout geometry into `DEVICE_TEMPLATES`, keep `chromeSrc` loading — no React component required.

---

## 3. MIT SVG / CSS libraries (extract art)

| Project | Mac | iPhone | License |
|---------|-----|--------|---------|
| [shadcn iPhone 15 Pro](https://www.shadcn.io/components/iphone-15-pro) | — | SVG | MIT (component) |
| [react-mockframe](https://github.com/mbdev3/react-mockframe) | MacBook Pro | Several | MIT |
| [react-device-mockup](https://github.com/jung-youngmin/react-device-mockup) | — | CSS/div | MIT |

**When to use:** Apple license is a blocker; offline bundle must stay tiny; “good enough” marketing frames.

**Canvas migration:** Export SVG to a single file with transparent screen hole, or rasterize once to PNG; measure cutout with `measure-device-bezel.mjs`; replace `chromeSrc` and geometry. Older [devices.css](https://github.com/picturepan2/devices.css) (MIT) is a low-fi fallback.

---

## 4. Inline SVG (previous MVP)

Hand-drawn bezels embedded in `screenshotDevices.ts`.

**When to use:** Last resort — no external assets, zero license friction, lowest quality.

**Migration:** Restore SVG strings and data-URL loading in `loadDeviceChrome`; remove PNG imports.

---

## Switching approach (checklist)

1. Add or replace files under `src/assets/device-frames/`.
2. Run `node scripts/measure-device-bezel.mjs <frame.png>` → update `geometry.json` and `DEVICE_TEMPLATES`.
3. Update `src/assets/device-frames/README.md` (source DMG, file name, date).
4. Run `npx vitest run src/components/screenshot-editor/screenshotDevices.test.ts` and smoke-test export in the editor.
