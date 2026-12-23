//! Files from a torrent (a magnet link or a .torrent file), read while they download.
//!
//! Reads ask for their pieces first, so any part of a file can be read early. The app uploads to
//! the peers it downloads from only while it downloads: a finished torrent is paused, never
//! seeded. It never listens for incoming connections (no open port, no UPnP) and never uses the
//! local network: peers on local or private addresses are blocked, local service discovery is
//! off, and trackers that point at local hosts are dropped before the torrent starts.

use std::{
    io::SeekFrom,
    net::{SocketAddr, ToSocketAddrs},
    path::{Component, Path, PathBuf},
    sync::Arc,
    thread,
    time::Duration,
};

use librqbit::{
    dht::Id20, AddTorrent, AddTorrentOptions, AddTorrentResponse, DhtSessionConfig, Magnet,
    ManagedTorrent, Session, SessionOptions,
};

type ManagedTorrentHandle = Arc<ManagedTorrent>;
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt},
    runtime::Runtime,
    sync::watch,
};

use super::source::{ByteSource, Progress, TransferError};
use crate::plugins::{is_local_host_name, is_public_ip};

const MAX_TORRENT_FILE_BYTES: usize = 8 * 1024 * 1024;
const MAX_FILES: usize = 20_000;
const MAX_TRACKERS: usize = 30;
const PEER_LIMIT: usize = 60;
/// IPv4 ranges that aren't the public internet (the same as `is_public_ip`).
const LOCAL_V4: &[(&str, &str)] = &[
    ("0.0.0.0", "0.255.255.255"),
    ("10.0.0.0", "10.255.255.255"),
    ("100.64.0.0", "100.127.255.255"),
    ("127.0.0.0", "127.255.255.255"),
    ("169.254.0.0", "169.254.255.255"),
    ("172.16.0.0", "172.31.255.255"),
    ("192.0.0.0", "192.0.0.255"),
    ("192.0.2.0", "192.0.2.255"),
    ("192.168.0.0", "192.168.255.255"),
    ("198.18.0.0", "198.19.255.255"),
    ("198.51.100.0", "198.51.100.255"),
    ("203.0.113.0", "203.0.113.255"),
    ("224.0.0.0", "255.255.255.255"),
];
const LOCAL_V6: &[(&str, &str)] = &[
    ("::", "::1"),
    ("::2", "::ffff:ffff"),
    ("2001:db8::", "2001:db8:ffff:ffff:ffff:ffff:ffff:ffff"),
    ("fc00::", "fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"),
    ("fe80::", "feff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"),
    ("ff00::", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"),
];

/// The block list librqbit reads (`name:start-end` lines), with each IPv4 range also as
/// IPv4-mapped and NAT64 IPv6, so a local address can't come back in IPv6 form.
fn local_ranges() -> String {
    let mut out = String::new();
    for (start, end) in LOCAL_V4 {
        out.push_str(&format!("local:{start}-{end}\n"));
        out.push_str(&format!("local:::ffff:{start}-::ffff:{end}\n"));
        out.push_str(&format!("local:64:ff9b::{start}-64:ff9b::{end}\n"));
    }
    for (start, end) in LOCAL_V6 {
        out.push_str(&format!("local:{start}-{end}\n"));
    }
    out
}

fn failed(reason: impl std::fmt::Display) -> TransferError {
    TransferError::Failed(reason.to_string())
}

#[derive(Debug, Clone)]
pub struct TorrentOptions {
    /// The files read, together, may be at most this big.
    pub max_bytes: u64,
    /// Peers to try besides the ones found (tests; a plugin's own seeds later).
    pub peers: Vec<SocketAddr>,
}

impl Default for TorrentOptions {
    fn default() -> Self {
        Self { max_bytes: 4 * 1024 * 1024 * 1024, peers: Vec::new() }
    }
}

pub enum TorrentLocation {
    Magnet(String),
    /// A .torrent file's bytes (fetched by the caller, through the https rules).
    File(Vec<u8>),
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TorrentFileInfo {
    pub index: usize,
    /// Path inside the torrent, `/`-separated, without the torrent's own name.
    pub path: String,
    pub len: u64,
    pub selected: bool,
}

/// One torrent session for the whole app, with its own small runtime.
pub struct TorrentEngine {
    runtime: Runtime,
    session: Arc<Session>,
    dir: PathBuf,
    allow_local: bool,
}

impl TorrentEngine {
    /// `dir` holds the downloads (and the block list). `allow_local` is for tests and debug builds
    /// only: it lifts the local-address rules, and turns off DHT so tests stay offline.
    pub fn start(dir: &Path, allow_local: bool) -> Result<Self, TransferError> {
        std::fs::create_dir_all(dir).map_err(failed)?;
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("torrents")
            .enable_all()
            .build()
            .map_err(failed)?;
        let blocklist_url = if allow_local {
            None
        } else {
            let path = dir.join("local-ranges.txt");
            std::fs::write(&path, local_ranges()).map_err(failed)?;
            Some(url_of_file(&path)?)
        };
        let options = SessionOptions {
            dht: (!allow_local).then(|| DhtSessionConfig { bootstrap_addrs: None, port: None, persistence: None }),
            listen: None,
            fastresume: false,
            persistence: None,
            blocklist_url,
            disable_local_service_discovery: true,
            peer_limit: Some(PEER_LIMIT),
            client_name_and_version: Some(format!("ComicUniverse {}", env!("CARGO_PKG_VERSION"))),
            ..Default::default()
        };
        let session = runtime
            .block_on(Session::new_with_opts(dir.to_path_buf(), options))
            .map_err(|error| failed(format!("Torrents couldn't start ({error:#})")))?;
        Ok(Self { runtime, session, dir: dir.to_path_buf(), allow_local })
    }

    /// Starts a torrent, downloading only the files at `select` (paths inside it, without the
    /// torrent's name, as [`TorrentFileInfo::path`]), or all of
    /// them. Refuses torrents with unsafe paths or too much to download.
    pub fn open(
        &self,
        location: TorrentLocation,
        select: Option<&[String]>,
        options: TorrentOptions,
    ) -> Result<Arc<TorrentTransfer>, TransferError> {
        let (info, trackers, mut peers) = match location {
            TorrentLocation::File(bytes) => {
                if bytes.len() > MAX_TORRENT_FILE_BYTES {
                    return Err(TransferError::Rejected("This torrent file is too big".to_string()));
                }
                let torrent = librqbit::torrent_from_bytes(&bytes)
                    .map_err(|_| TransferError::Rejected("This isn't a torrent file".to_string()))?;
                let trackers = torrent
                    .iter_announce()
                    .filter_map(|tracker| std::str::from_utf8(tracker.as_ref()).ok().map(str::to_string))
                    .collect::<Vec<_>>();
                (torrent.info.raw_bytes.as_ref().to_vec(), trackers, Vec::new())
            }
            TorrentLocation::Magnet(link) => self.resolve_magnet(&link)?,
        };
        peers.extend(options.peers.iter().copied());
        let peers = peers
            .into_iter()
            .filter(|peer| self.allow_local || is_public_ip(peer.ip()))
            .collect::<Vec<_>>();
        let trackers = public_trackers(trackers, self.allow_local);
        let torrent = torrent_with_trackers(&info, &trackers);

        // Read the file list before downloading anything.
        let listed = self.add(AddTorrent::TorrentFileBytes(torrent.clone().into()), AddTorrentOptions {
            list_only: true,
            ..Default::default()
        })?;
        let AddTorrentResponse::ListOnly(listed) = listed else {
            return Err(failed("The torrent couldn't be read"));
        };
        let files = list_files(&listed.info)?;
        let chosen: Vec<usize> = match select {
            None => files.iter().map(|file| file.index).collect(),
            Some(paths) => {
                let chosen = files
                    .iter()
                    .filter(|file| paths.iter().any(|path| path.trim_matches('/') == file.path))
                    .map(|file| file.index)
                    .collect::<Vec<_>>();
                if chosen.len() != paths.len() {
                    return Err(TransferError::Rejected("The torrent doesn't have the files asked for".to_string()));
                }
                chosen
            }
        };
        let total: u64 = chosen.iter().map(|&index| files[index].len).sum();
        if chosen.is_empty() || total > options.max_bytes {
            return Err(TransferError::Rejected("There's too much to download in this torrent".to_string()));
        }
        let files = files
            .into_iter()
            .map(|file| TorrentFileInfo { selected: chosen.contains(&file.index), ..file })
            .collect::<Vec<_>>();

        let folder = self.dir.join(listed.info_hash.as_string());
        let added = self.add(AddTorrent::TorrentFileBytes(torrent.into()), AddTorrentOptions {
            only_files: Some(chosen),
            overwrite: true,
            output_folder: Some(folder.to_string_lossy().into_owned()),
            initial_peers: (!peers.is_empty()).then_some(peers),
            ..Default::default()
        })?;
        let handle = match added {
            AddTorrentResponse::Added(_, handle) | AddTorrentResponse::AlreadyManaged(_, handle) => handle,
            AddTorrentResponse::ListOnly(_) => return Err(failed("The torrent didn't start")),
        };

        let (stop, stopped) = watch::channel(false);
        let transfer = Arc::new(TorrentTransfer {
            runtime: self.runtime.handle().clone(),
            session: Arc::clone(&self.session),
            handle,
            files,
            folder,
            stop,
            stopped,
        });
        transfer.pause_when_done();
        Ok(transfer)
    }

    fn add(&self, add: AddTorrent<'_>, options: AddTorrentOptions) -> Result<AddTorrentResponse, TransferError> {
        self.runtime
            .block_on(async {
                tokio::time::timeout(Duration::from_secs(90), self.session.add_torrent(add, Some(options))).await
            })
            .map_err(|_| failed("The torrent's details didn't arrive in time"))?
            .map_err(|error| failed(format!("The torrent couldn't start ({error:#})")))
    }

    /// The torrent's info from its peers, through the magnet's public trackers and the DHT.
    fn resolve_magnet(&self, link: &str) -> Result<(Vec<u8>, Vec<String>, Vec<SocketAddr>), TransferError> {
        let link = link.trim();
        if link.len() > 8192 || !link.starts_with("magnet:?") {
            return Err(TransferError::Rejected("This isn't a magnet link".to_string()));
        }
        let magnet = Magnet::parse(link).map_err(|_| TransferError::Rejected("This isn't a magnet link".to_string()))?;
        let info_hash: Id20 = magnet
            .as_id20()
            .ok_or_else(|| TransferError::Rejected("This magnet link has no BitTorrent v1 hash".to_string()))?;
        let trackers = public_trackers(magnet.trackers.clone(), self.allow_local);
        let clean = Magnet::from_id20(info_hash, trackers.clone(), None).to_string();
        let listed = self.add(AddTorrent::Url(clean.into()), AddTorrentOptions {
            list_only: true,
            ..Default::default()
        })?;
        let AddTorrentResponse::ListOnly(listed) = listed else {
            return Err(failed("The torrent's details didn't arrive"));
        };
        let torrent = librqbit::torrent_from_bytes(&listed.torrent_bytes)
            .map_err(|_| failed("The torrent's details were damaged"))?;
        Ok((torrent.info.raw_bytes.as_ref().to_vec(), trackers, listed.seen_peers))
    }
}

fn url_of_file(path: &Path) -> Result<String, TransferError> {
    let absolute = path.canonicalize().map_err(failed)?;
    let text = absolute.to_string_lossy().replace('\\', "/");
    let text = if text.starts_with('/') { text } else { format!("/{text}") };
    Ok(format!("file://{}", text.replace(' ', "%20")))
}

/// Trackers on the public internet: http(s) or udp, a host that isn't local and that resolves
/// only to public addresses. (librqbit resolves again when it announces; this keeps torrents
/// from pointing it at the local network by name.)
fn public_trackers(trackers: Vec<String>, allow_local: bool) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let candidates = trackers
        .into_iter()
        .map(|tracker| tracker.trim().to_string())
        .filter(|tracker| tracker.len() <= 500 && seen.insert(tracker.clone()))
        .filter_map(|tracker| {
            let parsed = url::Url::parse(&tracker).ok()?;
            let port = parsed.port_or_known_default().or((parsed.scheme() == "udp").then_some(80))?;
            let host = parsed.host_str()?.to_string();
            let scheme_ok = matches!(parsed.scheme(), "http" | "https" | "udp");
            (scheme_ok && parsed.username().is_empty() && parsed.password().is_none())
                .then_some((tracker, host, port))
        })
        .take(MAX_TRACKERS)
        .collect::<Vec<_>>();
    if allow_local {
        return candidates.into_iter().map(|(tracker, _, _)| tracker).collect();
    }
    let checks = candidates
        .into_iter()
        .filter(|(_, host, _)| !is_local_host_name(host))
        .map(|(tracker, host, port)| {
            thread::spawn(move || {
                let addresses = (host.trim_start_matches('[').trim_end_matches(']'), port)
                    .to_socket_addrs()
                    .map(|found| found.collect::<Vec<_>>())
                    .unwrap_or_default();
                (!addresses.is_empty() && addresses.iter().all(|address| is_public_ip(address.ip())))
                    .then_some(tracker)
            })
        })
        .collect::<Vec<_>>();
    checks.into_iter().filter_map(|check| check.join().ok().flatten()).collect()
}

fn bencode_bytes(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend(bytes.len().to_string().as_bytes());
    out.push(b':');
    out.extend(bytes);
}

/// A .torrent with only `info` and the trackers we kept, so nothing else in the original
/// (web seeds, its own tracker list) is used.
fn torrent_with_trackers(info: &[u8], trackers: &[String]) -> Vec<u8> {
    let mut out = b"d".to_vec();
    if !trackers.is_empty() {
        bencode_bytes(&mut out, b"announce-list");
        out.push(b'l');
        for tracker in trackers {
            out.push(b'l');
            bencode_bytes(&mut out, tracker.as_bytes());
            out.push(b'e');
        }
        out.push(b'e');
    }
    bencode_bytes(&mut out, b"info");
    out.extend(info);
    out.push(b'e');
    out
}

/// The torrent's files, refusing paths that could leave the download folder.
fn list_files(
    info: &librqbit::ValidatedTorrentMetaV1Info<librqbit::ByteBufOwned>,
) -> Result<Vec<TorrentFileInfo>, TransferError> {
    let unsafe_path = || TransferError::Rejected("The torrent has files with unsafe names".to_string());
    let mut files = Vec::new();
    for (index, details) in info.iter_file_details().enumerate() {
        if index >= MAX_FILES {
            return Err(TransferError::Rejected("The torrent has too many files".to_string()));
        }
        let path = details.filename.to_pathbuf();
        let mut parts = Vec::new();
        for component in path.components() {
            match component {
                Component::Normal(part) => parts.push(part.to_str().ok_or_else(unsafe_path)?.to_string()),
                _ => return Err(unsafe_path()),
            }
        }
        if parts.is_empty() || parts.iter().any(|part| part.contains(['\\', ':', '\0'])) {
            return Err(unsafe_path());
        }
        files.push(TorrentFileInfo { index, path: parts.join("/"), len: details.len, selected: false });
    }
    Ok(files)
}

pub struct TorrentTransfer {
    runtime: tokio::runtime::Handle,
    session: Arc<Session>,
    handle: ManagedTorrentHandle,
    files: Vec<TorrentFileInfo>,
    folder: PathBuf,
    stop: watch::Sender<bool>,
    stopped: watch::Receiver<bool>,
}

impl TorrentTransfer {
    pub fn files(&self) -> &[TorrentFileInfo] {
        &self.files
    }

    /// Where the torrent's files are written, under their paths.
    pub fn folder(&self) -> &Path {
        &self.folder
    }

    /// A file to read; only files picked when the torrent was opened.
    pub fn file(self: &Arc<Self>, index: usize) -> Result<TorrentFileSource, TransferError> {
        let info = self.files.get(index).filter(|file| file.selected).ok_or_else(|| {
            TransferError::Rejected("That file isn't part of this download".to_string())
        })?;
        Ok(TorrentFileSource { transfer: Arc::clone(self), index, len: info.len })
    }

    /// Everything picked, together.
    pub fn progress(&self) -> Progress {
        let stats = self.handle.stats();
        let (downloaded, total) = self.files.iter().filter(|file| file.selected).fold((0, 0), |(done, all), file| {
            (done + stats.file_progress.get(file.index).copied().unwrap_or(0).min(file.len), all + file.len)
        });
        Progress { downloaded, total, complete: downloaded == total }
    }

    /// Pauses the torrent and wakes reads waiting for it.
    pub fn stop(&self) {
        let _ = self.stop.send(true);
        let (session, handle) = (Arc::clone(&self.session), self.handle.clone());
        self.runtime.spawn(async move {
            let _ = session.pause(&handle).await;
        });
    }

    /// Removes the torrent from the session, keeping its files.
    pub fn forget(&self) {
        self.stop();
        let (session, hash) = (Arc::clone(&self.session), self.handle.info_hash());
        self.runtime.spawn(async move {
            let _ = session.delete(hash.into(), false).await;
        });
    }

    /// Once everything picked is here, stop: no seeding afterwards.
    fn pause_when_done(self: &Arc<Self>) {
        let transfer = Arc::downgrade(self);
        let mut stopped = self.stopped.clone();
        self.runtime.spawn(async move {
            loop {
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(1)) => {}
                    _ = stopped.changed() => return,
                }
                let Some(transfer) = transfer.upgrade() else { return };
                if transfer.handle.stats().finished {
                    let _ = transfer.session.pause(&transfer.handle).await;
                    return;
                }
            }
        });
    }
}

