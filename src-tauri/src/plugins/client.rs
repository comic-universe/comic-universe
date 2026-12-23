//! Talks to plugins on behalf of the app.
//!
//! Every request goes to an address that passed [`parse_plugin_address`], for one of a fixed
//! list of actions, over https, only to public IPs (redirects included), with time and size
//! limits. The reply must be JSON and is cleaned by [`sanitize_reply`] before it's returned.

use std::{sync::OnceLock, time::Duration};

use serde::Deserialize;
use serde_json::Value;
use ureq::{
    config::Config,
    unversioned::transport::DefaultConnector,
    Agent,
};

use super::{
    address::parse_plugin_address,
    config::{validate_config, CONFIG_HEADER},
    network::PublicOnlyResolver,
    sanitize::sanitize_reply,
};

const MAX_REPLY_BYTES: u64 = 16 * 1024 * 1024;
const MAX_BODY_BYTES: usize = 64 * 1024;
const USER_AGENT: &str = concat!("comic-universe/", env!("CARGO_PKG_VERSION"), " (plugin client)");

/// What the app may ask a plugin for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub enum PluginAction {
    #[serde(rename = "metadata")]
    Metadata,
    #[serde(rename = "search")]
    Search,
    #[serde(rename = "getDetails")]
    GetDetails,
    #[serde(rename = "getChapters")]
    GetChapters,
    #[serde(rename = "getPages")]
    GetPages,
    #[serde(rename = "getList")]
    GetList,
    /// Where a chapter's file is (a link or a torrent), for plugins that give files instead
    /// of pages. Apps before 3.1 never ask for it.
    #[serde(rename = "getFiles")]
    GetFiles,
}

impl PluginAction {
    fn path(self) -> &'static str {
        match self {
            Self::Metadata => "metadata",
            Self::Search => "search",
            Self::GetDetails => "getDetails",
            Self::GetChapters => "getChapters",
            Self::GetPages => "getPages",
            Self::GetList => "getList",
            Self::GetFiles => "getFiles",
        }
    }
}

#[derive(Debug)]
pub enum PluginCallError {
    /// The address or the request isn't allowed.
    Rejected(String),
    /// The plugin couldn't be reached or answered badly.
    Failed(String),
}

impl std::fmt::Display for PluginCallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Rejected(reason) | Self::Failed(reason) => f.write_str(reason),
        }
    }
}

fn agent() -> &'static Agent {
    static AGENT: OnceLock<Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        let local_development = cfg!(debug_assertions);
        let config: Config = Agent::config_builder()
            .user_agent(USER_AGENT)
            .https_only(!local_development)
            .max_redirects(3)
            .http_status_as_error(false)
            // A proxy would be resolved instead of the plugin, skipping the public-IP check.
            .proxy(None)
            .timeout_connect(Some(Duration::from_secs(10)))
            .timeout_recv_response(Some(Duration::from_secs(30)))
            .timeout_recv_body(Some(Duration::from_secs(30)))
            .build();
        Agent::with_parts(config, DefaultConnector::new(), PublicOnlyResolver::new(local_development))
    })
}

