//! A file on an https server, read by byte ranges into a partial file on disk. Debrid services
//! hand out links like these.
//!
//! Reads fetch their own chunks first. Behind them, workers fill the rest in order from where the
//! last read was, so a reader (or, later, a player) that moves forward finds its next bytes
//! already here. A server that ignores ranges is read from start to end instead.

use std::{
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Condvar, Mutex,
    },
    thread,
    time::Duration,
};

use ureq::{
    config::Config, http::Uri, unversioned::transport::DefaultConnector, Agent, Body,
};

use super::source::{ByteSource, Progress, TransferError};
use crate::plugins::{is_local_host_name, PublicOnlyResolver};

const USER_AGENT: &str = concat!("comic-universe/", env!("CARGO_PKG_VERSION"));
const MAX_URL_CHARS: usize = 4096;

#[derive(Debug, Clone)]
pub struct HttpSourceOptions {
    /// Bigger files are refused before anything is downloaded.
    pub max_bytes: u64,
    pub chunk_bytes: u64,
    /// Chunks fetched at once in the background.
    pub workers: usize,
    /// Local and plain-http addresses (debug builds and tests only).
    pub allow_local: bool,
}

impl Default for HttpSourceOptions {
    fn default() -> Self {
        Self {
            max_bytes: 4 * 1024 * 1024 * 1024,
            chunk_bytes: 1024 * 1024,
            workers: 2,
            allow_local: cfg!(debug_assertions),
        }
    }
}

/// Only public https addresses, without logins in them.
pub fn check_download_url(raw: &str, allow_local: bool) -> Result<(), TransferError> {
    let reject = |reason: &str| Err(TransferError::Rejected(reason.to_string()));
    let raw = raw.trim();
    if raw.len() > MAX_URL_CHARS || raw.chars().any(|char| char.is_whitespace() || char.is_control()) {
        return reject("This download address isn't valid");
    }
    let Ok(uri) = raw.parse::<Uri>() else { return reject("This download address isn't valid") };
    match uri.scheme_str() {
        Some("https") => {}
        Some("http") if allow_local => {}
        _ => return reject("Downloads must use https"),
    }
    let Some(authority) = uri.authority() else { return reject("This download address has no host") };
    if authority.as_str().contains('@') {
        return reject("Download addresses can't carry a login");
    }
    if !allow_local && is_local_host_name(authority.host()) {
        return reject("Downloads from local addresses aren't allowed");
    }
    Ok(())
}

fn agent(allow_local: bool) -> Agent {
    let config: Config = Agent::config_builder()
        .user_agent(USER_AGENT)
        .https_only(!allow_local)
        // Debrid links usually redirect to a file server; every hop is checked by the resolver.
        .max_redirects(5)
        .http_status_as_error(false)
        // A proxy would be resolved instead of the server, skipping the public-IP check.
        .proxy(None)
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_recv_body(Some(Duration::from_secs(60)))
        .build();
    Agent::with_parts(config, DefaultConnector::new(), PublicOnlyResolver::new(allow_local))
}

struct State {
    have: Vec<bool>,
    in_flight: Vec<bool>,
    downloaded: u64,
    /// Where background fetching continues from: just after the last read.
    cursor: usize,
    /// Set when the file can't be finished (it changed on the server, or kept failing).
    failed: Option<TransferError>,
}

pub struct HttpSource {
    url: String,
    agent: Agent,
    len: u64,
    chunk: u64,
    /// ETag or Last-Modified: later ranges must come from the same file.
    validator: Option<String>,
    ranges: bool,
    file: Mutex<File>,
    #[cfg_attr(not(test), allow(dead_code))]
    path: PathBuf,
    state: Mutex<State>,
    changed: Condvar,
    stopped: AtomicBool,
}

fn content_range(response: &ureq::http::Response<Body>) -> Option<(u64, u64, u64)> {
    let value = response.headers().get("content-range")?.to_str().ok()?;
    let rest = value.trim().strip_prefix("bytes ")?;
    let (span, total) = rest.split_once('/')?;
    let (start, end) = span.split_once('-')?;
    Some((start.trim().parse().ok()?, end.trim().parse().ok()?, total.trim().parse().ok()?))
}

fn validator_of(response: &ureq::http::Response<Body>) -> Option<String> {
    let header = |name: &str| {
        response.headers().get(name).and_then(|value| value.to_str().ok()).map(str::to_string)
    };
    // A weak ETag can't be used with If-Range.
    header("etag").filter(|tag| !tag.starts_with("W/")).or_else(|| header("last-modified"))
}

fn failed(reason: impl Into<String>) -> TransferError {
    TransferError::Failed(reason.into())
}