impl Drop for TorrentTransfer {
    fn drop(&mut self) {
        let _ = self.stop.send(true);
    }
}

pub struct TorrentFileSource {
    transfer: Arc<TorrentTransfer>,
    index: usize,
    len: u64,
}

impl ByteSource for TorrentFileSource {
    fn len(&self) -> u64 {
        self.len
    }

    fn read_at(&self, offset: u64, buf: &mut [u8]) -> Result<usize, TransferError> {
        if offset >= self.len || buf.is_empty() {
            return Ok(0);
        }
        let want = ((self.len - offset) as usize).min(buf.len());
        let mut stopped = self.transfer.stopped.clone();
        if *stopped.borrow() && !self.progress_of_file_complete() {
            return Err(TransferError::Stopped);
        }
        let handle = self.transfer.handle.clone();
        let index = self.index;
        self.transfer.runtime.block_on(async move {
            let read = async {
                let mut stream = handle.stream(index).await?;
                stream.seek(SeekFrom::Start(offset)).await?;
                let mut done = 0;
                while done < want {
                    let read = stream.read(&mut buf[done..want]).await?;
                    if read == 0 {
                        break;
                    }
                    done += read;
                }
                anyhow::Ok(done)
            };
            tokio::select! {
                result = read => result.map_err(|error| failed(format!("The download was interrupted ({error:#})"))),
                _ = async { while !*stopped.borrow_and_update() { if stopped.changed().await.is_err() { break } } } => Err(TransferError::Stopped),
            }
        })
    }

