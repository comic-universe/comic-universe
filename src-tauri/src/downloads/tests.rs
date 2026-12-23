use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    sync::atomic::{AtomicUsize, Ordering},
};

use super::*;
use crate::comic_files::test_files::{png, zip};

/// A local plugin whose getFiles points at a CBZ it also serves (with byte ranges).
struct FakePlugin {
    endpoint: String,
    origin: String,
    cbz: Vec<u8>,
    calls: Arc<AtomicUsize>,
    reply: Arc<dyn Fn(&str) -> serde_json::Value + Send + Sync>,
}

impl FakePlugin {
    /// A manager that asks this plugin. (A real plugin's reply is cleaned first, which drops
    /// links to this machine: so the test answers for it, and only the file comes from here.)
    fn manager(&self, dir: &Path) -> Arc<DownloadManager> {
        let (calls, reply, origin) = (Arc::clone(&self.calls), Arc::clone(&self.reply), self.origin.clone());
        DownloadManager::with_fetch(
            dir.to_path_buf(),
            dir.join("settings.json"),
            true,
            Box::new(move |_, _, _| {
                calls.fetch_add(1, Ordering::SeqCst);
                Ok(reply(&origin))
            }),
            Box::new(|_, _, _| Err("no pages here".to_string())),
        )
    }
}

fn fake_plugin(files_reply: impl Fn(&str) -> serde_json::Value + Send + Sync + 'static) -> FakePlugin {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let cbz = zip(&[("2.png", png(2)), ("1.png", png(1)), ("10.png", png(10))]);
    let calls = Arc::new(AtomicUsize::new(0));
    let files_reply: Arc<dyn Fn(&str) -> serde_json::Value + Send + Sync> = Arc::new(files_reply);
    let (data, count, reply, origin) = (cbz.clone(), Arc::clone(&calls), Arc::clone(&files_reply), base.clone());
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let (data, count, reply, origin) = (data.clone(), Arc::clone(&count), Arc::clone(&reply), origin.clone());
            thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut request_line = String::new();
                reader.read_line(&mut request_line).unwrap();
                let mut range = None;
                let mut length = 0usize;
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    let lower = line.to_ascii_lowercase();
                    if let Some(value) = lower.strip_prefix("range: bytes=") {
                        let (a, b) = value.trim().split_once('-').unwrap();
                        range = Some((a.parse::<usize>().unwrap(), b.parse::<usize>().unwrap()));
                    }
                    if let Some(value) = lower.strip_prefix("content-length: ") {
                        length = value.trim().parse().unwrap();
                    }
                }
                let mut body = vec![0; length];
                std::io::Read::read_exact(&mut reader, &mut body).unwrap();
                let path = request_line.split_whitespace().nth(1).unwrap_or("/");
                let out = if path == "/api/getFiles" {
                    count.fetch_add(1, Ordering::SeqCst);
                    let json = reply(&origin).to_string();
                    format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{json}", json.len()).into_bytes()
                } else if path.starts_with("/files/") {
                    let data = match path {
                        "/files/chapter.cbz" => data,
                        "/files/unshared.torrent" => unshared_torrent(),
                        _ => b"this isn't a comic".to_vec(),
                    };
                    let (start, end) = range.map(|(a, b)| (a, b.min(data.len() - 1))).unwrap_or((0, data.len() - 1));
                    let part = &data[start..=end];
                    let mut out = format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        data.len(),
                        part.len()
                    )
                    .into_bytes();
                    out.extend(part);
                    out
                } else {
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec()
                };
                let _ = stream.write_all(&out);
            });
        }
    });
    FakePlugin { endpoint: format!("{base}/api"), origin: base, cbz, calls, reply: files_reply }
}

/// A .torrent without trackers: nobody will ever send it.
fn unshared_torrent() -> Vec<u8> {
    let mut out = b"d4:infod6:lengthi40000e4:name11:chapter.cbz12:piece lengthi65536e6:pieces20:".to_vec();
    out.extend([7; 20]);
    out.extend(b"ee");
    out
}

fn request(chapter: &str) -> DownloadRequest {
    DownloadRequest {
        plugin_id: "plugin:test".into(),
        chapter_site_id: chapter.into(),
        comic_id: Some("comic-1".into()),
        chapter_id: Some("chapter-1".into()),
        title: Some("Chapter 1".into()),
        variant_id: None,
        pages: false,
    }
}

