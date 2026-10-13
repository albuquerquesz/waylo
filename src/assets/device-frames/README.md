# Screenshot device frames (Apple Product Bezels)

Official **Product Bezel** PNGs from [Apple Design Resources](https://developer.apple.com/design/resources/).

| File | Source |
|------|--------|
| `macbook-air-m5.png` | `Bezel-MacBook-Air-M5.dmg` → MacBook Air M5 13-inch Midnight |
| `iphone-17-pro.png` | `Bezel-iPhone-17.dmg` → iPhone 17 Pro Deep Blue Portrait |

Fetched: 2026-10-01. Cutout geometry: [`geometry.json`](geometry.json) (measured with [`scripts/measure-device-bezel.mjs`](../../../scripts/measure-device-bezel.mjs)).

MacBook and iPhone screenshots fill the full screen at native 1:1 pixels. The device scales to the smaller capture-to-screen dimension ratio; the excess image is cropped without resizing its pixels. A one-pixel gutter permits integer placement without gaps. Captures initially align to the top and center horizontally; Navigate drags the visible crop within the source bounds. The PNG supplies the actual corners, notch, and chassis; no synthetic rounded clip is applied to the MacBook screen. Legacy `fit` documents migrate to `fill` on load. The original PNG remains unchanged.

## License

See [`LICENSE-APPLE-DESIGN-RESOURCES.txt`](LICENSE-APPLE-DESIGN-RESOURCES.txt) (excerpt from the DMG). Full terms: open any bezel DMG and read `Apple Design Resources License.rtf`.

**Product note:** Apple’s license targets mock-ups of UIs for software on Apple platforms. Waylo also frames arbitrary desktop screenshots (including non-Apple OS content). Review compliance before wide public distribution.

## Refreshing assets

```sh
curl -L -o /tmp/Bezel-iPhone-17.dmg https://devimages-cdn.apple.com/design/resources/download/Bezel-iPhone-17.dmg
curl -L -o /tmp/Bezel-MacBook-Air-M5.dmg https://devimages-cdn.apple.com/design/resources/download/Bezel-MacBook-Air-M5.dmg
7z x /tmp/Bezel-iPhone-17.dmg -o/tmp/bezel-iphone -y
7z x /tmp/Bezel-MacBook-Air-M5.dmg -o/tmp/bezel-mba -y
node scripts/measure-device-bezel.mjs path/to/chosen.png
```

Update PNGs, `geometry.json`, and `DEVICE_TEMPLATES` in `screenshotDevices.ts`. The MacBook `contentRect` documents a fully transparent interior below the notch for asset validation; fill placement uses the full `screen` rectangle.