    fn progress(&self) -> Progress {
        let stats = self.transfer.handle.stats();
        let downloaded = stats.file_progress.get(self.index).copied().unwrap_or(0).min(self.len);
        Progress { downloaded, total: self.len, complete: downloaded == self.len }
    }
}

impl TorrentFileSource {
    fn progress_of_file_complete(&self) -> bool {
        self.progress().complete
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use librqbit::{CreateTorrentOptions, ListenerOptions};

    fn data(len: usize) -> Vec<u8> {
        (0..len).map(|index| (index * 13 % 253) as u8).collect()
    }

    struct Seeder {
        _runtime: Runtime,
        address: SocketAddr,
        torrent: Vec<u8>,
        _dir: PathBuf,
    }

    /// A local peer with `files` (path, bytes) in one torrent.
    fn seeder(name: &str, files: &[(&str, Vec<u8>)]) -> Seeder {
        let dir = std::env::temp_dir().join(format!("cu-seed-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let root = dir.join("pack");
        for (path, bytes) in files {
            let path = root.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, bytes).unwrap();
        }
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let (address, torrent) = runtime.block_on(async {
            let session = Session::new_with_opts(dir.clone(), SessionOptions {
                dht: None,
                persistence: None,
                fastresume: false,
                disable_local_service_discovery: true,
                listen: Some(ListenerOptions { listen_addr: "127.0.0.1:0".parse().unwrap(), ..Default::default() }),
                ..Default::default()
            })
            .await
            .unwrap();
            let spawner = librqbit::spawn_utils::BlockingSpawner::new(2);
            let created = librqbit::create_torrent(
                &root,
                CreateTorrentOptions { name: Some("pack"), trackers: vec![], piece_length: Some(16 * 1024) },
                &spawner,
            )
            .await
            .unwrap();
            let torrent = created.as_bytes().unwrap().to_vec();
            session
                .add_torrent(AddTorrent::TorrentFileBytes(torrent.clone().into()), Some(AddTorrentOptions {
                    overwrite: true,
                    // With an explicit folder the files sit right in it, not under the name.
                    output_folder: Some(root.to_string_lossy().into_owned()),
                    ..Default::default()
                }))
                .await
                .unwrap();
            let address = session.listen_addr().unwrap();
            std::mem::forget(session);
            (address, torrent)
        });
        Seeder { _runtime: runtime, address, torrent, _dir: dir }
    }

    fn engine(name: &str) -> (TorrentEngine, PathBuf) {
        let dir = std::env::temp_dir().join(format!("cu-leech-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        (TorrentEngine::start(&dir, true).unwrap(), dir)
    }

    #[test]
    fn a_file_reads_while_it_downloads_then_the_torrent_stops() {
        let big = data(3 * 1024 * 1024);
        let seed = seeder("read", &[("chapter-1.cbz", big.clone()), ("chapter-2.cbz", data(200_000))]);
        let (engine, dir) = engine("read");
        let options = TorrentOptions { peers: vec![seed.address], ..Default::default() };
        let picked = ["chapter-1.cbz".to_string()];
        let transfer = engine.open(TorrentLocation::File(seed.torrent.clone()), Some(&picked), options).unwrap();
        let files = transfer.files();
        assert_eq!(files.len(), 2);
        assert!(files.iter().any(|file| file.path == "chapter-1.cbz" && file.selected));
        assert!(files.iter().any(|file| file.path == "chapter-2.cbz" && !file.selected));

        let index = files.iter().position(|file| file.selected).unwrap();
        let source = transfer.file(index).unwrap();
        let mut tail = vec![0; 4096];
        assert_eq!(source.read_at(big.len() as u64 - 4096, &mut tail).unwrap(), 4096);
        assert_eq!(tail, big[big.len() - 4096..]);
        let mut middle = vec![0; 50_000];
        source.read_at(1_500_000, &mut middle).unwrap();
        assert_eq!(middle, big[1_500_000..1_550_000]);

        let other = files.iter().position(|file| !file.selected).unwrap();
        assert!(matches!(transfer.file(other), Err(TransferError::Rejected(_))));

        for _ in 0..300 {
            if transfer.progress().complete && transfer.handle.is_paused() {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(transfer.progress().complete, "{:?}", transfer.progress());
        assert!(transfer.handle.is_paused(), "a finished torrent is paused, not seeded");
        let written = std::fs::read(transfer.folder().join("chapter-1.cbz")).unwrap();
        assert_eq!(written, big);
        // The file not picked wasn't downloaded (at most the piece it shares with the other).
        let unpicked = transfer.handle.stats().file_progress[other];
        assert!(unpicked <= 16 * 1024, "{unpicked} bytes of the file not picked");
        // A finished file still reads after the pause.
        let mut start = vec![0; 100];
        source.read_at(0, &mut start).unwrap();
        assert_eq!(start, big[..100]);
        drop(engine);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn missing_files_and_big_downloads_are_refused() {
        let seed = seeder("refuse", &[("a.cbz", data(100_000))]);
        let (engine, dir) = engine("refuse");
        let missing = ["b.cbz".to_string()];
        assert!(matches!(
            engine.open(TorrentLocation::File(seed.torrent.clone()), Some(&missing), TorrentOptions::default()),
            Err(TransferError::Rejected(_))
        ));
        let small = TorrentOptions { max_bytes: 50_000, ..Default::default() };
        assert!(matches!(
            engine.open(TorrentLocation::File(seed.torrent.clone()), None, small),
            Err(TransferError::Rejected(_))
        ));
        assert!(matches!(
            engine.open(TorrentLocation::File(b"not a torrent".to_vec()), None, TorrentOptions::default()),
            Err(TransferError::Rejected(_))
        ));
        assert!(matches!(
            engine.open(TorrentLocation::Magnet("https://example.com".into()), None, TorrentOptions::default()),
            Err(TransferError::Rejected(_))
        ));
        drop(engine);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn local_trackers_are_dropped() {
        let kept = public_trackers(
            vec![
                "udp://localhost:6969/announce".into(),
                "http://192.168.0.1/announce".into(),
                "http://10.0.0.8:80/announce".into(),
                "http://router.lan/announce".into(),
                "http://user:pw@tracker.example.org/announce".into(),
                "ws://tracker.example.org".into(),
                "http://[::1]:80/announce".into(),
            ],
            false,
        );
        assert!(kept.is_empty(), "{kept:?}");
    }

    #[test]
    fn the_rebuilt_torrent_keeps_its_hash() {
        let seed = seeder("hash", &[("a.cbz", data(40_000))]);
        let original = librqbit::torrent_from_bytes(&seed.torrent).unwrap();
        let rebuilt_bytes = torrent_with_trackers(original.info.raw_bytes.as_ref(), &["udp://tracker.example.org:1337".into()]);
        let rebuilt = librqbit::torrent_from_bytes(&rebuilt_bytes).unwrap();
        assert_eq!(rebuilt.info_hash, original.info_hash);
        let trackers: Vec<_> = rebuilt.iter_announce().map(|t| std::str::from_utf8(t.as_ref()).unwrap().to_string()).collect();
        assert_eq!(trackers, ["udp://tracker.example.org:1337"]);
    }

    #[test]
    fn the_local_ranges_cover_what_plugins_refuse() {
        let ranges = local_ranges();
        let parsed: Vec<(std::net::IpAddr, std::net::IpAddr)> = ranges
            .lines()
            .map(|line| {
                let range = line.strip_prefix("local:").unwrap();
                let (start, end) = range.split_once('-').unwrap();
                (start.parse().unwrap(), end.parse().unwrap())
            })
            .collect();
        for (start, end) in &parsed {
            assert!(!is_public_ip(*start) && !is_public_ip(*end), "{start}-{end}");
        }
        let blocked = |ip: std::net::IpAddr| {
            parsed.iter().any(|(start, end)| match (ip, start, end) {
                (std::net::IpAddr::V4(ip), std::net::IpAddr::V4(a), std::net::IpAddr::V4(b)) => *a <= ip && ip <= *b,
                (std::net::IpAddr::V6(ip), std::net::IpAddr::V6(a), std::net::IpAddr::V6(b)) => *a <= ip && ip <= *b,
                _ => false,
            })
        };
        for ip in ["127.0.0.1", "192.168.1.1", "10.2.3.4", "::1", "::ffff:192.168.0.1", "64:ff9b::7f00:1", "fd00::1", "fe80::1", "169.254.169.254"] {
            assert!(blocked(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8", "1.1.1.1"] {
            assert!(!blocked(ip.parse().unwrap()), "{ip}");
        }
    }
}
