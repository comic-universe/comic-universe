//! Small copies of covers for the library's list and catalog. Covers from plugins can be 10 MB
//! and more: decoding dozens of them each time the catalog opens is slow on any device.
use image::{codecs::jpeg::JpegEncoder, imageops::FilterType, DynamicImage, ImageReader, RgbImage};
use std::{
    fs,
    path::{Path, PathBuf},
};

/// Wide enough for the catalog's columns on a high-density screen.
const WIDTH: u32 = 400;
const QUALITY: u8 = 85;
/// Kept in the comic's folder, so it goes when the comic goes.
const FILE_NAME: &str = ".cover-small.jpg";
/// Behind covers with transparent parts: the app's dark background.
const BACKDROP: [u8; 3] = [15, 12, 22];

/// The small copy of `cover`, made on first use and again when the cover is newer. The cover
/// itself when it is small already, or in a format that can't be read here.
pub fn small_cover(cover: &Path) -> PathBuf {
    let Some(small) = cover.parent().map(|folder| folder.join(FILE_NAME)) else {
        return cover.to_path_buf();
    };
    if is_current(&small, cover) {
        return small;
    }
    match make(cover, &small) {
        Ok(true) => small,
        Ok(false) => cover.to_path_buf(),
        Err(error) => {
            eprintln!("[covers] no small copy of {}: {error}", cover.display());
            cover.to_path_buf()
        }
    }
}

fn is_current(small: &Path, cover: &Path) -> bool {
    let modified = |path: &Path| fs::metadata(path).and_then(|meta| meta.modified()).ok();
    matches!((modified(small), modified(cover)), (Some(small), Some(cover)) if small >= cover)
}

/// Writes the small copy; false when the cover needs none. The decoder's own limits keep a
/// picture made to be huge from filling the memory.
fn make(cover: &Path, small: &Path) -> Result<bool, String> {
    let reader = ImageReader::open(cover)
        .and_then(|reader| reader.with_guessed_format())
        .map_err(|error| error.to_string())?;
    let picture = reader.decode().map_err(|error| error.to_string())?;
    if picture.width() <= WIDTH {
        return Ok(false);
    }
    let picture = flatten(picture.resize(WIDTH, u32::MAX, FilterType::Triangle));
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, QUALITY)
        .encode_image(&picture)
        .map_err(|error| error.to_string())?;
    // Another request never sees half a file.
    let partial = small.with_extension(format!("{}.part", uuid::Uuid::new_v4()));
    fs::write(&partial, bytes)
        .and_then(|()| fs::rename(&partial, small))
        .map_err(|error| {
            let _ = fs::remove_file(&partial);
            error.to_string()
        })?;
    Ok(true)
}

fn flatten(picture: DynamicImage) -> RgbImage {
    if !picture.color().has_alpha() {
        return picture.into_rgb8();
    }
    let picture = picture.into_rgba8();
    RgbImage::from_fn(picture.width(), picture.height(), |x, y| {
        let [red, green, blue, alpha] = picture.get_pixel(x, y).0;
        let over = |color: u8, back: u8| {
            ((u32::from(color) * u32::from(alpha) + u32::from(back) * (255 - u32::from(alpha))) / 255) as u8
        };
        image::Rgb([over(red, BACKDROP[0]), over(green, BACKDROP[1]), over(blue, BACKDROP[2])])
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::RgbaImage;

    fn folder() -> PathBuf {
        let folder = std::env::temp_dir().join(format!("cu-covers-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn a_large_cover_gets_a_small_copy_once() {
        let folder = folder();
        let cover = folder.join("cover.png");
        RgbaImage::from_pixel(1200, 1800, image::Rgba([255, 0, 0, 0])).save(&cover).unwrap();
        let small = small_cover(&cover);
        assert_eq!(small, folder.join(FILE_NAME));
        let picture = image::open(&small).unwrap().into_rgb8();
        assert_eq!(picture.dimensions(), (400, 600));
        // transparent: the backdrop shows, not the hidden red
        assert!(picture.get_pixel(200, 300).0[0] < 40);
        let made = fs::metadata(&small).unwrap().modified().unwrap();
        assert_eq!(small_cover(&cover), small);
        assert_eq!(fs::metadata(&small).unwrap().modified().unwrap(), made);
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn small_and_unreadable_covers_are_served_as_they_are() {
        let folder = folder();
        let little = folder.join("cover.png");
        RgbaImage::new(300, 450).save(&little).unwrap();
        assert_eq!(small_cover(&little), little);
        let broken = folder.join("cover.avif");
        fs::write(&broken, b"not a picture").unwrap();
        assert_eq!(small_cover(&broken), broken);
        fs::remove_dir_all(folder).unwrap();
    }
}
