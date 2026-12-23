//! Saving a chapter that a plugin gives as pages (`getPages`), for reading offline: every page
//! goes into the download's folder, then the library packs them (its CBZ) and the download is
//! gone from the list. Pages already there are kept after a pause, a failure or a restart.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, PoisonError},
    thread,
    time::{Duration, Instant},
};

use serde_json::Value;

use super::{lock, Active, Download, DownloadManager, DownloadRequest, DownloadState};
use crate::{
    comic_files::{image_type, MAX_PAGES, MAX_PAGE_BYTES},
    transfers::{ByteSource, HttpSource, HttpSourceOptions, Progress, TransferError},
};

/// Chapters saved at once; the others wait in the queue.
const CHAPTERS_AT_ONCE: usize = 2;
const TRIES_PER_PAGE: u32 = 3;

/// A plugin's address and settings, from its id.
type FindPlugin = Box<dyn Fn(&str) -> Option<(String, Option<String>)> + Send + Sync>;
/// Keeps a chapter's downloaded pages (in order) in the library.
type KeepPages = Box<dyn Fn(&DownloadRequest, &[PathBuf]) -> Result<(), String> + Send + Sync>;

/// What the rest of the app does for downloads.
pub struct DownloadHooks {
    pub plugin: FindPlugin,
    pub keep_pages: KeepPages,
}

/// A place among the chapters being saved, given back when dropped.
struct Slot<'a>(&'a DownloadManager);

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        *lock(&self.0.busy_slots) -= 1;
        self.0.slot_freed.notify_all();
    }
}

impl DownloadManager {
    /// Connects the manager to the library, and goes on with the chapters that were being saved
    /// when the app closed.
    pub fn connect(self: &Arc<Self>, hooks: DownloadHooks) {
        *lock(&self.hooks) = Some(Arc::new(hooks));
        let unfinished: Vec<_> = lock(&self.downloads)
            .values()
            .filter(|download| {
                let manifest = lock(&download.manifest);
                manifest.request.pages && !manifest.paused
            })
            .cloned()
            .collect();
        for download in unfinished {
            self.run(&download);
        }
    }

    pub(super) fn plugin_from_hooks(&self, plugin_id: &str) -> Option<(String, Option<String>)> {
        let hooks = lock(&self.hooks).clone()?;
        (hooks.plugin)(plugin_id)
    }