fn root(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("cu-downloads-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    dir
}

fn wait_for(manager: &DownloadManager, id: &str, state: DownloadState) -> DownloadStatus {
    for _ in 0..200 {
        let status = manager.status(id).unwrap();
        if status.state == state {
            return status;
        }
        thread::sleep(Duration::from_millis(25));
    }
    panic!("never {state:?}: {:?}", manager.status(id));
}

#[test]
fn a_kept_download_reads_while_it_runs_and_stays_after_a_restart() {
    let plugin = fake_plugin(|origin| json!({ "files": [{ "url": format!("{origin}/files/chapter.cbz") }] }));
    let dir = root("kept");
    let manager = plugin.manager(&dir);
    let started = manager.start(request("ch-1"), plugin.endpoint.clone(), None, true);
    assert!(started.keep);
    let pages = manager.pages(&started.id, Duration::from_secs(10)).unwrap();
    let names: Vec<_> = pages.pages().iter().map(|page| page.name.clone()).collect();
    assert_eq!(names, ["1.png", "2.png", "10.png"]);
    assert_eq!(pages.read_page(2).unwrap().bytes, png(10));
    let done = wait_for(&manager, &started.id, DownloadState::Complete);
    assert_eq!(manager.pause(&started.id).unwrap().state, DownloadState::Complete, "nothing to pause");
    assert_eq!(done.kind.as_deref(), Some("http"));
    assert_eq!(done.progress.unwrap().total, plugin.cbz.len() as u64);
    assert_eq!(done.page_count, Some(3));

    // Asking again finds the same download, without asking the plugin again.
    let again = manager.start(request("ch-1"), plugin.endpoint.clone(), None, false);
    assert_eq!(again.id, started.id);
    assert_eq!(plugin.calls.load(Ordering::SeqCst), 1);
    let (file, _) = manager.file(&started.id).unwrap();
    assert_eq!(file.len(), plugin.cbz.len() as u64);
    drop(manager);

    let restarted = plugin.manager(&dir);
    let status = restarted.status(&started.id).unwrap();
    assert_eq!(status.state, DownloadState::Complete);
    assert_eq!(status.request.title.as_deref(), Some("Chapter 1"));
    let pages = restarted.pages(&started.id, Duration::from_secs(1)).unwrap();
    assert_eq!(pages.read_page(0).unwrap().bytes, png(1));

    assert!(restarted.remove(&started.id));
    assert!(!dir.join(&started.id).exists());
    assert!(restarted.status(&started.id).is_none());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn streamed_downloads_are_gone_after_a_restart() {
    let plugin = fake_plugin(|origin| json!({ "files": [{ "url": format!("{origin}/files/chapter.cbz") }] }));
    let dir = root("streamed");
    let manager = plugin.manager(&dir);
    let started = manager.start(request("ch-2"), plugin.endpoint.clone(), None, false);
    wait_for(&manager, &started.id, DownloadState::Complete);
    assert!(dir.join(&started.id).exists());
    drop(manager);
    let restarted = plugin.manager(&dir);
    assert!(restarted.status(&started.id).is_none());
    assert!(!dir.join(&started.id).exists());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_plugin_without_usable_files_fails_with_a_reason() {
    let plugin = fake_plugin(|_| json!({ "files": [{ "url": "javascript:alert(1)" }] }));
    let dir = root("nofiles");
    let manager = plugin.manager(&dir);
    let started = manager.start(request("ch-3"), plugin.endpoint.clone(), None, true);
    let failed = wait_for(&manager, &started.id, DownloadState::Failed);
    assert_eq!(failed.error.as_deref(), Some("The plugin has no usable file for this chapter"));
    assert!(matches!(manager.pages(&started.id, Duration::from_secs(1)), Err(PagesError::Damaged(_))));
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn the_torrent_network_choice_is_kept() {
    let dir = root("settings");
    let manager = DownloadManager::new(dir.clone(), dir.join("settings.json"), true);
    assert_eq!(manager.torrent_network(), TorrentNetwork::WifiOnly);
    manager.set_torrent_network(TorrentNetwork::Any);
    drop(manager);
    let restarted = DownloadManager::new(dir.clone(), dir.join("settings.json"), true);
    assert_eq!(restarted.torrent_network(), TorrentNetwork::Any);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn ids_are_stable() {
    assert_eq!(download_id("plugin:a", "1"), download_id("plugin:a", "1"));
    assert_ne!(download_id("plugin:a", "1"), download_id("plugin:a1", ""));
    assert_eq!(download_id("plugin:a", "1").len(), 16);
}

/// A server of pages (`/<number>`), counting requests; `answer` says what each one gets: a
/// page, or nothing (an error) with `None`.
struct PageServer {
    origin: String,
    asked: Arc<Mutex<Vec<usize>>>,
}

fn page_server(answer: impl Fn(usize, usize) -> Option<Vec<u8>> + Send + Sync + 'static) -> PageServer {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let asked = Arc::new(Mutex::new(Vec::new()));
    let (log, answer) = (Arc::clone(&asked), Arc::new(answer));
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let (log, answer) = (Arc::clone(&log), Arc::clone(&answer));
            thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap_or(0) > 0 && line != "\r\n" {
                    line.clear();
                }
                let page: usize = first.split_whitespace().nth(1).unwrap().trim_start_matches('/').parse().unwrap();
                let times = {
                    let mut log = lock(&log);
                    log.push(page);
                    log.iter().filter(|asked| **asked == page).count()
                };
                let out = match answer(page, times) {
                    Some(body) => {
                        let mut out = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).into_bytes();
                        out.extend(body);
                        out
                    }
                    None => b"HTTP/1.1 503 Busy\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
                };
                let _ = stream.write_all(&out);
            });
        }
    });
    PageServer { origin, asked }
}

