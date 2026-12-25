//! Settings a user gave a plugin on the plugin's own setup page (API keys, logins, choices).
//!
//! The setup page puts them in the install link (`comic-universe://plugin/install?url=…&config=…`)
//! as one opaque string the plugin reads back: the app never looks inside. They stay on this
//! device, in a file of their own that the generic `/api/db` routes can't reach, and go only to
//! the plugin's own address, in the `X-Comic-Universe-Config` header. They never sync.

use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::PathBuf,
    sync::Mutex,
};

use serde::{Deserialize, Serialize};

/// The header the settings travel in. A plugin without settings never receives it.
pub const CONFIG_HEADER: &str = "X-Comic-Universe-Config";
/// Room for a few keys, small enough for an install link.
pub const MAX_CONFIG_CHARS: usize = 4096;

/// The settings as they may be sent: one header value of visible ASCII (base64url fits).
pub fn validate_config(value: &str) -> Result<&str, String> {
    let value = value.trim();
    if value.is_empty() {
        return Err("The plugin's settings are empty".to_string());
    }
    if value.len() > MAX_CONFIG_CHARS {
        return Err(format!("The plugin's settings are longer than {MAX_CONFIG_CHARS} characters"));
    }
    if !value.bytes().all(|byte| (0x21..=0x7e).contains(&byte)) {
        return Err("The plugin's settings can only use letters, digits and symbols, without spaces".to_string());
    }
    Ok(value)
}

fn normalize_endpoint(endpoint: &str) -> String {
    endpoint.trim().trim_end_matches('/').to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Entry {
    /// Settings belong to an address: a plugin moved to another one doesn't get them.
    endpoint: String,
    config: String,
}

pub struct PluginConfigStore {
    path: PathBuf,
    lock: Mutex<()>,
}

impl PluginConfigStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path, lock: Mutex::new(()) }
    }

    /// A missing or unreadable file holds no settings.
    fn read(&self) -> BTreeMap<String, Entry> {
        fs::read(&self.path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// Written whole, then moved over the old file, readable only by this user.
    fn write(&self, entries: &BTreeMap<String, Entry>) -> Result<(), String> {
        let bytes = serde_json::to_vec(entries).map_err(|error| error.to_string())?;
        let temporary = self.path.with_extension("json.tmp");
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&temporary)
            .map_err(|error| format!("Couldn't save the plugin's settings: {error}"))?;
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|error| format!("Couldn't save the plugin's settings: {error}"))?;
        fs::rename(&temporary, &self.path).map_err(|error| format!("Couldn't save the plugin's settings: {error}"))
    }

    /// The settings to send to `plugin_id` at `endpoint`, if the user gave it some there.
    pub fn get(&self, plugin_id: &str, endpoint: &str) -> Option<String> {
        let _guard = self.lock.lock().ok()?;
        self.read()
            .remove(plugin_id)
            .filter(|entry| entry.endpoint == normalize_endpoint(endpoint))
            .map(|entry| entry.config)
    }

    pub fn set(&self, plugin_id: &str, endpoint: &str, config: &str) -> Result<(), String> {
        let config = validate_config(config)?;
        let _guard = self.lock.lock().map_err(|_| "The settings store is unavailable".to_string())?;
        let mut entries = self.read();
        entries.insert(
            plugin_id.to_string(),
            Entry { endpoint: normalize_endpoint(endpoint), config: config.to_string() },
        );
        self.write(&entries)
    }

    /// Keeps a plugin's settings when it moves to another address (see `moves`): only those it had
    /// at the old one.
    pub fn follow(&self, plugin_id: &str, from: &str, to: &str) -> Result<(), String> {
        match self.get(plugin_id, from) {
            Some(config) => self.set(plugin_id, to, &config),
            None => Ok(()),
        }
    }

    /// Whether there was anything to remove.
    pub fn remove(&self, plugin_id: &str) -> Result<bool, String> {
        let _guard = self.lock.lock().map_err(|_| "The settings store is unavailable".to_string())?;
        let mut entries = self.read();
        if entries.remove(plugin_id).is_none() {
            return Ok(false);
        }
        self.write(&entries)?;
        Ok(true)
    }

    /// Which of these installed plugins (id, address) have settings: never the settings themselves.
    pub fn configured(&self, installed: &[(String, String)]) -> Vec<String> {
        let Ok(_guard) = self.lock.lock() else {
            return Vec::new();
        };
        let entries = self.read();
        installed
            .iter()
            .filter(|(id, endpoint)| {
                entries.get(id).is_some_and(|entry| entry.endpoint == normalize_endpoint(endpoint))
            })
            .map(|(id, _)| id.clone())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store(name: &str) -> PluginConfigStore {
        let dir = std::env::temp_dir().join(format!("cu-plugin-config-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        PluginConfigStore::new(dir.join("plugin-config.json"))
    }

    #[test]
    fn only_header_safe_settings() {
        assert_eq!(validate_config("  eyJrZXkiOiJhYmMifQ  ").unwrap(), "eyJrZXkiOiJhYmMifQ");
        assert!(validate_config("a-b_c.d~e/f+g=").is_ok());
        for bad in ["", "   ", "has space", "line\nbreak", "tab\there", "acentuação"] {
            assert!(validate_config(bad).is_err(), "{bad:?}");
        }
        assert!(validate_config(&"x".repeat(MAX_CONFIG_CHARS)).is_ok());
        assert!(validate_config(&"x".repeat(MAX_CONFIG_CHARS + 1)).is_err());
    }

    #[test]
    fn settings_belong_to_the_plugin_and_its_address() {
        let store = store("address");
        store.set("plugin:a.example/api", "https://a.example/api/", "secret-a").unwrap();
        store.set("plugin:b.example/api", "https://b.example/api", "secret-b").unwrap();

        assert_eq!(store.get("plugin:a.example/api", "https://a.example/api").as_deref(), Some("secret-a"));
        assert_eq!(store.get("plugin:a.example/api", "https://elsewhere.example/api"), None);
        assert_eq!(store.get("plugin:c.example/api", "https://c.example/api"), None);

        let installed = vec![
            ("plugin:a.example/api".to_string(), "https://a.example/api".to_string()),
            ("plugin:b.example/api".to_string(), "https://moved.example/api".to_string()),
            ("plugin:c.example/api".to_string(), "https://c.example/api".to_string()),
        ];
        assert_eq!(store.configured(&installed), vec!["plugin:a.example/api".to_string()]);

        assert!(store.remove("plugin:a.example/api").unwrap());
        assert!(!store.remove("plugin:a.example/api").unwrap());
        assert_eq!(store.get("plugin:a.example/api", "https://a.example/api"), None);
        assert_eq!(store.get("plugin:b.example/api", "https://b.example/api").as_deref(), Some("secret-b"));
        assert!(store.set("plugin:b.example/api", "https://b.example/api", "bad value").is_err());
    }

    #[test]
    fn a_damaged_file_holds_nothing_and_is_replaced() {
        let store = store("damaged");
        fs::write(&store.path, b"{not json").unwrap();
        assert_eq!(store.get("plugin:a.example/api", "https://a.example/api"), None);
        store.set("plugin:a.example/api", "https://a.example/api", "fresh").unwrap();
        assert_eq!(store.get("plugin:a.example/api", "https://a.example/api").as_deref(), Some("fresh"));
    }

    #[cfg(unix)]
    #[test]
    fn only_this_user_can_read_it() {
        use std::os::unix::fs::PermissionsExt;
        let store = store("mode");
        store.set("plugin:a.example/api", "https://a.example/api", "secret").unwrap();
        let mode = fs::metadata(&store.path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
}
