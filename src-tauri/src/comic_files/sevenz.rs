//! 7z/CB7. Its pages are usually compressed together (a "solid" archive), so one page can't be
//! unpacked alone: the first page read unpacks them all into this file's cache folder, under
//! numbered names (never the archive's), and later pages come from there.

use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use sevenz_rust2::{ArchiveReader, Password};

use super::{
    checked_image, damaged, display_name, is_page_name, natural_order, PageEntry, PageImage, PageSet, PagesError,
    MAX_PAGES, MAX_PAGE_BYTES,
};
use crate::transfers::{ByteSource, SourceReader};

/// Unpacked pages, all together.
const MAX_UNPACKED_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// Memory a decoder may use (LZMA dictionaries), in KiB.
const MEMORY_LIMIT_KB: usize = 256 * 1024;

pub struct SevenZipPages {
    source: Arc<dyn ByteSource>,
    entries: Vec<PageEntry>,
    /// The archive's name for each page (only to match entries while unpacking).
    names: Vec<String>,
    dir: PathBuf,
    unpacked: Mutex<Option<Result<(), PagesError>>>,
}

impl SevenZipPages {
    pub fn open(source: Arc<dyn ByteSource>, cache_dir: &Path) -> Result<Self, PagesError> {
        let reader = ArchiveReader::new_with_memory_limit(
            SourceReader::new(Arc::clone(&source)),
            Password::empty(),
            MEMORY_LIMIT_KB,
        )
        .map_err(damaged)?;
        let files = &reader.archive().files;
        if files.len() > MAX_PAGES * 4 {
            return Err(PagesError::Damaged("This file has too many entries".to_string()));
        }
        let mut names = files
            .iter()
            .filter(|file| file.has_stream && !file.is_directory && is_page_name(&file.name))
            .map(|file| file.name.clone())
            .collect::<Vec<_>>();
        names.sort_by(|a, b| natural_order(a, b));
        names.dedup();
        names.truncate(MAX_PAGES);
        Ok(Self {
            source,
            entries: names.iter().map(|name| PageEntry { name: display_name(name) }).collect(),
            names,
            dir: cache_dir.join("pages"),
            unpacked: Mutex::new(None),
        })
    }

    fn page_path(&self, index: usize) -> PathBuf {
        self.dir.join(format!("{index:05}.page"))
    }

    fn unpack(&self) -> Result<(), PagesError> {
        fs::create_dir_all(&self.dir).map_err(damaged)?;
        let wanted: HashMap<&str, usize> =
            self.names.iter().enumerate().map(|(index, name)| (name.as_str(), index)).collect();
        let mut reader = ArchiveReader::new_with_memory_limit(
            SourceReader::new(Arc::clone(&self.source)),
            Password::empty(),
            MEMORY_LIMIT_KB,
        )
        .map_err(damaged)?;
        let mut total = 0u64;
        let mut problem = None;
        reader
            .for_each_entries(|entry, data| {
                let Some(&index) = wanted.get(entry.name.as_str()) else {
                    std::io::copy(&mut data.take(MAX_PAGE_BYTES), &mut std::io::sink())?;
                    return Ok(true);
                };
                let mut bytes = Vec::new();
                data.take(MAX_PAGE_BYTES + 1).read_to_end(&mut bytes)?;
                total += bytes.len() as u64;
                if bytes.len() as u64 > MAX_PAGE_BYTES || total > MAX_UNPACKED_BYTES {
                    problem = Some(PagesError::Damaged("This file unpacks to too much".to_string()));
                    return Ok(false);
                }
                let path = self.page_path(index);
                let partial = path.with_extension("part");
                fs::File::create(&partial)?.write_all(&bytes)?;
                fs::rename(&partial, &path)?;
                Ok(true)
            })
            .map_err(damaged)?;
        problem.map_or(Ok(()), Err)
    }
}

impl PageSet for SevenZipPages {
    fn pages(&self) -> &[PageEntry] {
        &self.entries
    }

    fn read_page(&self, index: usize) -> Result<PageImage, PagesError> {
        if index >= self.names.len() {
            return Err(PagesError::Damaged("No such page".to_string()));
        }
        {
            let mut unpacked = self.unpacked.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            // Stopped downloads can try again; damage is final.
            if !matches!(&*unpacked, Some(Ok(())) | Some(Err(PagesError::Damaged(_)))) {
                *unpacked = Some(self.unpack());
            }
            if let Some(Err(error)) = &*unpacked {
                return Err(error.clone());
            }
        }
        let bytes = fs::read(self.page_path(index))
            .map_err(|_| PagesError::Damaged("This page is missing from the file".to_string()))?;
        checked_image(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{open_pages, test_files::png};
    use super::*;

    fn seven_zip(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
        let dir = std::env::temp_dir().join(format!("cu-7z-src-{}-{}", std::process::id(), entries.len()));
        let _ = fs::remove_dir_all(&dir);
        for (name, bytes) in entries {
            let path = dir.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, bytes).unwrap();
        }
        let out = dir.with_extension("7z");
        sevenz_rust2::compress_to_path(&dir, &out).unwrap();
        let bytes = fs::read(&out).unwrap();
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_file(&out);
        bytes
    }

    #[test]
    fn seven_zip_pages_unpack_once_under_numbered_names() {
        let file = seven_zip(&[("ch/2.png", png(2)), ("ch/10.png", png(10)), ("ch/1.png", png(1)), ("ch/x.txt", b"x".to_vec())]);
        let cache = std::env::temp_dir().join(format!("cu-7z-cache-{}", std::process::id()));
        let _ = fs::remove_dir_all(&cache);
        let pages = open_pages(Arc::new(file), &cache).unwrap();
        let names: Vec<_> = pages.pages().iter().map(|page| page.name.clone()).collect();
        assert_eq!(names, ["ch/1.png", "ch/2.png", "ch/10.png"]);
        assert_eq!(pages.read_page(2).unwrap().bytes, png(10));
        assert_eq!(pages.read_page(0).unwrap().bytes, png(1));
        let mut written: Vec<_> = fs::read_dir(cache.join("pages")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        written.sort();
        assert_eq!(written, ["00000.page", "00001.page", "00002.page"]);
        let _ = fs::remove_dir_all(&cache);
    }
}