impl HttpSource {
    /// Asks the server for the file's size and first chunk, and opens the partial file at
    /// `cache_path` (any previous one is replaced).
    pub fn open(url: &str, cache_path: &Path, options: HttpSourceOptions) -> Result<Arc<Self>, TransferError> {
        check_download_url(url, options.allow_local)?;
        let chunk = options.chunk_bytes.max(16 * 1024);
        let agent = agent(options.allow_local);
        let response = agent
            .get(url.trim())
            .header("Range", format!("bytes=0-{}", chunk - 1))
            .header("Accept-Encoding", "identity")
            .call()
            .map_err(|error| failed(format!("The download couldn't start ({error})")))?;
        let status = response.status().as_u16();
        let validator = validator_of(&response);

        let (len, ranges) = match status {
            206 => {
                let (start, _, total) = content_range(&response)
                    .ok_or_else(|| failed("The server sent part of the file without saying which"))?;
                if start != 0 {
                    return Err(failed("The server sent the wrong part of the file"));
                }
                (total, true)
            }
            200 => {
                let total = response
                    .headers()
                    .get("content-length")
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.trim().parse::<u64>().ok())
                    .ok_or_else(|| failed("The server doesn't say how big the file is"))?;
                (total, false)
            }
            _ => return Err(failed(format!("The server answered {status}"))),
        };
        if len == 0 {
            return Err(failed("The file is empty"));
        }
        if len > options.max_bytes {
            return Err(TransferError::Rejected("This file is too big".to_string()));
        }