type Kept = Arc<Mutex<Vec<(String, Vec<Vec<u8>>)>>>;

impl PageServer {
    /// A manager whose plugin gives `count` pages from this server, and what the library kept.
    fn manager(&self, dir: &Path, count: usize) -> (Arc<DownloadManager>, Kept) {
        let origin = self.origin.clone();
        let manager = DownloadManager::with_fetch(
            dir.to_path_buf(),
            dir.join("settings.json"),
            true,
            Box::new(|_, _, _| Err("no files here".to_string())),
            Box::new(move |_, _, _| {
                // Both shapes plugins use.
                Ok((0..count)
                    .map(|page| if page % 2 == 0 { json!(format!("{origin}/{page}")) } else { json!({ "url": format!("{origin}/{page}") }) })
                    .collect())
            }),
        );
        let kept: Kept = Arc::default();
        let library = Arc::clone(&kept);
        manager.connect(DownloadHooks {
            plugin: Box::new(|_| Some(("http://127.0.0.1/api".to_string(), None))),
            keep_pages: Box::new(move |request, files| {
                let pages = files.iter().map(|file| fs::read(file).unwrap()).collect();
                lock(&library).push((request.chapter_site_id.clone(), pages));
                Ok(())
            }),
        });
        (manager, kept)
    }
}

fn pages_request(chapter: &str) -> DownloadRequest {
    DownloadRequest { pages: true, variant_id: Some("variant-1".into()), ..request(chapter) }
}

fn until(what: &str, check: impl Fn() -> bool) {
    for _ in 0..400 {
        if check() {
            return;
        }
        thread::sleep(Duration::from_millis(25));
    }
    panic!("never: {what}");
}

