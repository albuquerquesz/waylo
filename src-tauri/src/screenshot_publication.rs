use image::{imageops::FilterType, ImageFormat, ImageReader};
use std::io::Cursor;

/// Resize the complete composition once, never a reduced editor preview.
pub fn prepare_png(bytes: Vec<u8>, width: Option<u32>) -> Result<Vec<u8>, String> {
    let Some(width) = width else { return Ok(bytes) };
    if width != 1920 {
        return Err("Unsupported screenshot export width".into());
    }
    let mut reader = ImageReader::with_format(Cursor::new(&bytes), ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(256_000_000);
    reader.limits(limits);
    let image = reader.decode().map_err(|e| e.to_string())?;
    if image.width() <= width {
        return Ok(bytes);
    }
    let height = ((u64::from(image.height()) * u64::from(width) + u64::from(image.width()) / 2)
        / u64::from(image.width()))
    .max(1) as u32;
    let resized = image.resize_exact(width, height, FilterType::Lanczos3);
    let mut output = Cursor::new(Vec::new());
    resized
        .write_to(&mut output, ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(output.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, Rgba, RgbaImage};

    fn png(width: u32, height: u32) -> Vec<u8> {
        let image = DynamicImage::ImageRgba8(RgbaImage::from_pixel(
            width,
            height,
            Rgba([40, 60, 80, 255]),
        ));
        let mut out = Cursor::new(Vec::new());
        image.write_to(&mut out, ImageFormat::Png).unwrap();
        out.into_inner()
    }

    #[test]
    fn publication_preserves_aspect_ratio_and_color() {
        let result = prepare_png(png(2560, 1664), Some(1920)).unwrap();
        let image = image::load_from_memory(&result).unwrap().into_rgba8();
        assert_eq!(image.dimensions(), (1920, 1248));
        assert!(image.pixels().all(|p| p.0 == [40, 60, 80, 255]));
    }

    #[test]
    fn original_and_small_images_are_byte_identical() {
        let bytes = png(400, 300);
        assert_eq!(prepare_png(bytes.clone(), None).unwrap(), bytes);
        assert_eq!(prepare_png(bytes.clone(), Some(1920)).unwrap(), bytes);
    }

    #[test]
    fn rejects_invalid_png_and_unsupported_width() {
        assert!(prepare_png(vec![0; 16], Some(1920)).is_err());
        assert!(prepare_png(png(10, 10), Some(0)).is_err());
    }
}
