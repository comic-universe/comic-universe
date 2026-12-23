//! Turns a downloaded file into pages for the reader, so every format reads the same way:
//! ZIP/CBZ, uncompressed TAR/CBT, 7z/CB7, PDF (each page rendered to an image), or a folder of
//! images (a torrent of loose pages). The format comes from the file's first bytes, not its
//! name. RAR/CBR isn't read: the only decoder (unrar) can't be shipped with a GPL app.
//!
//! Files come from strangers, so nothing in them is trusted: entry names are only shown, never
//! used as paths; sizes, page counts and decompression are limited; and a page is served only
//! if its bytes really are an image.

mod archive;
mod pdf;
mod sevenz;

use std::{cmp::Ordering, sync::Arc};

use crate::transfers::{ByteSource, TransferError};

pub const MAX_PAGES: usize = 5_000;
/// One page, unpacked.
pub const MAX_PAGE_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PagesError {
    /// Not a format the reader shows (or a RAR).
    Unsupported(String),
    /// The file or a page is damaged, or breaks a limit.
    Damaged(String),
    /// The bytes couldn't be had (stopped, failed download).
    Transfer(TransferError),
}

impl std::fmt::Display for PagesError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unsupported(reason) | Self::Damaged(reason) => f.write_str(reason),
            Self::Transfer(error) => error.fmt(f),
        }
    }
}

impl From<TransferError> for PagesError {
    fn from(error: TransferError) -> Self {
        Self::Transfer(error)
    }
}

/// Errors from archive libraries: a failed read underneath is the transfer's, not damage.
pub(crate) fn damaged(error: impl std::fmt::Display) -> PagesError {
    let text = error.to_string();
    if text.contains("The download is stopped") {
        return PagesError::Transfer(TransferError::Stopped);
    }
    PagesError::Damaged(format!("The file can't be read ({text})"))
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PageEntry {
    /// The page's name in the file, for display only.
    pub name: String,
}

pub struct PageImage {
    pub bytes: Vec<u8>,
    pub content_type: &'static str,
}

/// A chapter's pages, read on demand.
pub trait PageSet: Send + Sync {
    fn pages(&self) -> &[PageEntry];
    fn read_page(&self, index: usize) -> Result<PageImage, PagesError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Zip,
    Tar,
    SevenZip,
    Pdf,
    Rar,
    Image,
}

/// What a file is, from its first bytes.
pub fn sniff(head: &[u8]) -> Option<Format> {
    if head.starts_with(b"PK\x03\x04") || head.starts_with(b"PK\x05\x06") {
        return Some(Format::Zip);
    }
    if head.starts_with(b"7z\xBC\xAF\x27\x1C") {
        return Some(Format::SevenZip);
    }
    if head.starts_with(b"%PDF-") {
        return Some(Format::Pdf);
    }
    if head.starts_with(b"Rar!\x1A\x07") {
        return Some(Format::Rar);
    }
    if head.len() >= 262 && &head[257..262] == b"ustar" {
        return Some(Format::Tar);
    }
    image_type(head).map(|_| Format::Image)
}

/// The image type of `bytes`, from its signature. Only types the reader can show.
pub fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" && matches!(&bytes[8..12], b"avif" | b"avis") {
        Some("image/avif")
    } else if bytes.starts_with(b"BM") && bytes.len() > 14 {
        Some("image/bmp")
    } else {
        None
    }
}

/// Names that look like pages: an image extension, and not a hidden or system file.
pub(crate) fn is_page_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let file = lower.rsplit(['/', '\\']).next().unwrap_or("");
    if file.starts_with('.') || lower.starts_with("__macosx/") || lower.contains("/__macosx/") {
        return false;
    }
    matches!(
        file.rsplit('.').next(),
        Some("jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp" | "avif")
    ) && file.contains('.')
}

