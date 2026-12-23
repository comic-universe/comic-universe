//! ZIP/CBZ and uncompressed TAR/CBT: both can be read page by page while they download. A ZIP's
//! index is at its end (read first), a TAR's is spread through it (read once, header by header).

use std::{io::Read, sync::Arc};

use zip::ZipArchive;

use super::{
    checked_image, damaged, display_name, is_page_name, natural_order, PageEntry, PageImage, PageSet, PagesError,
    MAX_PAGES, MAX_PAGE_BYTES,
};
use crate::transfers::{ByteSource, SourceReader};

pub struct ZipPages {
    archive: ZipArchive<SourceReader>,
    entries: Vec<PageEntry>,
    /// Archive index of each page.
    indexes: Vec<usize>,
}

impl ZipPages {
    pub fn open(source: Arc<dyn ByteSource>) -> Result<Self, PagesError> {
        let archive = ZipArchive::new(SourceReader::new(source)).map_err(damaged)?;
        if archive.len() > MAX_PAGES * 4 {
            return Err(PagesError::Damaged("This file has too many entries".to_string()));
        }
        let mut pages = Vec::new();
        for index in 0..archive.len() {
            // Names only, from the index already read: nothing is unpacked here.
            // zip 9 refuses names it can't decode: such an entry is skipped like any non-page.
            let Some(Ok(name)) = archive.name_for_index(index) else { continue };
            if name.ends_with('/') || !is_page_name(&name) {
                continue;
            }
            pages.push((name.into_owned(), index));
        }
        pages.sort_by(|(a, _), (b, _)| natural_order(a, b));
        pages.truncate(MAX_PAGES);
        Ok(Self {
            entries: pages.iter().map(|(name, _)| PageEntry { name: display_name(name) }).collect(),
            indexes: pages.into_iter().map(|(_, index)| index).collect(),
            archive,
        })
    }
}

impl PageSet for ZipPages {
    fn pages(&self) -> &[PageEntry] {
        &self.entries
    }

    fn read_page(&self, index: usize) -> Result<PageImage, PagesError> {
        let archive_index = *self.indexes.get(index).ok_or_else(|| PagesError::Damaged("No such page".to_string()))?;
        // A clone shares the index and reads from its own position, so pages load in parallel.
        let mut archive = self.archive.clone();
        let mut entry = archive.by_index(archive_index).map_err(damaged)?;
        if entry.size() > MAX_PAGE_BYTES {
            return Err(PagesError::Damaged("This page is too big".to_string()));
        }
        let mut bytes = Vec::with_capacity(entry.size() as usize);
        // The declared size can lie (a zip bomb): read one byte past the limit at most.
        (&mut entry).take(MAX_PAGE_BYTES + 1).read_to_end(&mut bytes).map_err(damaged)?;
        if bytes.len() as u64 > MAX_PAGE_BYTES {
            return Err(PagesError::Damaged("This page is too big".to_string()));
        }
        checked_image(bytes)
    }
}

pub struct TarPages {
    source: Arc<dyn ByteSource>,
    entries: Vec<PageEntry>,
    /// Where each page's bytes start, and how many.
    spans: Vec<(u64, u64)>,
}

impl TarPages {
    pub fn open(source: Arc<dyn ByteSource>) -> Result<Self, PagesError> {
        let mut archive = tar::Archive::new(SourceReader::new(Arc::clone(&source)));
        let mut pages = Vec::new();
        // Headers only: `entries_with_seek` skips over each file's bytes.
        for (count, entry) in archive.entries_with_seek().map_err(damaged)?.enumerate() {
            if count > MAX_PAGES * 4 {
                return Err(PagesError::Damaged("This file has too many entries".to_string()));
            }
            let entry = entry.map_err(damaged)?;
            if !entry.header().entry_type().is_file() {
                continue;
            }
            let name = String::from_utf8_lossy(&entry.path_bytes()).into_owned();
            if !is_page_name(&name) {
                continue;
            }
            let (start, size) = (entry.raw_file_position(), entry.size());
            if start.checked_add(size).is_none_or(|end| end > source.len()) {
                return Err(PagesError::Damaged("This file is cut short".to_string()));
            }
            pages.push((name, (start, size)));
        }
        pages.sort_by(|(a, _), (b, _)| natural_order(a, b));
        pages.truncate(MAX_PAGES);
        Ok(Self {
            entries: pages.iter().map(|(name, _)| PageEntry { name: display_name(name) }).collect(),
            spans: pages.into_iter().map(|(_, span)| span).collect(),
            source,
        })
    }
}

impl PageSet for TarPages {
    fn pages(&self) -> &[PageEntry] {
        &self.entries
    }