    fn slot(&self, download: &Download, run: u64) -> Option<Slot<'_>> {
        let mut busy = lock(&self.busy_slots);
        loop {
            if lock(&download.live).run != run {
                return None;
            }
            if *busy < CHAPTERS_AT_ONCE {
                *busy += 1;
                return Some(Slot(self));
            }
            busy = self
                .slot_freed
                .wait_timeout(busy, Duration::from_millis(500))
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    pub(super) fn save_pages(&self, download: &Download, run: u64, endpoint: &str, config: Option<&str>) {
        if !download.set_state(run, DownloadState::Queued, None) {
            return;
        }
        let Some(_slot) = self.slot(download, run) else { return };
        if !download.set_state(run, DownloadState::Downloading, None) {
            return;
        }
        match self.fetch_and_keep(download, run, endpoint, config) {
            Ok(()) => {
                // It's in the library now: nothing left to do or show here.
                let still_ours = lock(&download.live).run == run;
                if still_ours {
                    self.remove(&download.id);
                }
            }
            Err(TransferError::Stopped) => {}
            Err(error) => {
                download.set_state(run, DownloadState::Failed, Some(error.to_string().chars().take(300).collect()));
            }
        }
    }

    fn fetch_and_keep(
        &self,
        download: &Download,
        run: u64,
        endpoint: &str,
        config: Option<&str>,
    ) -> Result<(), TransferError> {
        let request = lock(&download.manifest).request.clone();
        let reply = (self.fetch_pages)(endpoint, &request.chapter_site_id, config).map_err(TransferError::Failed)?;
        let links = page_links(&reply);
        if links.is_empty() {
            return Err(TransferError::Failed("The plugin gave no pages for this chapter".to_string()));
        }
        if links.len() > MAX_PAGES {
            return Err(TransferError::Rejected("The chapter has too many pages".to_string()));
        }

        let folder = download.dir.join("pages");
        fs::create_dir_all(&folder).map_err(|error| TransferError::Failed(error.to_string()))?;
        let mut files = Vec::with_capacity(links.len());
        for (index, link) in links.iter().enumerate() {
            {
                let mut live = lock(&download.live);
                if live.run != run {
                    return Err(TransferError::Stopped);
                }
                live.page_progress =
                    Some(Progress { downloaded: index as u64, total: links.len() as u64, complete: false });
            }
            files.push(match saved_page(&folder, index) {
                Some(path) => path,
                None => self.fetch_page(download, run, link, &folder, index)?,
            });
        }

        let hooks = lock(&self.hooks)
            .clone()
            .ok_or_else(|| TransferError::Failed("The library isn't ready".to_string()))?;
        if lock(&download.live).run != run {
            return Err(TransferError::Stopped);
        }
        (hooks.keep_pages)(&request, &files).map_err(TransferError::Failed)
    }

    fn fetch_page(
        &self,
        download: &Download,
        run: u64,
        link: &str,
        folder: &Path,
        index: usize,
    ) -> Result<PathBuf, TransferError> {
        let mut attempt = 0;
        loop {
            attempt += 1;
            let error = match self.try_page(download, run, link, folder, index) {
                Err(error @ TransferError::Failed(_)) if attempt < TRIES_PER_PAGE => error,
                Err(TransferError::Failed(error)) => {
                    return Err(TransferError::Failed(format!("Page {}: {error}", index + 1)))
                }
                other => return other,
            };
            log_retry(index, &error);
            let until = Instant::now() + self.retry_wait * attempt;
            while Instant::now() < until {
                if lock(&download.live).run != run {
                    return Err(TransferError::Stopped);
                }
                thread::sleep(Duration::from_millis(100).min(self.retry_wait));
            }
        }
    }

    fn try_page(
        &self,
        download: &Download,
        run: u64,
        link: &str,
        folder: &Path,
        index: usize,
    ) -> Result<PathBuf, TransferError> {
        let partial = folder.join(format!("{index:05}.part"));
        let _ = fs::remove_file(&partial);
        let options = HttpSourceOptions {
            max_bytes: MAX_PAGE_BYTES,
            workers: 1,
            allow_local: self.allow_local,
            ..Default::default()
        };
        let source = HttpSource::open(link, &partial, options)?;
        {
            let mut live = lock(&download.live);
            if live.run != run {
                source.stop();
                return Err(TransferError::Stopped);
            }
            // So a pause stops it right away.
            live.active = Some(Active::Http(Arc::clone(&source)));
        }
        let mut bytes = vec![0; source.len() as usize];
        let read = source.read_at(0, &mut bytes);
        source.stop();
        {
            let mut live = lock(&download.live);
            if live.run != run {
                return Err(TransferError::Stopped);
            }
            live.active = None;
        }
        let _ = fs::remove_file(&partial);
        if read? < bytes.len() {
            return Err(TransferError::Failed("it didn't arrive whole".to_string()));
        }
        let extension = image_type(&bytes)
            .and_then(|kind| kind.strip_prefix("image/"))
            .ok_or_else(|| TransferError::Failed("the server didn't send an image".to_string()))?;
        // Written whole, then renamed: a page with its final name is a complete one.
        let path = folder.join(format!("{index:05}.{extension}"));
        fs::write(&partial, &bytes)
            .and_then(|()| fs::rename(&partial, &path))
            .map_err(|error| TransferError::Failed(error.to_string()))?;
        Ok(path)
    }
}

fn log_retry(index: usize, error: &TransferError) {
    eprintln!("[comic-universe] page {} didn't arrive, trying again: {error}", index + 1);
}

/// The page saved by an earlier run, if it was.
fn saved_page(folder: &Path, index: usize) -> Option<PathBuf> {
    ["jpeg", "png", "gif", "webp", "avif", "bmp"]
        .iter()
        .map(|extension| folder.join(format!("{index:05}.{extension}")))
        .find(|path| path.is_file())
}

/// The links in a `getPages` reply: a list of links, or of records with one.
fn page_links(reply: &Value) -> Vec<String> {
    let entries = reply.as_array().map(Vec::as_slice).unwrap_or_default();
    entries
        .iter()
        .filter_map(|entry| {
            entry
                .as_str()
                .or_else(|| ["url", "src", "path"].iter().find_map(|key| entry.get(key)?.as_str()))
                .map(str::trim)
                .filter(|link| !link.is_empty())
                .map(str::to_string)
        })
        .collect()
}
