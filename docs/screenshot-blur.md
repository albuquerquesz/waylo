# Screenshot blur regions

## What it does

The Blur tool hides part of a screenshot. Drag on the image to draw a region, or press **Add blur region** in the blur options bar to place one in the center. Each region has its own level, style and shape.

- **Mosaic** fills every cell with the average color of the pixels under it.
- **Soft blur** smoothly blends those same cell averages, so it looks like a blur but is built from the same data.
- **Rectangle** or **Circle** sets the shape of the region.

The level is the cell size in source pixels, from 6 to 48. Higher means larger cells and less detail. The grid is tied to the image, not to the region, so moving or resizing a region does not shift the pattern. Cells cut by the region edge average only the pixels inside the region.

## Why the level has a floor

Below 6 pixels per cell, small text can stay readable, so the slider stops at 6. Levels under 10 still show a hint, because thin or small text can survive there. For passwords, tokens and personal data, use a higher level and check the result at 100%.

## Mosaic and soft blur discard information

Both styles keep only one average color per cell. The detail inside a cell is thrown away in the exported image, so the original text cannot be recovered from the blurred pixels. This is why Waylo does not use a filter that could be undone or that renders differently in preview and export: preview and export draw the same pixels.

## Working with regions

- Select the Blur or Select tool and click a region to select it. Drag it to move it, or drag one of the eight handles to resize it. Hold Shift on a circle to keep its proportions.
- Pressing outside a region with the Blur tool draws a new one.
- With a region selected, the level, style and shape controls change only that region. With nothing selected they set the defaults for new regions.
- Keyboard: arrow keys move the selected region by 1 pixel (Shift for 10), Delete or Backspace removes it, Escape clears the selection.
- Every move, resize and level change is one undo step. Regions always stay inside the image.

## Sharing edited exports

Waylo never changes the original capture. `Screenshot-*.png` stays unblurred next to `Screenshot-*.waylo.json`, which stores the regions and settings as editable data. The blur only exists in the exported `Screenshot-*-edited.png`.

If you share the original PNG, the sidecar, or a folder with both, the person receiving it can see the unblurred pixels. Share the `-edited.png` file, or use Copy, which puts the edited image on the clipboard.

## Older blur annotations

Screenshots edited before blur regions existed keep their old blur exactly as it was. Those annotations are not selectable and cannot be changed. They also do not carry the guarantees above. To hide sensitive content, draw a new blur region over the area.
