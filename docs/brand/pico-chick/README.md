# Pico chick character explorations

Six independent square concepts, with the originals and two color-refinement
rounds. The original PNG assets are preserved unchanged.

## Comparison sheet

`contact-sheet.png` is arranged in three columns and two rows:

| A1 | B1 | C1 |
|---|---|---|
| A2 | B2 | C2 |

`contact-sheet-adjusted.png` shows the color-refined counterparts in the same
layout. `contact-sheet-adjusted-v2.png` shows the darker second refinement.
Each candidate is 1254 × 1254 pixels; comparison sheets are 1278 × 984.

The original images remain unchanged. The first and second edits are in
`adjusted/` and `adjusted-v2/`, respectively.

## Candidates

| Label | Direction and product connection | Emergence corner | Original | Refinement 1 | Refinement 2 |
|---|---|---|---|---|---|
| A1 | Quick capture: nearly spherical body with a broad rounded wing | Lower-left | `A1.png` | `adjusted/A1.png` | `adjusted-v2/A1.png` |
| A2 | Quick capture: nearly spherical body with a broad rounded wing | Lower-right | `A2.png` | `adjusted/A2.png` | `adjusted-v2/A2.png` |
| B1 | Careful screenshot editing: upright oval body, large soft head, broad block-like wing | Lower-left | `B1.png` | `adjusted/B1.png` | `adjusted-v2/B1.png` |
| B2 | Careful screenshot editing: upright oval body, large soft head, broad block-like wing | Lower-right | `B2.png` | `adjusted/B2.png` | `adjusted-v2/B2.png` |
| C1 | Lightweight tool: low pear-shaped body with an oversized blunt curved wing | Lower-left | `C1.png` | `adjusted/C1.png` | `adjusted-v2/C1.png` |
| C2 | Lightweight tool: low pear-shaped body with an oversized blunt curved wing | Lower-right | `C2.png` | `adjusted/C2.png` | `adjusted-v2/C2.png` |

## First color refinement

The first pass darkens the pale yellow body to a deeper golden butter yellow
and shifts the orange wing toward a muted golden yellow closer to the body.
The blue background and facial accents were intended to remain unchanged. No
exact hex palette is specified for these generated edits.

All six used the same edit prompt, once per original:

```text
Use case: precise-object-edit
Asset type: square character image
Primary request: Adjust only the colors of the existing chick. Darken every pale cream/yellow body region to a richer, clearly deeper warm golden butter yellow (still yellow, not orange). Recolor the orange wing to a muted golden yellow in the same hue family as the body, only subtly deeper than the body, so it feels naturally integrated rather than like a contrasting orange patch.
Input image: the supplied image is the edit target.
Scene/backdrop: preserve the exact original solid blue background.
Subject: preserve this exact chick, its pose, silhouette, facial expression, and composition.
Style/medium: preserve the existing clean, simple, smooth graphic style and its subtle shading.
Composition/framing: preserve the exact square canvas, scale, placement, and cropping.
Color palette: deepen all pale-yellow body areas; shift only the wing from orange to a close golden yellow. Preserve the existing colors of the beak, eyes, and feet, as well as the blue background.
Constraints: Change colors only. Keep every shape, edge, feature, and position unchanged. Add or remove nothing; no text, watermark, new shading, texture, or background changes.
```

Generation tool: built-in `image_gen__imagegen`; the runtime did not expose the
underlying provider or model identifier. Constraints were supplied in the main
prompt: `Change colors only. Keep every shape, edge, feature, and position
unchanged. Add or remove nothing; no text, watermark, new shading, texture, or
background changes.`

## Second color refinement

This more pronounced pass darkens all yellow body regions to golden ochre and
brings the wing almost to the same hue and value. The prompt used approximate
targets `#D4A51F` for the body and `#CCA01D` for the wing; these guide the
generation and are not measured pixel-color guarantees. The blue background
and facial accents were to remain unchanged.

```text
Use case: precise-object-edit
Primary request: This is a stronger second color refinement of the supplied chick image. Darken every yellow or cream part of the chick substantially and visibly: the body, head, and any yellow areas should become a rich medium-dark golden ochre/mustard yellow, clearly darker than the current bright yellow and not pale, cream, lemon, or fluorescent. Aim for body color #D4A51F. Recolor the wing to almost the same golden ochre as the body, aiming for #CCA01D: same hue family and nearly the same visual value, just slightly deeper, with no orange contrast. The wing should look like a natural continuation of the chick's overall color.
Input image: the supplied image is the edit target; apply this stronger refinement to its colors.
Scene/backdrop: preserve the exact original solid blue background.
Subject: preserve the exact chick, silhouette, pose, expression, and all facial details.
Style/medium: preserve the existing clean, simple graphic treatment and subtle shading.
Composition/framing: preserve the exact square canvas, scale, placement, and cropping.
Color palette: use darker golden ochre for all yellow body regions and a nearly matching golden ochre for the wing. Preserve the existing colors of the beak, eyes, and feet, and keep the blue background unchanged.
Constraints: Change colors only. Preserve every shape, edge, feature, and position exactly. Add or remove nothing. No text, watermark, new details, texture, or background changes.
```

Generation tool: built-in `image_gen__imagegen`; the runtime did not expose the
underlying provider or model identifier. Constraints were supplied in the main
prompt.

## Prompt and palette

All six prompts requested one full-bleed 1:1 square image, an extremely simple
baby chick with a continuous rounded silhouette, 4–7 large shapes, no more than
two broad internal color regions, two simple eyes, and readability at 32 × 32.
The prompt asked for an almost imperceptible sense of depth and assigned each
image its listed lower corner.

| Region | Color | Prompt role |
|---|---|---|
| Background | `#397FC0` | Solid, gently muted blue |
| Main body | `#FFF0A8` | Pale butter yellow |
| Wing, beak, eyes | `#D99A4E` | Warm golden orange |

Variant prompt lines:

- A1: near-spherical chick with a broad rounded wing patch, lower-left.
- A2: near-spherical chick with a broad rounded wing patch, lower-right.
- B1: compact upright oval body, large soft head and broad rounded block-like
  wing patch, lower-left.
- B2: compact upright oval body, large soft head and broad rounded block-like
  wing patch, lower-right.
- C1: low chubby pear-shaped body with an oversized curved, blunt rounded wing
  patch, lower-left.
- C2: low chubby pear-shaped body with an oversized curved, blunt rounded wing
  patch, lower-right.

Constraint delivery: main-prompt constraints.

> Constraints: Use no text or watermark. Add no borders, frames, cards, or
> presentation masks. Include one character only, with no extra subjects or
> scenery. Use no fragile lines, sharp tips, unnecessary outlines, tiny details,
> or decorative marks. Add no photorealistic material, dramatic bevel, glossy
> hotspot, deep occlusion, extrusion, strong three-dimensional rendering, or
> external cast shadow. Keep the background solid and uniform, with no texture,
> vignette, or lighting variation.

Generation tool: `image_gen__imagegen`. The runtime did not expose the underlying
provider or model identifier.