/// Calls `action` on the plugin at `endpoint` with `body` (ignored for metadata), and the
/// user's `config` for it, if any (see `config.rs`).
pub fn call_plugin(
    endpoint: &str,
    action: PluginAction,
    body: &Value,
    config: Option<&str>,
) -> Result<Value, PluginCallError> {
    let address = parse_plugin_address(endpoint).map_err(PluginCallError::Rejected)?;
    let url = format!("{}/{}", address.endpoint, action.path());
    let config = config.map(validate_config).transpose().map_err(PluginCallError::Rejected)?;

    let result = if action == PluginAction::Metadata {
        let request = agent().get(&url).header("Accept", "application/json");
        match config {
            // A redirect would carry the settings to wherever it points: none are followed.
            Some(config) => request.config().max_redirects(0).build().header(CONFIG_HEADER, config).call(),
            None => request.call(),
        }
    } else {
        let payload = serde_json::to_vec(body)
            .map_err(|error| PluginCallError::Rejected(error.to_string()))?;
        if payload.len() > MAX_BODY_BYTES {
            return Err(PluginCallError::Rejected("The request is too large".to_string()));
        }
        let request = agent()
            .post(&url)
            .header("Accept", "application/json")
            .header("Content-Type", "application/json");
        match config {
            Some(config) => request.config().max_redirects(0).build().header(CONFIG_HEADER, config).send(&payload[..]),
            None => request.send(&payload[..]),
        }
    };
    let mut response = result.map_err(|error| match error {
        ureq::Error::HostNotFound => PluginCallError::Failed(
            "The plugin's address couldn't be found or isn't on the public internet".to_string(),
        ),
        other => PluginCallError::Failed(format!("Couldn't reach the plugin: {other}")),
    })?;

    let status = response.status();
    if status.is_redirection() && config.is_some() {
        return Err(PluginCallError::Failed(format!(
            "The plugin tried to send its settings elsewhere ({}) at {}",
            status.as_u16(),
            action.path()
        )));
    }
    if !status.is_success() {
        return Err(PluginCallError::Failed(format!(
            "The plugin answered with an error ({}) at {}",
            status.as_u16(),
            action.path()
        )));
    }
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !content_type.contains("json") {
        return Err(PluginCallError::Failed(format!(
            "The plugin didn't answer with JSON at {}",
            action.path()
        )));
    }

    let bytes = response
        .body_mut()
        .with_config()
        .limit(MAX_REPLY_BYTES)
        .read_to_vec()
        .map_err(|error| PluginCallError::Failed(format!("Couldn't read the plugin's answer: {error}")))?;
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|_| PluginCallError::Failed("The plugin's answer isn't valid JSON".to_string()))?;
    Ok(sanitize_reply(value))
}

#[cfg(test)]
mod config_tests {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };

    use serde_json::json;

    use super::{call_plugin, PluginAction, PluginCallError};

    /// A one-request plugin on this machine (allowed in debug builds): answers `reply` and
    /// hands back the request it got.
    fn plugin_once(reply: &'static str) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://127.0.0.1:{}/api", listener.local_addr().unwrap().port());
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut buffer = [0u8; 4096];
            loop {
                let read = stream.read(&mut buffer).unwrap();
                request.extend_from_slice(&buffer[..read]);
                let text = String::from_utf8_lossy(&request);
                if let Some(end) = text.find("\r\n\r\n") {
                    let length = text
                        .lines()
                        .find_map(|line| line.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                        .unwrap_or(0);
                    if request.len() >= end + 4 + length || read == 0 {
                        break;
                    }
                }
            }
            stream.write_all(reply.as_bytes()).unwrap();
            String::from_utf8_lossy(&request).to_string()
        });
        (endpoint, handle)
    }

    const OK: &str = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n[]";

    #[test]
    fn settings_travel_in_the_header_only_when_given() {
        let (endpoint, handle) = plugin_once(OK);
        call_plugin(&endpoint, PluginAction::Search, &json!({ "search": "x" }), Some("abc123")).unwrap();
        let request = handle.join().unwrap().to_ascii_lowercase();
        assert!(request.contains("x-comic-universe-config: abc123"), "{request}");
        assert!(!request.contains("\"config\""), "settings stay out of the body");

        let (endpoint, handle) = plugin_once(OK);
        call_plugin(&endpoint, PluginAction::Metadata, &json!(null), None).unwrap();
        assert!(!handle.join().unwrap().to_ascii_lowercase().contains("x-comic-universe-config"));
    }

    #[test]
    fn settings_never_follow_a_redirect() {
        let (endpoint, handle) = plugin_once(
            "HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:9/steal\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
        let error = call_plugin(&endpoint, PluginAction::Search, &json!({}), Some("abc123")).unwrap_err();
        handle.join().unwrap();
        assert!(matches!(error, PluginCallError::Failed(ref message) if message.contains("elsewhere")), "{error:?}");
    }

    #[test]
    fn unsafe_settings_are_never_sent() {
        let error = call_plugin("http://127.0.0.1:9/api", PluginAction::Search, &json!({}), Some("two words")).unwrap_err();
        assert!(matches!(error, PluginCallError::Rejected(_)));
    }
}
