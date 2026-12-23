//! What a plugin's `getFiles` answers: where a chapter's file is. Each entry is another place to
//! get the same chapter (a debrid link, then a torrent...): the app uses the first one the
//! user's settings allow and that works.
//!
//! ```json
//! { "files": [
//!   { "url": "https://files.example.com/chapter-1.cbz", "name": "Chapter 1.cbz" },
//!   { "magnet": "magnet:?xt=urn:btih:…", "paths": ["Vol 1/Chapter 1.cbz"] },
//!   { "torrent": "https://example.com/pack.torrent", "paths": ["pages/001.jpg", "pages/002.jpg"] }
//! ] }
//! ```
//!
//! `paths` picks files inside a torrent (all of them if missing): one comic file, or the images
//! of a chapter. `type` is `comic` (the default); other types (`video`, later) are skipped.

use serde_json::Value;

use crate::transfers::{check_download_url, TransferError};

const MAX_ENTRIES: usize = 10;
const MAX_PATHS: usize = 5_000;
const MAX_PATH_CHARS: usize = 1_000;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum FileLocation {
    Http { url: String },
    Magnet { link: String, paths: Option<Vec<String>> },
    TorrentFile { url: String, paths: Option<Vec<String>> },
}

impl FileLocation {
    pub fn is_torrent(&self) -> bool {
        !matches!(self, Self::Http { .. })
    }
}

fn paths_of(entry: &Value) -> Result<Option<Vec<String>>, TransferError> {
    let Some(paths) = entry.get("paths") else { return Ok(None) };
    let paths = paths
        .as_array()
        .ok_or_else(|| TransferError::Rejected("The plugin's file paths aren't a list".to_string()))?;
    if paths.is_empty() || paths.len() > MAX_PATHS {
        return Err(TransferError::Rejected("The plugin picked no files, or too many".to_string()));
    }
    paths
        .iter()
        .map(|path| {
            path.as_str()
                .map(|path| path.trim().trim_matches('/').to_string())
                .filter(|path| !path.is_empty() && path.len() <= MAX_PATH_CHARS)
                .ok_or_else(|| TransferError::Rejected("The plugin sent a bad file path".to_string()))
        })
        .collect::<Result<Vec<_>, _>>()
        .map(Some)
}

/// The usable places in a plugin's answer, in its order. Entries the app can't use (unknown
/// kinds, other types, bad addresses) are skipped; none left is an error.
pub fn parse_files_reply(reply: &Value, allow_local: bool) -> Result<Vec<FileLocation>, TransferError> {
    let entries = reply
        .get("files")
        .and_then(Value::as_array)
        .ok_or_else(|| TransferError::Rejected("The plugin has no files for this chapter".to_string()))?;
    let mut found = Vec::new();
    for entry in entries.iter().take(MAX_ENTRIES) {
        let kind = entry.get("type").and_then(Value::as_str).unwrap_or("comic");
        if kind != "comic" {
            continue;
        }
        let text = |key: &str| entry.get(key).and_then(Value::as_str).map(str::trim);
        let location = if let Some(url) = text("url") {
            check_download_url(url, allow_local).map(|()| FileLocation::Http { url: url.to_string() })
        } else if let Some(link) = text("magnet") {
            paths_of(entry).map(|paths| FileLocation::Magnet { link: link.to_string(), paths })
        } else if let Some(url) = text("torrent") {
            check_download_url(url, allow_local)
                .and_then(|()| paths_of(entry))
                .map(|paths| FileLocation::TorrentFile { url: url.to_string(), paths })
        } else {
            continue;
        };
        if let Ok(location) = location {
            found.push(location);
        }
    }
    if found.is_empty() {
        return Err(TransferError::Rejected("The plugin has no usable file for this chapter".to_string()));
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn places_come_in_the_plugins_order_and_bad_ones_are_skipped() {
        let reply = json!({ "files": [
            { "url": "http://insecure.example.com/a.cbz" },
            { "url": "https://192.168.0.2/a.cbz" },
            { "type": "video", "url": "https://cdn.example.com/a.mp4" },
            { "url": "https://cdn.example.com/a.cbz", "name": "A" },
            { "magnet": "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567", "paths": ["/Vol 1/a.cbz/"] },
            { "torrent": "https://example.com/a.torrent" },
            { "carrier-pigeon": "yes" }
        ]});
        assert_eq!(
            parse_files_reply(&reply, false).unwrap(),
            vec![
                FileLocation::Http { url: "https://cdn.example.com/a.cbz".into() },
                FileLocation::Magnet {
                    link: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567".into(),
                    paths: Some(vec!["Vol 1/a.cbz".into()])
                },
                FileLocation::TorrentFile { url: "https://example.com/a.torrent".into(), paths: None },
            ]
        );
    }

    #[test]
    fn nothing_usable_is_an_error() {
        assert!(parse_files_reply(&json!({ "files": [] }), false).is_err());
        assert!(parse_files_reply(&json!([]), false).is_err());
        assert!(parse_files_reply(&json!({ "files": [{ "url": "javascript:alert(1)" }] }), false).is_err());
        assert!(parse_files_reply(&json!({ "files": [{ "magnet": "magnet:?x", "paths": [] }] }), false).is_err());
    }
}
