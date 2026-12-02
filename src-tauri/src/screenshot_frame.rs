//! Default capture frame: solid background, padding, rounded screenshot, soft shadow.
//! Numbers match the sidecar written at capture time and the editor's initial document.

use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
use std::io::Cursor;

pub const PADDING: u32 = 48;
pub const RADIUS: u32 = 18;
pub const SHADOW: u32 = 24;
pub const SHADOW_OFFSET_Y: i32 = 8;
pub const BACKGROUND: &str = "#202124";
const BACKGROUND_RGB: [u8; 3] = [0x20, 0x21, 0x24];
const SHADOW_ALPHA: f32 = 0.38;
const MAX_PIXELS: u64 = 64_000_000;

pub fn frame_default_png(png: &[u8]) -> Result<Vec<u8>, String> {
    let image = image::load_from_memory(png)
        .map_err(|error| error.to_string())?
        .into_rgba8();
    let framed = frame_rgba(&image)?;
    let mut output = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(framed)
        .write_to(&mut output, ImageFormat::Png)
        .map_err(|error| error.to_string())?;
    Ok(output.into_inner())
}

pub fn frame_rgba(source: &RgbaImage) -> Result<RgbaImage, String> {
    let width = source
        .width()
        .checked_add(PADDING.saturating_mul(2))
        .ok_or("framed screenshot is too large")?;
    let height = source
        .height()
        .checked_add(PADDING.saturating_mul(2))
        .ok_or("framed screenshot is too large")?;
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err("framed screenshot is too large".into());
    }

    let mut canvas = RgbaImage::from_pixel(
        width,
        height,
        Rgba([BACKGROUND_RGB[0], BACKGROUND_RGB[1], BACKGROUND_RGB[2], 255]),
    );
    paint_shadow(&mut canvas, source.width(), source.height());
    paint_source(&mut canvas, source);
    Ok(canvas)
}

fn paint_shadow(canvas: &mut RgbaImage, card_width: u32, card_height: u32) {
    let width = canvas.width() as usize;
    let height = canvas.height() as usize;
    let mut alpha = vec![0f32; width * height];
    let origin_y = PADDING as i32 + SHADOW_OFFSET_Y;
    for y in 0..height {
        for x in 0..width {
            alpha[y * width + x] = coverage(
                x as i32,
                y as i32,
                PADDING as i32,
                origin_y,
                card_width,
                card_height,
                RADIUS,
            );
        }
    }
    blur(&mut alpha, width, height, (SHADOW / 3).max(1) as usize);

    for (pixel, coverage) in canvas.pixels_mut().zip(alpha) {
        let strength = (coverage * SHADOW_ALPHA).clamp(0.0, 1.0);
        if strength <= 0.0 {
            continue;
        }
        for channel in 0..3 {
            let background = f32::from(pixel.0[channel]);
            pixel.0[channel] = (background * (1.0 - strength)).round() as u8;
        }
    }
}

fn paint_source(canvas: &mut RgbaImage, source: &RgbaImage) {
    for (index, pixel) in source.pixels().enumerate() {
        let x = (index % source.width() as usize) as i32 + PADDING as i32;
        let y = (index / source.width() as usize) as i32 + PADDING as i32;
        let cover = coverage(
            x,
            y,
            PADDING as i32,
            PADDING as i32,
            source.width(),
            source.height(),
            RADIUS,
        );
        if cover <= 0.0 {
            continue;
        }
        let dest = canvas.get_pixel_mut(x as u32, y as u32);
        for channel in 0..3 {
            let source_channel = f32::from(pixel.0[channel]);
            let dest_channel = f32::from(dest.0[channel]);
            dest.0[channel] =
                (source_channel * cover + dest_channel * (1.0 - cover)).round() as u8;
        }
        dest.0[3] = 255;
    }
}

/// Coverage of a pixel whose top-left is `(px, py)` inside a rounded rectangle.
fn coverage(px: i32, py: i32, x: i32, y: i32, width: u32, height: u32, radius: u32) -> f32 {
    let left = x as f32;
    let top = y as f32;
    let right = left + width as f32;
    let bottom = top + height as f32;
    let radius = radius as f32;
    let cx = px as f32 + 0.5;
    let cy = py as f32 + 0.5;
    if cx < left || cy < top || cx >= right || cy >= bottom {
        return 0.0;
    }
    let mut dx = 0.0;
    let mut dy = 0.0;
    if cx < left + radius {
        dx = left + radius - cx;
    } else if cx > right - radius {
        dx = cx - (right - radius);
    }
    if cy < top + radius {
        dy = top + radius - cy;
    } else if cy > bottom - radius {
        dy = cy - (bottom - radius);
    }
    if dx == 0.0 && dy == 0.0 {
        return 1.0;
    }
    let distance = dx.hypot(dy);
    if distance >= radius {
        return 0.0;
    }
    (radius - distance).clamp(0.0, 1.0)
}

fn blur(alpha: &mut [f32], width: usize, height: usize, radius: usize) {
    let mut scratch = vec![0f32; alpha.len()];
    blur_axis(alpha, &mut scratch, width, height, radius, true);
    blur_axis(&scratch, alpha, width, height, radius, false);
}

fn blur_axis(
    src: &[f32],
    dst: &mut [f32],
    width: usize,
    height: usize,
    radius: usize,
    horizontal: bool,
) {
    let outer = if horizontal { height } else { width };
    let inner = if horizontal { width } else { height };
    for outer_index in 0..outer {
        for inner_index in 0..inner {
            let start = inner_index.saturating_sub(radius);
            let end = (inner_index + radius).min(inner - 1);
            let mut sum = 0f32;
            let mut count = 0f32;
            for sample in start..=end {
                let (x, y) = if horizontal {
                    (sample, outer_index)
                } else {
                    (outer_index, sample)
                };
                sum += src[y * width + x];
                count += 1.0;
            }
            let (x, y) = if horizontal {
                (inner_index, outer_index)
            } else {
                (outer_index, inner_index)
            };
            dst[y * width + x] = sum / count;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(width: u32, height: u32, color: [u8; 4]) -> RgbaImage {
        RgbaImage::from_pixel(width, height, Rgba(color))
    }

    #[test]
    fn adds_padding_and_keeps_the_middle_pixel() {
        let framed = frame_rgba(&solid(80, 40, [220, 30, 40, 255])).unwrap();
        assert_eq!(framed.dimensions(), (80 + PADDING * 2, 40 + PADDING * 2));
        assert_eq!(framed.get_pixel(0, 0).0, [0x20, 0x21, 0x24, 255]);
        let middle_x = PADDING + 40;
        let middle_y = PADDING + 20;
        assert_eq!(framed.get_pixel(middle_x, middle_y).0, [220, 30, 40, 255]);
    }

    #[test]
    fn cuts_the_card_corner() {
        let framed = frame_rgba(&solid(80, 80, [255, 0, 0, 255])).unwrap();
        let corner = framed.get_pixel(PADDING, PADDING).0;
        assert!(corner[0] < 40, "corner pixel was {corner:?}");
    }

    #[test]
    fn round_trips_through_png() {
        let png_bytes = {
            let image = DynamicImage::ImageRgba8(solid(8, 8, [10, 20, 30, 255]));
            let mut output = Cursor::new(Vec::new());
            image.write_to(&mut output, ImageFormat::Png).unwrap();
            output.into_inner()
        };
        let framed = frame_default_png(&png_bytes).unwrap();
        let decoded = image::load_from_memory(&framed).unwrap().into_rgba8();
        assert_eq!(decoded.dimensions(), (8 + PADDING * 2, 8 + PADDING * 2));
    }
}
