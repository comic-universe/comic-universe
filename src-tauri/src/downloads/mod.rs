//! Downloads of chapters a plugin gives as files (`getFiles`): an https link (debrid) or a
//! torrent. A download can be read while it runs (its pages, or its raw file by byte range, for
//! a player later), and is either kept for reading offline or only streamed (kept until the app
//! starts again).
//!
//! Each download has a folder under `root/<id>` with its `download.json`; torrents write under
//! `root/torrents`. The id comes from the plugin and the chapter, so asking twice for the same
//! chapter finds the same download.

mod files;
mod network;

use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::json;

pub use files::{parse_files_reply, FileLocation};
pub use network::{torrents_allowed, TorrentNetwork};

use crate::{
    comic_files::{open_pages, ImagePages, PageSet, PagesError},
    plugins::{call_plugin, PluginAction},
    transfers::{
        ByteSource, FileSource, HttpSource, HttpSourceOptions, Progress, TorrentEngine, TorrentLocation,
        TorrentOptions, TorrentTransfer, TransferError,
    },
};

const MANIFEST: &str = "download.json";
const MAX_TORRENT_FILE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRequest {
    pub plugin_id: String,
    pub chapter_site_id: String,
    /// The library comic and chapter it's for, when it's in the library.
    pub comic_id: Option<String>,
    pub chapter_id: Option<String>,
    /// Shown in the downloads list.
    pub title: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub enum DownloadState {
    Starting,
    Downloading,
    Paused,
    /// A torrent, on a connection the user keeps torrents off.
    WaitingForWifi,
    Complete,
    Failed,
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DownloadStatus {
    pub id: String,
    #[serde(flatten)]
    pub request: DownloadRequest,
    pub state: DownloadState,
    /// `http` or `torrent`, once known.
    pub kind: Option<String>,
    pub progress: Option<Progress>,
    /// Kept for reading offline (otherwise only streamed).
    pub keep: bool,
    pub page_count: Option<usize>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    id: String,
    request: DownloadRequest,
    keep: bool,
    /// The downloaded files (in page order for loose images), once complete.
    complete_files: Vec<PathBuf>,
    torrent_folder: Option<PathBuf>,
}

enum Active {
    Http(Arc<HttpSource>),
    Torrent(Arc<TorrentTransfer>),
}

impl Active {
    fn progress(&self) -> Progress {
        match self {
            Self::Http(source) => source.progress(),
            Self::Torrent(transfer) => transfer.progress(),
        }
    }

    fn stop(&self) {
        match self {
            Self::Http(source) => source.stop(),
            Self::Torrent(transfer) => transfer.stop(),
        }
    }
}

struct Live {
    state: DownloadState,
    error: Option<String>,
    active: Option<Active>,
    pages: Option<Arc<dyn PageSet>>,
    /// The file itself (the first one), for byte-range reads.
    primary: Option<(Arc<dyn ByteSource>, String)>,
    /// Bumped by pause and remove: an older run stops at its next step.
    run: u64,
    /// The plugin's address and settings, to start again (after a pause or once on Wi-Fi).
    plugin: Option<(String, Option<String>)>,
}

pub struct Download {
    id: String,
    dir: PathBuf,
    manifest: Mutex<Manifest>,
    live: Mutex<Live>,
    changed: Condvar,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Download {
    fn status(&self) -> DownloadStatus {
        let manifest = lock(&self.manifest).clone();
        let live = lock(&self.live);
        let progress = match (&live.active, live.state) {
            (Some(active), _) => Some(active.progress()),
            (None, DownloadState::Complete) => {
                let total = manifest.complete_files.iter().filter_map(|path| fs::metadata(path).ok()).map(|m| m.len()).sum();
                Some(Progress { downloaded: total, total, complete: true })
            }
            _ => None,
        };
        let kind = manifest
            .torrent_folder
            .as_ref()
            .map(|_| "torrent")
            .or_else(|| (!manifest.complete_files.is_empty() || live.active.is_some()).then_some("http"));
        DownloadStatus {
            id: self.id.clone(),
            request: manifest.request,
            state: live.state,
            kind: kind.map(str::to_string),
            progress,
            keep: manifest.keep,
            page_count: live.pages.as_ref().map(|pages| pages.pages().len()),
            error: live.error.clone(),
        }
    }

    fn save_manifest(&self) {
        let manifest = lock(&self.manifest).clone();
        if let Ok(text) = serde_json::to_vec_pretty(&manifest) {
            let partial = self.dir.join(format!("{MANIFEST}.part"));
            if fs::write(&partial, text).is_ok() {
                let _ = fs::rename(&partial, self.dir.join(MANIFEST));
            }
        }
    }

    fn set_state(&self, run: u64, state: DownloadState, error: Option<String>) -> bool {
        let mut live = lock(&self.live);
        if live.run != run {
            return false;
        }
        live.state = state;
        live.error = error;
        drop(live);
        self.changed.notify_all();
        true
    }
}

/// A stable id for a plugin's chapter (FNV-1a, so it stays the same between versions).
fn download_id(plugin_id: &str, chapter_site_id: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in plugin_id.bytes().chain([0]).chain(chapter_site_id.bytes()) {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    #[serde(default)]
    torrent_network: TorrentNetwork,
}

/// Asks a plugin (address, settings) for a chapter's files. Tests answer for the plugin.
type FetchFiles = Box<dyn Fn(&str, &str, Option<&str>) -> Result<serde_json::Value, String> + Send + Sync>;

pub struct DownloadManager {
    fetch_files: FetchFiles,
    root: PathBuf,
    settings_path: PathBuf,
    settings: Mutex<Settings>,
    torrents: Mutex<Option<Arc<TorrentEngine>>>,
    downloads: Mutex<HashMap<String, Arc<Download>>>,
    allow_local: bool,
}

impl DownloadManager {
    /// Loads the kept downloads under `root` and deletes the streamed ones from last time.
    pub fn new(root: PathBuf, settings_path: PathBuf, allow_local: bool) -> Arc<Self> {
        let fetch: FetchFiles = Box::new(|endpoint, chapter_site_id, config| {
            call_plugin(endpoint, PluginAction::GetFiles, &json!({ "chapterSiteId": chapter_site_id }), config)
                .map_err(|error| error.to_string())
        });
        Self::with_fetch(root, settings_path, allow_local, fetch)
    }

    fn with_fetch(root: PathBuf, settings_path: PathBuf, allow_local: bool, fetch_files: FetchFiles) -> Arc<Self> {
        let _ = fs::create_dir_all(&root);
        let settings = fs::read(&settings_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let manager = Arc::new(Self {
            fetch_files,
            root,
            settings_path,
            settings: Mutex::new(settings),
            torrents: Mutex::new(None),
            downloads: Mutex::new(HashMap::new()),
            allow_local,
        });
        manager.load();
        let ticker = Arc::downgrade(&manager);
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(15));
            let Some(manager) = ticker.upgrade() else { return };
            manager.wake_waiting();
        });
        manager
    }

    fn load(&self) {
        let Ok(entries) = fs::read_dir(&self.root) else { return };
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() || dir.file_name().is_some_and(|name| name == "torrents") {
                continue;
            }
            let manifest: Option<Manifest> =
                fs::read(dir.join(MANIFEST)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
            let Some(manifest) = manifest.filter(|manifest| manifest.keep) else {
                self.delete_files(&dir, None);
                continue;
            };
            let complete = !manifest.complete_files.is_empty()
                && manifest.complete_files.iter().all(|path| path.starts_with(&self.root) && path.is_file());
            let download = Arc::new(Download {
                id: manifest.id.clone(),
                dir,
                manifest: Mutex::new(manifest),
                live: Mutex::new(Live {
                    state: if complete { DownloadState::Complete } else { DownloadState::Paused },
                    error: None,
                    active: None,
                    pages: None,
                    primary: None,
                    run: 0,
                    plugin: None,
                }),
                changed: Condvar::new(),
            });
            lock(&self.downloads).insert(download.id.clone(), download);
        }
    }

    pub fn torrent_network(&self) -> TorrentNetwork {
        lock(&self.settings).torrent_network
    }

    pub fn set_torrent_network(self: &Arc<Self>, choice: TorrentNetwork) {
        let mut settings = lock(&self.settings);
        settings.torrent_network = choice;
        if let Ok(text) = serde_json::to_vec_pretty(&*settings) {
            let _ = fs::write(&self.settings_path, text);
        }
        drop(settings);
        self.wake_waiting();
    }

    pub fn list(&self) -> Vec<DownloadStatus> {
        let mut all: Vec<_> = lock(&self.downloads).values().map(|download| download.status()).collect();
        all.sort_by(|a, b| a.request.title.cmp(&b.request.title).then_with(|| a.id.cmp(&b.id)));
        all
    }

    pub fn status(&self, id: &str) -> Option<DownloadStatus> {
        self.get(id).map(|download| download.status())
    }

    fn get(&self, id: &str) -> Option<Arc<Download>> {
        lock(&self.downloads).get(id).cloned()
    }

    /// Starts (or finds) the download of a chapter. `endpoint` and `config` are the plugin's.
    /// `keep` asks to keep it for reading offline; a streamed download asked to keep is kept.
    pub fn start(
        self: &Arc<Self>,
        request: DownloadRequest,
        endpoint: String,
        config: Option<String>,
        keep: bool,
    ) -> DownloadStatus {
        let id = download_id(&request.plugin_id, &request.chapter_site_id);
        let download = {
            let mut downloads = lock(&self.downloads);
            Arc::clone(downloads.entry(id.clone()).or_insert_with(|| {
                let dir = self.root.join(&id);
                let _ = fs::create_dir_all(&dir);
                Arc::new(Download {
                    id: id.clone(),
                    dir,
                    manifest: Mutex::new(Manifest {
                        id: id.clone(),
                        request: request.clone(),
                        keep,
                        complete_files: Vec::new(),
                        torrent_folder: None,
                    }),
                    live: Mutex::new(Live {
                        state: DownloadState::Paused,
                        error: None,
                        active: None,
                        pages: None,
                        primary: None,
                        run: 0,
                        plugin: None,
                    }),
                    changed: Condvar::new(),
                })
            }))
        };
        {
            let mut manifest = lock(&download.manifest);
            manifest.keep |= keep;
            // Fill in what an earlier, shorter request didn't say.
            manifest.request.comic_id = manifest.request.comic_id.take().or(request.comic_id);
            manifest.request.chapter_id = manifest.request.chapter_id.take().or(request.chapter_id);
            manifest.request.title = manifest.request.title.take().or(request.title);
        }
        download.save_manifest();
        lock(&download.live).plugin = Some((endpoint, config));
        let state = lock(&download.live).state;
        if matches!(state, DownloadState::Paused | DownloadState::Failed | DownloadState::WaitingForWifi) {
            self.run(&download);
        }
        download.status()
    }

    fn run(self: &Arc<Self>, download: &Arc<Download>) {
        let run = {
            let mut live = lock(&download.live);
            live.run += 1;
            live.state = DownloadState::Starting;
            live.error = None;
            if let Some(active) = live.active.take() {
                active.stop();
            }
            live.pages = None;
            live.primary = None;
            live.run
        };
        download.changed.notify_all();
        let (manager, download) = (Arc::clone(self), Arc::clone(download));
        thread::spawn(move || manager.work(&download, run));
    }

    /// One run: ask the plugin, open the first place that works, then follow it to the end.
    fn work(&self, download: &Arc<Download>, run: u64) {
        let plugin = lock(&download.live).plugin.clone();
        let Some((endpoint, config)) = plugin else {
            download.set_state(run, DownloadState::Failed, Some("Open the chapter again to start it".to_string()));
            return;
        };
        let chapter_site_id = lock(&download.manifest).request.chapter_site_id.clone();
        let reply = (self.fetch_files)(&endpoint, &chapter_site_id, config.as_deref());
        let locations = match reply.and_then(|reply| {
            parse_files_reply(&reply, self.allow_local).map_err(|error| error.to_string())
        }) {
            Ok(locations) => locations,
            Err(error) => {
                download.set_state(run, DownloadState::Failed, Some(error.chars().take(300).collect()));
                return;
            }
        };

        let allowed = torrents_allowed(self.torrent_network());
        let mut waiting_for_wifi = false;
        let mut last_error = None;
        let mut opened = None;
        for location in locations {
            if location.is_torrent() && !allowed {
                waiting_for_wifi = true;
                continue;
            }
            if lock(&download.live).run != run {
                return;
            }
            match self.open_location(download, &location) {
                Ok(found) => {
                    opened = Some(found);
                    break;
                }
                Err(error) => last_error = Some(error.to_string()),
            }
        }
        let Some((active, sources)) = opened else {
            let (state, error) = if waiting_for_wifi && last_error.is_none() {
                (DownloadState::WaitingForWifi, None)
            } else {
                (DownloadState::Failed, last_error.or(Some("No file for this chapter could be downloaded".to_string())))
            };
            download.set_state(run, state, error);
            return;
        };

        let primary = sources.first().map(|(name, source, _)| (Arc::clone(source), name.clone()));
        let paths: Vec<PathBuf> = sources.iter().map(|(_, _, path)| path.clone()).collect();
        {
            let mut live = lock(&download.live);
            if live.run != run {
                active.stop();
                return;
            }
            live.active = Some(active);
            live.primary = primary;
            live.state = DownloadState::Downloading;
        }
        download.changed.notify_all();

        // Pages need the file's index: for a ZIP that's its end, fetched first.
        let pages = if sources.len() == 1 {
            open_pages(Arc::clone(&sources[0].1), &download.dir)
        } else {
            Ok(Box::new(ImagePages::new(sources.iter().map(|(name, source, _)| (name.clone(), Arc::clone(source))).collect()))
                as Box<dyn PageSet>)
        };
        match pages {
            Ok(pages) => {
                let mut live = lock(&download.live);
                if live.run == run {
                    live.pages = Some(Arc::from(pages));
                }
            }
            Err(PagesError::Transfer(TransferError::Stopped)) => return,
            Err(error) => {
                if let Some(active) = lock(&download.live).active.take() {
                    active.stop();
                }
                download.set_state(run, DownloadState::Failed, Some(error.to_string()));
                return;
            }
        }
        download.changed.notify_all();

        loop {
            thread::sleep(Duration::from_millis(500));
            let mut live = lock(&download.live);
            if live.run != run {
                return;
            }
            let torrent = matches!(live.active, Some(Active::Torrent(_)));
            if torrent && !torrents_allowed(self.torrent_network()) {
                if let Some(active) = live.active.take() {
                    active.stop();
                }
                live.state = DownloadState::WaitingForWifi;
                drop(live);
                download.changed.notify_all();
                return;
            }
            if live.active.as_ref().is_some_and(|active| active.progress().complete) {
                live.state = DownloadState::Complete;
                if let Some(Active::Torrent(transfer)) = live.active.take() {
                    // Paused already, never seeded; the files stay.
                    transfer.forget();
                }
                drop(live);
                lock(&download.manifest).complete_files = paths;
                download.save_manifest();
                download.changed.notify_all();
                return;
            }
        }
    }

    fn torrent_engine(&self) -> Result<Arc<TorrentEngine>, TransferError> {
        let mut engine = lock(&self.torrents);
        if let Some(engine) = &*engine {
            return Ok(Arc::clone(engine));
        }
        let started = Arc::new(TorrentEngine::start(&self.root.join("torrents"), self.allow_local)?);
        *engine = Some(Arc::clone(&started));
        Ok(started)
    }

    /// Opens a place: what to stop it with, and its files as (name, bytes, path on disk).
    #[allow(clippy::type_complexity)]
    fn open_location(
        &self,
        download: &Download,
        location: &FileLocation,
    ) -> Result<(Active, Vec<(String, Arc<dyn ByteSource>, PathBuf)>), TransferError> {
        let http_options = HttpSourceOptions { allow_local: self.allow_local, ..Default::default() };
        match location {
            FileLocation::Http { url } => {
                let path = download.dir.join("file");
                let source = HttpSource::open(url, &path, http_options)?;
                let name = url.rsplit('/').next().unwrap_or("file").split(['?', '#']).next().unwrap_or("file").to_string();
                lock(&download.manifest).torrent_folder = None;
                let bytes: Arc<dyn ByteSource> = source.clone();
                Ok((Active::Http(source), vec![(name, bytes, path)]))
            }
            FileLocation::Magnet { paths, .. } | FileLocation::TorrentFile { paths, .. } => {
                let torrent = match location {
                    FileLocation::Magnet { link, .. } => TorrentLocation::Magnet(link.clone()),
                    FileLocation::TorrentFile { url, .. } => {
                        let options = HttpSourceOptions { max_bytes: MAX_TORRENT_FILE_BYTES, ..http_options };
                        let path = download.dir.join("download.torrent");
                        let source = HttpSource::open(url, &path, options)?;
                        let mut bytes = vec![0; source.len() as usize];
                        source.read_at(0, &mut bytes)?;
                        let _ = fs::remove_file(&path);
                        TorrentLocation::File(bytes)
                    }
                    FileLocation::Http { .. } => unreachable!("matched above"),
                };
                let transfer = self.torrent_engine()?.open(torrent, paths.as_deref(), TorrentOptions::default())?;
                lock(&download.manifest).torrent_folder = Some(transfer.folder().to_path_buf());
                let mut files = Vec::new();
                for file in transfer.files().iter().filter(|file| file.selected) {
                    let source: Arc<dyn ByteSource> = Arc::new(transfer.file(file.index)?);
                    files.push((file.path.clone(), source, transfer.folder().join(&file.path)));
                }
                Ok((Active::Torrent(transfer), files))
            }
        }
    }

    pub fn pause(&self, id: &str) -> Option<DownloadStatus> {
        let download = self.get(id)?;
        {
            let mut live = lock(&download.live);
            if live.state == DownloadState::Complete {
                return Some(download.status());
            }
            live.run += 1;
            if let Some(active) = live.active.take() {
                active.stop();
            }
            live.pages = None;
            live.primary = None;
            live.state = DownloadState::Paused;
        }
        download.changed.notify_all();
        Some(download.status())
    }

    /// Stops a download and deletes what it wrote.
    pub fn remove(&self, id: &str) -> bool {
        let Some(download) = lock(&self.downloads).remove(id) else { return false };
        let torrent_folder = {
            let mut live = lock(&download.live);
            live.run += 1;
            match live.active.take() {
                Some(Active::Torrent(transfer)) => transfer.forget(),
                Some(active) => active.stop(),
                None => {}
            }
            live.pages = None;
            live.primary = None;
            lock(&download.manifest).torrent_folder.clone()
        };
        download.changed.notify_all();
        self.delete_files(&download.dir, torrent_folder.as_deref());
        true
    }

    fn delete_files(&self, dir: &Path, torrent_folder: Option<&Path>) {
        // Only ever inside the downloads folder.
        for path in [Some(dir), torrent_folder].into_iter().flatten() {
            if path.starts_with(&self.root) && path != self.root {
                let _ = fs::remove_dir_all(path);
            }
        }
    }

    /// Starts again the downloads waiting for Wi-Fi, once torrents are allowed.
    fn wake_waiting(self: &Arc<Self>) {
        if !torrents_allowed(self.torrent_network()) {
            return;
        }
        let waiting: Vec<_> = lock(&self.downloads)
            .values()
            .filter(|download| lock(&download.live).state == DownloadState::WaitingForWifi)
            .cloned()
            .collect();
        for download in waiting {
            self.run(&download);
        }
    }

    /// The pages of a download, waiting up to `wait` for them to be known.
    pub fn pages(&self, id: &str, wait: Duration) -> Result<Arc<dyn PageSet>, PagesError> {
        let download = self.get(id).ok_or_else(|| PagesError::Damaged("No such download".to_string()))?;
        let deadline = Instant::now() + wait;
        let mut live = lock(&download.live);
        loop {
            if let Some(pages) = &live.pages {
                return Ok(Arc::clone(pages));
            }
            match live.state {
                DownloadState::Complete => {
                    let files = lock(&download.manifest).complete_files.clone();
                    let pages = pages_from_files(&files, &download.dir)?;
                    live.pages = Some(Arc::clone(&pages));
                    return Ok(pages);
                }
                DownloadState::Failed => {
                    return Err(PagesError::Damaged(live.error.clone().unwrap_or_else(|| "The download failed".to_string())))
                }
                DownloadState::Paused | DownloadState::WaitingForWifi => {
                    return Err(PagesError::Transfer(TransferError::Stopped))
                }
                DownloadState::Starting | DownloadState::Downloading => {}
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(PagesError::Transfer(TransferError::Failed("The file is still on its way".to_string())));
            }
            live = download.changed.wait_timeout(live, left.min(Duration::from_millis(500))).unwrap_or_else(|p| p.into_inner()).0;
        }
    }

    /// The download's file, for byte-range reads (a player, later). Loose images have none.
    pub fn file(&self, id: &str) -> Option<(Arc<dyn ByteSource>, String)> {
        let download = self.get(id)?;
        let live = lock(&download.live);
        if let Some(primary) = &live.primary {
            return Some(primary.clone());
        }
        let files = lock(&download.manifest).complete_files.clone();
        if live.state != DownloadState::Complete || files.len() != 1 {
            return None;
        }
        let source: Arc<dyn ByteSource> = Arc::new(FileSource::open(&files[0]).ok()?);
        let name = files[0].file_name()?.to_string_lossy().into_owned();
        Some((source, name))
    }
}

fn pages_from_files(files: &[PathBuf], dir: &Path) -> Result<Arc<dyn PageSet>, PagesError> {
    let mut sources = Vec::new();
    for path in files {
        let source: Arc<dyn ByteSource> = Arc::new(FileSource::open(path)?);
        sources.push((path.to_string_lossy().into_owned(), source));
    }
    match sources.len() {
        0 => Err(PagesError::Damaged("The download has no files".to_string())),
        1 => Ok(Arc::from(open_pages(sources.remove(0).1, dir)?)),
        _ => Ok(Arc::new(ImagePages::new(sources))),
    }
}

#[cfg(test)]
mod tests;
