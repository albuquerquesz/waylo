# Screenshot device frames

| Device | Implementation | Source |
|--------|----------------|--------|
| MacBook | Procedural canvas | [react-mockframe](https://github.com/mbdev3/react-mockframe) MacBook Pro — see [`LICENSE-MOCKFRAME.txt`](LICENSE-MOCKFRAME.txt) |
| iPhone | PNG bezel | [Apple Design Resources](https://developer.apple.com/design/resources/) → `iphone-17-pro.png` |

Geometry: [`geometry.json`](geometry.json). Mac constants live in [`deviceChromeMacbook.ts`](../../components/screenshot-editor/deviceChromeMacbook.ts) and `DEVICE_TEMPLATES` in `screenshotDevices.ts`.

## iPhone (Apple Product Bezels)

Fetched: 2026-10-01. Measure cutout with [`scripts/measure-device-bezel.mjs`](../../../scripts/measure-device-bezel.mjs).

See [`LICENSE-APPLE-DESIGN-RESOURCES.txt`](LICENSE-APPLE-DESIGN-RESOURCES.txt). Apple’s license targets mock-ups of UIs for Apple-platform software; review compliance before wide public distribution.

### Refresh iPhone PNG

```sh
curl -L -o /tmp/Bezel-iPhone-17.dmg https://devimages-cdn.apple.com/design/resources/download/Bezel-iPhone-17.dmg
7z x /tmp/Bezel-iPhone-17.dmg -o/tmp/bezel-iphone -y
node scripts/measure-device-bezel.mjs path/to/chosen.png
```

Update PNG, `geometry.json`, and `DEVICE_TEMPLATES` in `screenshotDevices.ts`.
