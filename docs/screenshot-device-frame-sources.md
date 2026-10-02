# Screenshot device frame sources

Pico’s screenshot editor can wrap captures in device chrome (MacBook / iPhone).

## 1. MacBook — react-mockframe (current)

**What:** Procedural canvas chrome inspired by [react-mockframe](https://github.com/mbdev3/react-mockframe) MacBook Pro (`macbook-pro` CSS).

**In repo:** [`deviceChromeMacbook.ts`](../src/components/screenshot-editor/deviceChromeMacbook.ts), [`LICENSE-MOCKFRAME.txt`](../src/assets/device-frames/LICENSE-MOCKFRAME.txt).

**Pros:** No heavy PNG; no opaque overlay compositing; MIT license; screenshot fills screen with `cover`.

**Cons:** Less “Apple official” than Product Bezels.

**Canvas integration:** `chromeKind: "procedural"` on `DEVICE_TEMPLATES.macbook`; [`paintMacbookChrome`](../src/components/screenshot-editor/deviceChromeMacbook.ts) after clipped screenshot in [`paintDeviceContent`](../src/components/screenshot-editor/screenshotCanvas.ts).

---

## 2. iPhone — Apple Product Bezels (current)

**What:** Official PNG from [Apple Design Resources](https://developer.apple.com/design/resources/).

**In repo:** [`iphone-17-pro.png`](../src/assets/device-frames/iphone-17-pro.png).

**Pros:** Best fidelity; Dynamic Island art.

**Cons:** ~1 MB+ in bundle; [Apple Design Resources License](../src/assets/device-frames/LICENSE-APPLE-DESIGN-RESOURCES.txt).

**Canvas integration:** `chromeKind: "png"`; [`loadDeviceChrome`](../src/components/screenshot-editor/screenshotDevices.ts) + `drawImage` overlay.

**Refresh:** [`src/assets/device-frames/README.md`](../src/assets/device-frames/README.md), [`scripts/measure-device-bezel.mjs`](../scripts/measure-device-bezel.mjs).

---

## 3. mockify (CDN-vendored Apple PNGs)

**Link:** [Mecury-Labs/mockify](https://github.com/Mecury-Labs/mockify)

**When to use:** Avoid committing PNGs; acceptable CDN dependency.

---

## 4. Other MIT libraries

| Project | Mac | iPhone | License |
|---------|-----|--------|---------|
| [react-mockframe](https://github.com/mbdev3/react-mockframe) | MacBook Pro | Several | MIT |
| [shadcn iPhone 15 Pro](https://www.shadcn.io/components/iphone-15-pro) | — | SVG | MIT |
| [react-device-mockup](https://github.com/jung-youngmin/react-device-mockup) | — | CSS/div | MIT |

**Canvas migration:** Procedural port (Mac) or rasterize SVG/PNG once; update `geometry.json` and `DEVICE_TEMPLATES`.

---

## Switching approach (checklist)

1. Add or replace implementation under `src/components/screenshot-editor/` and/or `src/assets/device-frames/`.
2. For PNG bezels: `node scripts/measure-device-bezel.mjs <frame.png>` → update `geometry.json` and `DEVICE_TEMPLATES`.
3. Update `src/assets/device-frames/README.md` and license files.
4. Run `npx vitest run src/components/screenshot-editor/screenshotDevices.test.ts` and smoke-test export in the editor.