        if let Some(parent) = cache_path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| failed(error.to_string()))?;
        }
        let file = OpenOptions::new()
            .create(true)
            .truncate(true)
            .read(true)
            .write(true)
            .open(cache_path)
            .map_err(|error| failed(error.to_string()))?;
        file.set_len(len).map_err(|error| failed(error.to_string()))?;

        let chunks = len.div_ceil(chunk) as usize;
        let source = Arc::new(Self {
            url: url.trim().to_string(),
            agent,
            len,
            chunk,
            validator,
            ranges,
            file: Mutex::new(file),
            path: cache_path.to_path_buf(),
            state: Mutex::new(State {
                have: vec![false; chunks],
                in_flight: vec![false; chunks],
                downloaded: 0,
                cursor: 0,
                failed: None,
            }),
            changed: Condvar::new(),
            stopped: AtomicBool::new(false),
        });

        if ranges {
            source.lock().in_flight[0] = true;
            let result = source.store_chunk(0, response.into_body());
            source.finish_fetch(0, result.is_ok());
            result?;
            for _ in 0..options.workers.max(1) {
                let worker = Arc::clone(&source);
                thread::spawn(move || worker.fill());
            }
        } else {
            for in_flight in source.lock().in_flight.iter_mut() {
                *in_flight = true;
            }
            let worker = Arc::clone(&source);
            thread::spawn(move || worker.read_whole(response.into_body()));
        }
        Ok(source)
    }

    /// The partial file (complete once [`Progress::complete`]).
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Stops every fetch; reads waiting for bytes return [`TransferError::Stopped`].
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        self.changed.notify_all();
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn span(&self, index: usize) -> (u64, u64) {
        let start = index as u64 * self.chunk;
        (start, (start + self.chunk).min(self.len))
    }

    fn write_at(&self, offset: u64, bytes: &[u8]) -> Result<(), TransferError> {
        let mut file = self.file.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        file.seek(SeekFrom::Start(offset)).map_err(|error| failed(error.to_string()))?;
        file.write_all(bytes).map_err(|error| failed(error.to_string()))
    }

    /// Reads exactly one chunk's bytes from `body` into the file.
    fn store_chunk(&self, index: usize, body: Body) -> Result<(), TransferError> {
        let (start, end) = self.span(index);
        let want = (end - start) as usize;
        let mut bytes = Vec::with_capacity(want);
        body.into_with_config()
            .limit(want as u64 + 1)
            .reader()
            .take(want as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| failed(format!("The download was interrupted ({error})")))?;
        if bytes.len() != want {
            return Err(failed("The server sent a part of the wrong size"));
        }
        self.write_at(start, &bytes)
    }

    fn fetch_chunk(&self, index: usize) -> Result<(), TransferError> {
        let (start, end) = self.span(index);
        let mut request = self
            .agent
            .get(&self.url)
            .header("Range", format!("bytes={start}-{}", end - 1))
            .header("Accept-Encoding", "identity");
        if let Some(validator) = &self.validator {
            request = request.header("If-Range", validator);
        }
        let response = request.call().map_err(|error| failed(format!("The download was interrupted ({error})")))?;
        match response.status().as_u16() {
            206 => {}
            // With If-Range, a whole file means it changed: its parts no longer fit together.
            200 => return Err(TransferError::Rejected("The file changed on the server".to_string())),
            status => return Err(failed(format!("The server answered {status}"))),
        }
        if content_range(&response) != Some((start, end - 1, self.len)) {
            return Err(TransferError::Rejected("The server sent a part of another file".to_string()));
        }
        self.store_chunk(index, response.into_body())
    }

    fn finish_fetch(&self, index: usize, ok: bool) {
        let mut state = self.lock();
        state.in_flight[index] = false;
        if ok && !state.have[index] {
            state.have[index] = true;
            let (start, end) = self.span(index);
            state.downloaded += end - start;
        }
        drop(state);
        self.changed.notify_all();
    }

    /// Fetches with a few retries; a file that changed or a server that lies stops everything.
    fn fetch_with_retries(&self, index: usize) -> Result<(), TransferError> {
        let mut last = failed("The download failed");
        for attempt in 0..3 {
            if self.stopped.load(Ordering::SeqCst) {
                return Err(TransferError::Stopped);
            }
            match self.fetch_chunk(index) {
                Ok(()) => return Ok(()),
                Err(error @ TransferError::Rejected(_)) => {
                    self.lock().failed = Some(error.clone());
                    return Err(error);
                }
                Err(error) => last = error,
            }
            thread::sleep(Duration::from_millis(400 * (attempt + 1)));
        }
        Err(last)
    }

    /// Background worker: the first missing chunk from the cursor on, then wrapping around.
    fn fill(self: Arc<Self>) {
        let mut failures = 0;
        loop {
            let next = {
                let mut state = self.lock();
                if self.stopped.load(Ordering::SeqCst) || state.failed.is_some() {
                    return;
                }
                let count = state.have.len();
                let found = (0..count)
                    .map(|step| (state.cursor + step) % count)
                    .find(|&index| !state.have[index] && !state.in_flight[index]);
                match found {
                    Some(index) => {
                        state.in_flight[index] = true;
                        index
                    }
                    None => return,
                }
            };
            let result = self.fetch_with_retries(next);
            self.finish_fetch(next, result.is_ok());
            match result {
                Ok(()) => failures = 0,
                Err(TransferError::Stopped) | Err(TransferError::Rejected(_)) => return,
                Err(error) => {
                    failures += 1;
                    if failures >= 5 {
                        self.lock().failed = Some(error);
                        self.changed.notify_all();
                        return;
                    }
                    thread::sleep(Duration::from_secs(2));
                }
            }
        }
    }

    /// For servers without ranges: the whole body, start to end.
    fn read_whole(self: Arc<Self>, body: Body) {
        let mut reader = body.into_with_config().limit(self.len + 1).reader();
        let mut buffer = vec![0; self.chunk as usize];
        // Not in the `for` line: its lock would be held for the whole loop.
        let count = self.lock().have.len();
        for index in 0..count {
            let (start, end) = self.span(index);
            let want = (end - start) as usize;
            let result = if self.stopped.load(Ordering::SeqCst) {
                Err(TransferError::Stopped)
            } else {
                reader
                    .read_exact(&mut buffer[..want])
                    .map_err(|error| failed(format!("The download was interrupted ({error})")))
                    .and_then(|()| self.write_at(start, &buffer[..want]))
            };
            if let Err(error) = result {
                let mut state = self.lock();
                state.failed = Some(error);
                state.in_flight.iter_mut().for_each(|flag| *flag = false);
                drop(state);
                self.changed.notify_all();
                return;
            }
            self.finish_fetch(index, true);
        }
    }

    /// Makes `index` here, fetching it now unless a worker already is.
    fn ensure_chunk(&self, index: usize) -> Result<(), TransferError> {
        loop {
            let mut state = self.lock();
            loop {
                if state.have[index] {
                    return Ok(());
                }
                if let Some(error) = &state.failed {
                    return Err(error.clone());
                }
                if self.stopped.load(Ordering::SeqCst) {
                    return Err(TransferError::Stopped);
                }
                if !state.in_flight[index] && self.ranges {
                    break;
                }
                state = self
                    .changed
                    .wait_timeout(state, Duration::from_millis(250))
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .0;
            }
            state.in_flight[index] = true;
            drop(state);
            let result = self.fetch_with_retries(index);
            self.finish_fetch(index, result.is_ok());
            result?;
        }
    }
}

impl ByteSource for HttpSource {
    fn len(&self) -> u64 {
        self.len
    }