#[test]
fn a_chapter_of_pages_is_kept_in_order_and_leaves_the_list() {
    // Page 1 fails twice first: it's tried again.
    let server = page_server(|page, times| (page != 1 || times > 2).then(|| png(page as u8 + 1)));
    let dir = root("pages");
    let (manager, kept) = server.manager(&dir, 3);
    let started = manager.start(pages_request("ch-1"), String::new(), None, true);
    assert_eq!(started.kind.as_deref(), Some("pages"));
    until("done", || manager.status(&started.id).is_none());
    assert_eq!(*lock(&kept), [("ch-1".to_string(), vec![png(1), png(2), png(3)])]);
    until("cleaned", || !dir.join(&started.id).exists());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_page_that_never_comes_fails_and_starting_again_keeps_the_others() {
    let broken = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let is_broken = Arc::clone(&broken);
    let server = page_server(move |page, _| (page != 2 || !is_broken.load(Ordering::SeqCst)).then(|| png(page as u8 + 1)));
    let dir = root("pages-fail");
    let (manager, kept) = server.manager(&dir, 3);
    let started = manager.start(pages_request("ch-1"), String::new(), None, true);
    let failed = wait_for(&manager, &started.id, DownloadState::Failed);
    assert!(failed.error.unwrap().starts_with("Page 3: "));
    assert_eq!(failed.progress.map(|progress| (progress.downloaded, progress.total)), Some((2, 3)));
    assert!(lock(&kept).is_empty());

    broken.store(false, Ordering::SeqCst);
    manager.start(pages_request("ch-1"), String::new(), None, true);
    until("done", || manager.status(&started.id).is_none());
    assert_eq!(lock(&kept)[0].1, [png(1), png(2), png(3)]);
    assert_eq!(lock(&server.asked).iter().filter(|page| **page == 0).count(), 1, "saved pages stay");
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn what_isnt_an_image_is_never_kept() {
    let server = page_server(|_, _| Some(b"<html>sign in</html>".to_vec()));
    let dir = root("pages-html");
    let (manager, kept) = server.manager(&dir, 1);
    let started = manager.start(pages_request("ch-1"), String::new(), None, true);
    wait_for(&manager, &started.id, DownloadState::Failed);
    assert!(lock(&kept).is_empty());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn chapters_queue_two_at_a_time_and_go_on_after_a_restart() {
    let open = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let gate = Arc::clone(&open);
    let server = page_server(move |page, _| {
        while !gate.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_millis(10));
        }
        Some(png(page as u8 + 1))
    });
    let dir = root("pages-queue");
    let (manager, _) = server.manager(&dir, 2);
    let ids: Vec<_> = ["a", "b", "c", "d"]
        .iter()
        .map(|chapter| manager.start(pages_request(chapter), String::new(), None, true).id)
        .collect();
    let count = |state| manager.list().iter().filter(|download| download.state == state).count();
    until("two at a time", || count(DownloadState::Downloading) == 2 && count(DownloadState::Queued) == 2);
    assert_eq!(manager.pause(&ids[3]).unwrap().state, DownloadState::Paused);
    manager.remove_comic("another comic");
    assert_eq!(manager.list().len(), 4);

    // The app closes (its threads stop with it) and opens again.
    for id in &ids {
        lock(&manager.get(id).unwrap().live).run += 1;
    }
    let (restarted, kept) = server.manager(&dir, 2);
    open.store(true, Ordering::SeqCst);
    until("the others are done", || lock(&kept).len() == 3);
    assert_eq!(restarted.status(&ids[3]).unwrap().state, DownloadState::Paused, "paused stays paused");
    restarted.remove_comic("comic-1");
    assert!(restarted.list().is_empty(), "downloads go with their comic");
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_place_that_doesnt_work_gives_way_to_the_next() {
    let plugin = fake_plugin(|origin| {
        json!({ "files": [
            { "url": format!("{origin}/files/readme.txt") },
            { "torrent": format!("{origin}/files/unshared.torrent") },
            { "url": format!("{origin}/files/chapter.cbz") },
        ] })
    });
    let dir = root("next-place");
    let manager = plugin.manager(&dir);
    let started = manager.start(request("ch-1"), plugin.endpoint.clone(), None, true);
    let pages = manager.pages(&started.id, Duration::from_secs(20)).unwrap();
    assert_eq!(pages.pages().len(), 3);
    assert_eq!(pages.read_page(0).unwrap().bytes, png(1));
    let done = wait_for(&manager, &started.id, DownloadState::Complete);
    assert_eq!((done.kind.as_deref(), done.error), (Some("http"), None));
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_torrent_nobody_shares_says_so_and_can_be_tried_again() {
    let plugin = fake_plugin(|origin| json!({ "files": [{ "torrent": format!("{origin}/files/unshared.torrent") }] }));
    let dir = root("unshared");
    let manager = plugin.manager(&dir);
    let started = manager.start(request("ch-1"), plugin.endpoint.clone(), None, true);
    for _ in 0..2 {
        let failed = wait_for(&manager, &started.id, DownloadState::Failed);
        assert_eq!(failed.error.as_deref(), Some("Nobody is sharing this torrent right now"));
        manager.start(request("ch-1"), plugin.endpoint.clone(), None, true);
    }
    assert!(manager.remove(&started.id));
    let _ = fs::remove_dir_all(dir);
}