/// Page order people expect: "page2" before "page10", case ignored.
pub(crate) fn natural_order(a: &str, b: &str) -> Ordering {
    let (mut a, mut b) = (a.as_bytes(), b.as_bytes());
    loop {
        match (a.first(), b.first()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let digits = |s: &[u8]| s.iter().take_while(|c| c.is_ascii_digit()).count();
                let (da, db) = (digits(a), digits(b));
                let (na, nb) = (&a[..da], &b[..db]);
                let trim = |s: &'_ [u8]| -> usize { s.iter().take_while(|&&c| c == b'0').count() };
                let (ta, tb) = (&na[trim(na)..], &nb[trim(nb)..]);
                let order = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb)).then_with(|| da.cmp(&db));
                if order != Ordering::Equal {
                    return order;
                }
                a = &a[da..];
                b = &b[db..];
            }
            (Some(x), Some(y)) => {
                let order = x.to_ascii_lowercase().cmp(&y.to_ascii_lowercase());
                if order != Ordering::Equal {
                    return order;
                }
                a = &a[1..];
                b = &b[1..];
            }
        }
    }
}

/// A shown name: control characters dropped, at most 300 characters.
pub(crate) fn display_name(name: &str) -> String {
    name.chars().filter(|char| !char.is_control()).take(300).collect()
}

/// A page's bytes, checked to be an image.
pub(crate) fn checked_image(bytes: Vec<u8>) -> Result<PageImage, PagesError> {
    let content_type =
        image_type(&bytes).ok_or_else(|| PagesError::Damaged("This page isn't an image".to_string()))?;
    Ok(PageImage { bytes, content_type })
}

/// Opens a file as pages, whatever its format. `cache_dir` is for formats that must be unpacked
/// first (7z); it's this file's own folder.
pub fn open_pages(source: Arc<dyn ByteSource>, cache_dir: &std::path::Path) -> Result<Box<dyn PageSet>, PagesError> {
    let mut head = vec![0; 512];
    let read = source.read_at(0, &mut head)?;
    head.truncate(read);
    match sniff(&head) {
        Some(Format::Zip) => Ok(Box::new(archive::ZipPages::open(source)?)),
        Some(Format::Tar) => Ok(Box::new(archive::TarPages::open(source)?)),
        Some(Format::SevenZip) => Ok(Box::new(sevenz::SevenZipPages::open(source, cache_dir)?)),
        Some(Format::Pdf) => Ok(Box::new(pdf::PdfPages::open(source)?)),
        Some(Format::Image) => Ok(Box::new(ImagePages::new(vec![("1".to_string(), source)]))),
        Some(Format::Rar) => Err(PagesError::Unsupported("RAR (CBR) files can't be read; CBZ, 7z or PDF can".to_string())),
        None => Err(PagesError::Unsupported("This file isn't a comic the app can read".to_string())),
    }
}

/// Loose images, one per page (a torrent of pages, or a single image).
pub struct ImagePages {
    entries: Vec<PageEntry>,
    sources: Vec<Arc<dyn ByteSource>>,
}

impl ImagePages {
    /// `files` are (name, bytes); those that aren't page names are left out, the rest sorted.
    pub fn new(mut files: Vec<(String, Arc<dyn ByteSource>)>) -> Self {
        if files.len() > 1 {
            files.retain(|(name, _)| is_page_name(name));
        }
        files.sort_by(|(a, _), (b, _)| natural_order(a, b));
        files.truncate(MAX_PAGES);
        let entries = files.iter().map(|(name, _)| PageEntry { name: display_name(name) }).collect();
        Self { entries, sources: files.into_iter().map(|(_, source)| source).collect() }
    }
}

impl PageSet for ImagePages {
    fn pages(&self) -> &[PageEntry] {
        &self.entries
    }

    fn read_page(&self, index: usize) -> Result<PageImage, PagesError> {
        let source = self.sources.get(index).ok_or_else(|| PagesError::Damaged("No such page".to_string()))?;
        if source.len() > MAX_PAGE_BYTES {
            return Err(PagesError::Damaged("This page is too big".to_string()));
        }
        let mut bytes = vec![0; source.len() as usize];
        let read = source.read_at(0, &mut bytes)?;
        bytes.truncate(read);
        checked_image(bytes)
    }
}

#[cfg(test)]
pub(crate) mod test_files {
    use std::io::Write;