    fn read_at(&self, offset: u64, buf: &mut [u8]) -> Result<usize, TransferError> {
        if offset >= self.len || buf.is_empty() {
            return Ok(0);
        }
        let end = (offset + buf.len() as u64).min(self.len);
        let first = (offset / self.chunk) as usize;
        let last = ((end - 1) / self.chunk) as usize;
        {
            let mut state = self.lock();
            state.cursor = (last + 1) % state.have.len();
        }
        self.changed.notify_all();
        for index in first..=last {
            self.ensure_chunk(index)?;
        }
        let want = (end - offset) as usize;
        let mut file = self.file.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        file.seek(SeekFrom::Start(offset)).map_err(|error| failed(error.to_string()))?;
        file.read_exact(&mut buf[..want]).map_err(|error| failed(error.to_string()))?;
        Ok(want)
    }

    fn progress(&self) -> Progress {
        let state = self.lock();
        Progress {
            downloaded: state.downloaded,
            total: self.len,
            complete: state.downloaded == self.len,
        }
    }
}

impl Drop for HttpSource {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader},
        net::TcpListener,
        sync::atomic::AtomicUsize,
    };

    /// What the test server does with ranges.
    #[derive(Clone, Copy, PartialEq)]
    enum Mode {
        Ranges,
        NoRanges,
        /// Answers every later range with the first chunk.
        WrongPart,
        /// The file changes after the first request.
        Changes,
    }

    struct Server {
        url: String,
        requests: Arc<AtomicUsize>,
        ranges_seen: Arc<Mutex<Vec<u64>>>,
    }

    fn file_bytes(len: usize) -> Vec<u8> {
        (0..len).map(|index| (index * 7 % 251) as u8).collect()
    }

    fn serve(data: Vec<u8>, mode: Mode, delay: Duration) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file.cbz", listener.local_addr().unwrap());
        let requests = Arc::new(AtomicUsize::new(0));
        let ranges_seen = Arc::new(Mutex::new(Vec::new()));
        let (count, seen) = (Arc::clone(&requests), Arc::clone(&ranges_seen));
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let (data, count, seen) = (data.clone(), Arc::clone(&count), Arc::clone(&seen));
                thread::spawn(move || {
                    let mut reader = BufReader::new(stream.try_clone().unwrap());
                    let mut range = None;
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                            break;
                        }
                        if let Some(value) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                            let (a, b) = value.trim().split_once('-').unwrap();
                            range = Some((a.parse::<u64>().unwrap(), b.parse::<u64>().unwrap()));
                        }
                    }
                    let nth = count.fetch_add(1, Ordering::SeqCst);
                    thread::sleep(delay);
                    let etag = if mode == Mode::Changes && nth > 0 { "\"v2\"" } else { "\"v1\"" };
                    let head = |status: &str, extra: String, len: usize| {
                        format!("HTTP/1.1 {status}\r\nContent-Length: {len}\r\nETag: {etag}\r\nConnection: close\r\n{extra}\r\n")
                    };
                    let reply = match (mode, range) {
                        (Mode::NoRanges, _) | (_, None) => {
                            let mut out = head("200 OK", String::new(), data.len()).into_bytes();
                            out.extend(&data);
                            out
                        }
                        (Mode::Changes, Some(_)) if nth > 0 => {
                            let mut out = head("200 OK", String::new(), data.len()).into_bytes();
                            out.extend(&data);
                            out
                        }
                        (_, Some((mut start, mut end))) => {
                            seen.lock().unwrap().push(start);
                            if mode == Mode::WrongPart && nth > 0 {
                                end -= start;
                                start = 0;
                            }
                            let end = end.min(data.len() as u64 - 1);
                            let part = &data[start as usize..=end as usize];
                            let range = format!("Content-Range: bytes {start}-{end}/{}\r\n", data.len());
                            let mut out = head("206 Partial Content", range, part.len()).into_bytes();
                            out.extend(part);
                            out
                        }
                    };
                    let _ = stream.write_all(&reply);
                });
            }
        });
        Server { url, requests, ranges_seen }
    }

    fn options(workers: usize) -> HttpSourceOptions {
        HttpSourceOptions { max_bytes: 64 * 1024 * 1024, chunk_bytes: 16 * 1024, workers, allow_local: true }
    }

    fn cache(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("cu-transfer-{}-{name}.part", std::process::id()))
    }

    fn wait_complete(source: &HttpSource) {
        for _ in 0..400 {
            if source.progress().complete {
                return;
            }
            thread::sleep(Duration::from_millis(10));
        }
        panic!("never completed: {:?}", source.progress());
    }

    #[test]
    fn any_part_can_be_read_before_the_rest_arrives() {
        let data = file_bytes(200_000);
        // Slow answers: the read near the end must not wait for the whole file.
        let server = serve(data.clone(), Mode::Ranges, Duration::from_millis(40));
        let source = HttpSource::open(&server.url, &cache("any"), options(1)).unwrap();
        assert_eq!(source.len(), 200_000);
        let mut tail = vec![0; 1000];
        assert_eq!(source.read_at(199_500, &mut tail).unwrap(), 500);
        assert_eq!(&tail[..500], &data[199_500..]);
        assert!(!source.progress().complete, "the read came before the rest");
        let mut middle = vec![0; 40_000];
        source.read_at(90_000, &mut middle).unwrap();
        assert_eq!(middle, data[90_000..130_000]);
        wait_complete(&source);
        assert_eq!(std::fs::read(source.path()).unwrap(), data);
        // The background fill continued from the last read, not from the start.
        let seen = server.ranges_seen.lock().unwrap().clone();
        let tail_at = seen.iter().position(|&start| start == 196_608).unwrap();
        assert!(tail_at < 3, "the tail was fetched when asked, not last: {seen:?}");
        std::fs::remove_file(source.path()).unwrap();
    }

    #[test]
    fn servers_without_ranges_are_read_from_start_to_end() {
        let data = file_bytes(100_000);
        let server = serve(data.clone(), Mode::NoRanges, Duration::ZERO);
        let source = HttpSource::open(&server.url, &cache("noranges"), options(2)).unwrap();
        let mut end = vec![0; 100];
        source.read_at(99_900, &mut end).unwrap();
        assert_eq!(end, data[99_900..]);
        wait_complete(&source);
        assert_eq!(server.requests.load(Ordering::SeqCst), 1);
        std::fs::remove_file(source.path()).unwrap();
    }

    #[test]
    fn a_part_from_elsewhere_stops_the_download() {
        let server = serve(file_bytes(100_000), Mode::WrongPart, Duration::ZERO);
        let source = HttpSource::open(&server.url, &cache("wrong"), options(1)).unwrap();
        let mut buf = vec![0; 10];
        assert!(matches!(source.read_at(50_000, &mut buf), Err(TransferError::Rejected(_))));
        let _ = std::fs::remove_file(source.path());
    }

    #[test]
    fn a_file_that_changes_stops_the_download() {
        let server = serve(file_bytes(100_000), Mode::Changes, Duration::ZERO);
        let source = HttpSource::open(&server.url, &cache("changes"), options(1)).unwrap();
        let mut buf = vec![0; 10];
        assert_eq!(
            source.read_at(80_000, &mut buf),
            Err(TransferError::Rejected("The file changed on the server".to_string()))
        );
        let _ = std::fs::remove_file(source.path());
    }

    #[test]
    fn too_big_files_are_refused_before_downloading() {
        let server = serve(file_bytes(100_000), Mode::Ranges, Duration::ZERO);
        let small = HttpSourceOptions { max_bytes: 50_000, ..options(1) };
        assert!(matches!(
            HttpSource::open(&server.url, &cache("big"), small),
            Err(TransferError::Rejected(_))
        ));
        assert!(!cache("big").exists());
    }

    #[test]
    fn stopping_wakes_waiting_reads() {
        // Slow answers: the worker is still fetching chunk 1 when the read asks for it.
        let server = serve(file_bytes(100_000), Mode::Ranges, Duration::from_millis(600));
        let source = HttpSource::open(&server.url, &cache("stop"), options(1)).unwrap();
        thread::sleep(Duration::from_millis(50));
        let stopper = Arc::clone(&source);
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(100));
            stopper.stop();
        });
        let started = std::time::Instant::now();
        let mut buf = vec![0; 10];
        assert_eq!(source.read_at(20_000, &mut buf), Err(TransferError::Stopped));
        assert!(started.elapsed() < Duration::from_millis(500), "{:?}", started.elapsed());
        let _ = std::fs::remove_file(source.path());
    }

    #[test]
    fn only_public_https_addresses() {
        for bad in [
            "http://example.com/a.cbz",
            "https://localhost/a.cbz",
            "https://192.168.1.4/a.cbz",
            "https://user:pass@example.com/a.cbz",
            "ftp://example.com/a.cbz",
            "https://example.com/a b.cbz",
            "magnet:?xt=urn:btih:abc",
        ] {
            assert!(check_download_url(bad, false).is_err(), "{bad}");
        }
        assert!(check_download_url("https://files.example.com/dl/a.cbz?token=x", false).is_ok());
    }
}
