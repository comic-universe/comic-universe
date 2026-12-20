//! Cleans plugin replies before the app sees or stores them.
//!
//! Plugins are written by anyone, so a reply is treated as hostile: it's cut down to sane
//! sizes, and any link that isn't a plain public http(s) web address is removed, so plugin
//! data can't carry scripts, app links or addresses on the user's own network.

use serde_json::{Map, Value};

use super::network::is_local_host_name;

const MAX_DEPTH: usize = 12;
const MAX_STRING_CHARS: usize = 50_000;
const MAX_ARRAY_ITEMS: usize = 20_000;
const MAX_OBJECT_KEYS: usize = 500;
const MAX_KEY_CHARS: usize = 100;

/// Link schemes a plugin has no business sending.
const BLOCKED_SCHEMES: [&str; 16] = [
    "javascript", "vbscript", "data", "file", "blob", "about", "filesystem", "chrome",
    "intent", "content", "ipc", "tauri", "asset", "comic-universe", "comic-universe-tauri",
    "ws",
];

pub fn sanitize_reply(value: Value) -> Value {
    clean(value, 0)
}

fn clean(value: Value, depth: usize) -> Value {
    if depth > MAX_DEPTH {
        return Value::Null;
    }
    match value {
        Value::String(text) => clean_string(text).map(Value::String).unwrap_or(Value::Null),
        Value::Array(items) => Value::Array(
            items.into_iter().take(MAX_ARRAY_ITEMS).map(|item| clean(item, depth + 1)).collect(),
        ),
        Value::Object(map) => {
            let mut cleaned = Map::new();
            for (key, item) in map.into_iter().take(MAX_OBJECT_KEYS) {
                if key.chars().count() > MAX_KEY_CHARS
                    || matches!(key.as_str(), "__proto__" | "constructor" | "prototype")
                {
                    continue;
                }
                cleaned.insert(key, clean(item, depth + 1));
            }
            Value::Object(cleaned)
        }
        other => other,
    }
}

/// `None` drops the string (a blocked link); otherwise it's trimmed to size and stripped of
/// control characters other than line breaks and tabs.
fn clean_string(text: String) -> Option<String> {
    if is_blocked_link(&text) {
        return None;
    }
    let cleaned: String = text
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
        .take(MAX_STRING_CHARS)
        .collect();
    Some(cleaned)
}

fn is_blocked_link(text: &str) -> bool {
    // Browsers ignore whitespace and control characters inside a scheme ("java\tscript:").
    let compact: String = text
        .trim()
        .chars()
        .filter(|c| !c.is_whitespace() && !c.is_control())
        .take(64)
        .collect::<String>()
        .to_ascii_lowercase();

    if let Some((scheme, _)) = compact.split_once(':') {
        if BLOCKED_SCHEMES.contains(&scheme) {
            return true;
        }
    }
    // Links to this machine or the local network (including the app's own local server).
    let lower = text.trim().to_ascii_lowercase();
    for prefix in ["http://", "https://", "//"] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
            let host_port = authority.rsplit('@').next().unwrap_or_default();
            let host = if host_port.starts_with('[') {
                host_port.split(']').next().map(|h| format!("{h}]")).unwrap_or_default()
            } else {
                host_port.split(':').next().unwrap_or_default().to_string()
            };
            return host.is_empty() || is_local_host_name(&host);
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::sanitize_reply;

    #[test]
    fn keeps_ordinary_data() {
        let reply = json!({
            "name": "Pepper & Carrot",
            "description": "Line one.\nNote: a witch and her cat.",
            "cover": "https://cdn.example.com/cover.jpg",
            "chapters": [{ "number": 1, "pages": ["https://cdn.example.com/1.jpg"] }],
            "rating": 4.5,
            "ongoing": true
        });
        assert_eq!(sanitize_reply(reply.clone()), reply);
    }

    #[test]
    fn removes_dangerous_links() {
        let reply = sanitize_reply(json!({
            "a": "javascript:alert(1)",
            "b": " JaVa\tScRiPt:alert(1)",
            "c": "data:text/html,<script>alert(1)</script>",
            "d": "comic-universe://plugin/install?url=https://evil.example",
            "e": "http://127.0.0.1:8787/api/db/plugins",
            "f": "https://localhost/x",
            "g": "http://192.168.1.1/admin",
            "h": "https://user@10.0.0.1/",
            "i": "//[::1]/x",
            "j": "file:///etc/passwd"
        }));
        for key in ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"] {
            assert_eq!(reply[key], serde_json::Value::Null, "{key}");
        }
    }

    #[test]
    fn limits_size_and_odd_keys() {
        let long = "x".repeat(60_000);
        let mut nested = json!("deep");
        for _ in 0..20 {
            nested = json!([nested]);
        }
        let reply = sanitize_reply(json!({
            "long": long,
            "nested": nested,
            "__proto__": { "polluted": true },
            "bell": "a\u{7}b"
        }));
        assert_eq!(reply["long"].as_str().unwrap().len(), 50_000);
        assert!(reply.get("__proto__").is_none());
        assert_eq!(reply["bell"], "ab");
        assert!(serde_json::to_string(&reply["nested"]).unwrap().contains("null"));
    }
}