    /// A tiny real PNG (1×1) whose colour is `tag`, so pages differ.
    pub fn png(tag: u8) -> Vec<u8> {
        let mut out = Vec::new();
        let image = image::RgbImage::from_pixel(1, 1, image::Rgb([tag, 0, 0]));
        image::DynamicImage::ImageRgb8(image)
            .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        out
    }

    pub fn zip(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        let mut writer = zip::ZipWriter::new(&mut out);
        for (name, bytes) in entries {
            writer.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            writer.write_all(bytes).unwrap();
        }
        writer.finish().unwrap();
        out.into_inner()
    }

    pub fn tar(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
        let mut builder = tar::Builder::new(Vec::new());
        for (name, bytes) in entries {
            let mut header = tar::Header::new_ustar();
            header.set_size(bytes.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder.append_data(&mut header, name, bytes.as_slice()).unwrap();
        }
        builder.into_inner().unwrap()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_come_in_the_order_people_expect() {
        let mut names = vec!["Page 10.jpg", "page 2.jpg", "Page 1.jpg", "cover.jpg", "page 02b.jpg"];
        names.sort_by(|a, b| natural_order(a, b));
        assert_eq!(names, ["cover.jpg", "Page 1.jpg", "page 2.jpg", "page 02b.jpg", "Page 10.jpg"]);
    }

    #[test]
    fn only_image_names_are_pages() {
        for name in ["001.jpg", "dir/2.PNG", "a.webp", "x.avif"] {
            assert!(is_page_name(name), "{name}");
        }
        for name in ["ComicInfo.xml", "__MACOSX/._001.jpg", "dir/.hidden.jpg", "jpg", "notes.txt"] {
            assert!(!is_page_name(name), "{name}");
        }
    }

    #[test]
    fn formats_come_from_the_bytes() {
        assert_eq!(sniff(&test_files::zip(&[("a.png", test_files::png(1))])), Some(Format::Zip));
        assert_eq!(sniff(&test_files::tar(&[("a.png", test_files::png(1))])), Some(Format::Tar));
        assert_eq!(sniff(b"%PDF-1.7\n"), Some(Format::Pdf));
        assert_eq!(sniff(b"7z\xBC\xAF\x27\x1C\x00\x04"), Some(Format::SevenZip));
        assert_eq!(sniff(b"Rar!\x1A\x07\x01\x00"), Some(Format::Rar));
        assert_eq!(sniff(&test_files::png(1)), Some(Format::Image));
        assert_eq!(sniff(b"<html>"), None);
    }

    #[test]
    fn rar_and_unknown_files_say_why() {
        let dir = std::env::temp_dir();
        let rar: Arc<dyn ByteSource> = Arc::new(b"Rar!\x1A\x07\x01\x00rest".to_vec());
        assert!(matches!(open_pages(rar, &dir), Err(PagesError::Unsupported(_))));
        let html: Arc<dyn ByteSource> = Arc::new(b"<html>not a comic</html>".to_vec());
        assert!(matches!(open_pages(html, &dir), Err(PagesError::Unsupported(_))));
    }

    #[test]
    fn loose_images_are_pages_and_must_be_images() {
        let files: Vec<(String, Arc<dyn ByteSource>)> = vec![
            ("pack/10.png".into(), Arc::new(test_files::png(10))),
            ("pack/2.png".into(), Arc::new(test_files::png(2))),
            ("pack/info.txt".into(), Arc::new(b"text".to_vec())),
            ("pack/3.png".into(), Arc::new(b"<script>".to_vec())),
        ];
        let pages = ImagePages::new(files);
        let names: Vec<_> = pages.pages().iter().map(|page| page.name.as_str()).collect();
        assert_eq!(names, ["pack/2.png", "pack/3.png", "pack/10.png"]);
        assert_eq!(pages.read_page(0).unwrap().bytes, test_files::png(2));
        assert_eq!(pages.read_page(0).unwrap().content_type, "image/png");
        assert!(matches!(pages.read_page(1), Err(PagesError::Damaged(_))), "not an image");
    }
}
