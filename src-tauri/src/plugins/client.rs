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

use super::{address::parse_plugin_address, network::PublicOnlyResolver, sanitize::sanitize_reply};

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

/// Calls `action` on the plugin at `endpoint` with `body` (ignored for metadata).
pub fn call_plugin(
    endpoint: &str,
    action: PluginAction,
    body: &Value,
) -> Result<Value, PluginCallError> {
    let address = parse_plugin_address(endpoint).map_err(PluginCallError::Rejected)?;
    let url = format!("{}/{}", address.endpoint, action.path());

    let result = if action == PluginAction::Metadata {
        agent().get(&url).header("Accept", "application/json").call()
    } else {
        let payload = serde_json::to_vec(body)
            .map_err(|error| PluginCallError::Rejected(error.to_string()))?;
        if payload.len() > MAX_BODY_BYTES {
            return Err(PluginCallError::Rejected("The request is too large".to_string()));
        }
        agent()
            .post(&url)
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .send(&payload[..])
    };
    let mut response = result.map_err(|error| match error {
        ureq::Error::HostNotFound => PluginCallError::Failed(
            "The plugin's address couldn't be found or isn't on the public internet".to_string(),
        ),
        other => PluginCallError::Failed(format!("Couldn't reach the plugin: {other}")),
    })?;

    let status = response.status();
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