    fn read_page(&self, index: usize) -> Result<PageImage, PagesError> {
        let (start, size) = *self.spans.get(index).ok_or_else(|| PagesError::Damaged("No such page".to_string()))?;
        if size > MAX_PAGE_BYTES {
            return Err(PagesError::Damaged("This page is too big".to_string()));
        }
        let mut bytes = vec![0; size as usize];
        let read = self.source.read_at(start, &mut bytes)?;
        bytes.truncate(read);
        checked_image(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{open_pages, test_files::*};
    use super::*;

    fn source(bytes: Vec<u8>) -> Arc<dyn ByteSource> {
        Arc::new(bytes)
    }

    #[test]
    fn zip_pages_in_order_without_extras() {
        let file = zip(&[
            ("ch1/10.png", png(10)),
            ("ch1/2.png", png(2)),
            ("ComicInfo.xml", b"<ComicInfo/>".to_vec()),
            ("__MACOSX/ch1/._2.png", b"junk".to_vec()),
            ("ch1/1.png", png(1)),
        ]);
        let pages = open_pages(source(file), &std::env::temp_dir()).unwrap();
        let names: Vec<_> = pages.pages().iter().map(|page| page.name.clone()).collect();
        assert_eq!(names, ["ch1/1.png", "ch1/2.png", "ch1/10.png"]);
        assert_eq!(pages.read_page(2).unwrap().bytes, png(10));
        assert!(pages.read_page(3).is_err());
    }

    /// Counts the bytes asked for, like a download that only fetches what's read.
    struct Counting {
        bytes: Vec<u8>,
        read: std::sync::atomic::AtomicU64,
    }

    impl ByteSource for Counting {
        fn len(&self) -> u64 {
            self.bytes.len() as u64
        }
        fn read_at(&self, offset: u64, buf: &mut [u8]) -> Result<usize, crate::transfers::TransferError> {
            let read = self.bytes.read_at(offset, buf)?;
            self.read.fetch_add(read as u64, std::sync::atomic::Ordering::SeqCst);
            Ok(read)
        }
        fn progress(&self) -> crate::transfers::Progress {
            self.bytes.progress()
        }
    }

    #[test]
    fn a_page_reads_without_the_rest_of_the_file() {
        // 50 pages of 200 KB: opening and reading page 40 must touch only a little of it.
        let entries: Vec<(String, Vec<u8>)> = (1..=50)
            .map(|number| {
                let mut page = png(number as u8);
                page.extend((0..200_000).map(|index: u32| (index * 31 + number) as u8));
                (format!("{number:03}.png"), page)
            })
            .collect();
        let borrowed: Vec<(&str, Vec<u8>)> = entries.iter().map(|(name, bytes)| (name.as_str(), bytes.clone())).collect();
        let file = zip(&borrowed);
        let total = file.len() as u64;
        let counting = Arc::new(Counting { bytes: file, read: Default::default() });
        let pages = open_pages(Arc::clone(&counting) as Arc<dyn ByteSource>, &std::env::temp_dir()).unwrap();
        assert_eq!(pages.pages().len(), 50);
        assert_eq!(pages.read_page(39).unwrap().bytes, entries[39].1);
        let read = counting.read.load(std::sync::atomic::Ordering::SeqCst);
        assert!(read < total / 10, "read {read} of {total} bytes");
    }

    #[test]
    fn a_zip_page_that_isnt_an_image_is_refused() {
        let file = zip(&[("1.jpg", b"<html><script>alert(1)</script>".to_vec())]);
        let pages = open_pages(source(file), &std::env::temp_dir()).unwrap();
        assert!(matches!(pages.read_page(0), Err(PagesError::Damaged(_))));
    }

    #[test]
    fn a_zip_bomb_stops_at_the_limit() {
        // 80 MB of zeros compress to almost nothing; the page limit is 64 MB.
        let mut out = std::io::Cursor::new(Vec::new());
        let mut writer = zip::ZipWriter::new(&mut out);
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        writer.start_file("1.png", options).unwrap();
        let zeros = vec![0u8; 1024 * 1024];
        for _ in 0..80 {
            std::io::Write::write_all(&mut writer, &zeros).unwrap();
        }
        writer.finish().unwrap();
        let file = out.into_inner();
        assert!(file.len() < 1024 * 1024);
        let pages = open_pages(source(file), &std::env::temp_dir()).unwrap();
        assert_eq!(pages.read_page(0).err(), Some(PagesError::Damaged("This page is too big".to_string())));
    }

    #[test]
    fn tar_pages_read_by_position() {
        let file = tar(&[("b/3.png", png(3)), ("b/1.png", png(1)), ("b/notes.txt", b"hi".to_vec())]);
        let pages = open_pages(source(file), &std::env::temp_dir()).unwrap();
        let names: Vec<_> = pages.pages().iter().map(|page| page.name.clone()).collect();
        assert_eq!(names, ["b/1.png", "b/3.png"]);
        assert_eq!(pages.read_page(1).unwrap().bytes, png(3));
    }

    #[test]
    fn a_cut_tar_is_damaged() {
        let mut file = tar(&[("1.png", png(1)), ("2.png", vec![0xFF; 5000])]);
        file.truncate(1500);
        let result = open_pages(source(file), &std::env::temp_dir());
        assert!(matches!(result, Err(PagesError::Damaged(_))), "{:?}", result.err());
    }
}
