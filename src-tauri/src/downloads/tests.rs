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
                } else if path == "/files/chapter.cbz" {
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

fn request(chapter: &str) -> DownloadRequest {
    DownloadRequest {
        plugin_id: "plugin:test".into(),
        chapter_site_id: chapter.into(),
        comic_id: Some("comic-1".into()),
        chapter_id: Some("chapter-1".into()),
        title: Some("Chapter 1".into()),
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
