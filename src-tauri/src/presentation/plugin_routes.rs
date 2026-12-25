//! Plugin installs and calls. The webview never talks to a plugin directly: it names an
//! installed plugin and an action, and Rust makes the request (see `crate::plugins`).

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::RestState;
use crate::application::DocumentService;
use crate::plugins::{
    announced_move, call_plugin, describe_plugin, has_tag, parse_plugin_address, PluginAction, PluginCallError,
    PluginConfigStore,
};

/// The plugins that ship with the app: their records can't be replaced by an install.
pub const BUILT_IN_PLUGINS: [(&str, &str); 1] =
    [("plugin:anilist", "https://comic-universe-plugin-anilist.vercel.app/api")];

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct InspectPluginBody {
    /// The address the user typed or a link supplied.
    pub address: String,
}

/// What the install screen shows before the user confirms.
#[derive(Debug, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PluginPreview {
    /// The id the plugin will be saved under (from its address).
    pub id: String,
    pub endpoint: String,
    /// The plugin's own description of itself, cleaned.
    #[schema(value_type = Object)]
    pub metadata: Value,
    /// The id of the installed plugin with this address, if any.
    pub installed_id: Option<String>,
    /// It ships with the app, so it can't be installed again over itself.
    pub built_in: bool,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CallPluginBody {
    pub plugin_id: String,
    #[schema(value_type = String)]
    pub action: PluginAction,
    #[serde(default)]
    #[schema(value_type = Object)]
    pub body: Value,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PluginMoveCheckBody {
    pub plugin_id: String,
}

/// Where an installed plugin says it moved, confirmed by the new address; null if it didn't.
#[derive(Debug, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PluginMoveCheck {
    pub moved_to: Option<String>,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MovePluginBody {
    pub plugin_id: String,
    pub address: String,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SavePluginConfigBody {
    pub plugin_id: String,
    /// What the plugin's setup page put in the install link, unchanged.
    pub config: String,
}

/// Which installed plugins have settings on this device. The settings themselves never leave Rust.
#[derive(Debug, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PluginConfigStatus {
    pub configured: Vec<String>,
}

fn rejected(message: impl Into<String>) -> (StatusCode, String) {
    (StatusCode::BAD_REQUEST, message.into())
}

fn call_error(error: PluginCallError) -> (StatusCode, String) {
    match error {
        PluginCallError::Rejected(message) => (StatusCode::BAD_REQUEST, message),
        PluginCallError::Failed(message) => (StatusCode::BAD_GATEWAY, message),
    }
}

async fn run_call(
    endpoint: String,
    action: PluginAction,
    body: Value,
    config: Option<String>,
) -> Result<Value, (StatusCode, String)> {
    tokio::task::spawn_blocking(move || call_plugin(&endpoint, action, &body, config.as_deref()))
        .await
        .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))?
        .map_err(call_error)
}

fn stored_endpoint(data: &Value) -> Option<String> {
    ["endpoint", "url"]
        .iter()
        .find_map(|key| data.get(*key).and_then(Value::as_str))
        .map(|value| value.trim().trim_end_matches('/').to_string())
}

/// Finds a plugin's address and asks it to describe itself, without installing anything.
/// `example.com` and `example.com/api` are both tried, since plugins usually live under /api.
#[utoipa::path(
    post,
    path = "/api/plugins/inspect",
    tag = "plugins",
    request_body = InspectPluginBody,
    responses(
        (status = 200, description = "What the plugin says about itself", body = PluginPreview),
        (status = 400, description = "Address not allowed"),
        (status = 502, description = "Not a plugin, or unreachable")
    )
)]
pub async fn inspect_plugin(
    State(state): State<RestState>,
    Json(payload): Json<InspectPluginBody>,
) -> Result<Json<PluginPreview>, (StatusCode, String)> {
    let mut raw = payload.address.trim().to_string();
    if !raw.contains("://") {
        raw = format!("https://{raw}");
    }
    let address = parse_plugin_address(&raw).map_err(rejected)?;

    let mut candidates = vec![address];
    if !candidates[0].endpoint.ends_with("/api") {
        let with_api = parse_plugin_address(&format!("{}/api", candidates[0].endpoint)).map_err(rejected)?;
        candidates.push(with_api);
    }

    let mut last_error = None;
    for candidate in candidates {
        match run_call(candidate.endpoint.clone(), PluginAction::Metadata, Value::Null, None).await {
            Ok(metadata) if metadata.is_object() => {
                let installed = state
                    .service
                    .list("plugins", Some(1000), None)
                    .map_err(super::internal_error)?
                    .into_iter()
                    .find(|record| {
                        record.id == candidate.id
                            || stored_endpoint(&record.data).as_deref() == Some(candidate.endpoint.as_str())
                    });
                let built_in = BUILT_IN_PLUGINS.iter().any(|(id, endpoint)| {
                    *endpoint == candidate.endpoint || installed.as_ref().is_some_and(|record| record.id == *id)
                });
                return Ok(Json(PluginPreview {
                    id: installed.as_ref().map(|record| record.id.clone()).unwrap_or(candidate.id),
                    endpoint: candidate.endpoint,
                    metadata,
                    installed_id: installed.map(|record| record.id),
                    built_in,
                }));
            }
            Ok(_) => last_error = Some((StatusCode::BAD_GATEWAY, "That address isn't a Comic Universe plugin".to_string())),
            Err(error) => last_error = Some(error),
        }
    }
    Err(last_error.unwrap_or_else(|| (StatusCode::BAD_GATEWAY, "Plugin not found".to_string())))
}

/// Calls an action on an installed plugin, at the address saved for it.
#[utoipa::path(
    post,
    path = "/api/plugins/call",
    tag = "plugins",
    request_body = CallPluginBody,
    responses(
        (status = 200, description = "The plugin's answer, cleaned"),
        (status = 400, description = "Unknown plugin or address not allowed"),
        (status = 502, description = "The plugin failed or couldn't be reached")
    )
)]
pub async fn call_installed_plugin(
    State(state): State<RestState>,
    Json(payload): Json<CallPluginBody>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let record = state
        .service
        .get("plugins", &payload.plugin_id)
        .map_err(super::internal_error)?
        .ok_or_else(|| rejected("That plugin isn't installed"))?;
    let endpoint = stored_endpoint(&record.data).ok_or_else(|| rejected("The plugin has no address"))?;
    let config = state.plugin_config.get(&record.id, &endpoint);
    Ok(Json(run_call(endpoint, payload.action, payload.body, config).await?))
}

fn is_built_in(plugin_id: &str) -> bool {
    BUILT_IN_PLUGINS.iter().any(|(id, _)| *id == plugin_id)
}

fn stored_tag(data: &Value) -> String {
    data.get("tag").and_then(Value::as_str).unwrap_or_default().trim().to_string()
}

/// Asks an installed plugin whether it moved. Nothing changes: `move_plugin` does it.
#[utoipa::path(
    post,
    path = "/api/plugins/moved",
    tag = "plugins",
    request_body = PluginMoveCheckBody,
    responses(
        (status = 200, description = "The new address, or null", body = PluginMoveCheck),
        (status = 400, description = "Unknown plugin"),
        (status = 502, description = "The plugin couldn't be reached")
    )
)]
pub async fn check_plugin_move(
    State(state): State<RestState>,
    Json(payload): Json<PluginMoveCheckBody>,
) -> Result<Json<PluginMoveCheck>, (StatusCode, String)> {
    let record = state
        .service
        .get("plugins", &payload.plugin_id)
        .map_err(super::internal_error)?
        .ok_or_else(|| rejected("That plugin isn't installed"))?;
    if is_built_in(&record.id) {
        return Ok(Json(PluginMoveCheck { moved_to: None }));
    }
    let endpoint = stored_endpoint(&record.data).ok_or_else(|| rejected("The plugin has no address"))?;
    let tag = stored_tag(&record.data);
    let moved_to = tokio::task::spawn_blocking(move || announced_move(&endpoint, &tag, describe_plugin))
        .await
        .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))?
        .map_err(call_error)?;
    Ok(Json(PluginMoveCheck { moved_to }))
}

/// Points an installed plugin to a new address, keeping its id, and with it its comics, downloads
/// and settings. The new address must answer with the same tag. Whoever calls this had the move
/// announced by the plugin, confirmed by the user or made on the account.
#[utoipa::path(
    post,
    path = "/api/plugins/move",
    tag = "plugins",
    request_body = MovePluginBody,
    responses(
        (status = 200, description = "The plugin at its new address", body = PluginPreview),
        (status = 400, description = "Unknown or built-in plugin, address not allowed, or another plugin"),
        (status = 502, description = "The new address couldn't be reached")
    )
)]
pub async fn move_plugin(
    State(state): State<RestState>,
    Json(payload): Json<MovePluginBody>,
) -> Result<Json<PluginPreview>, (StatusCode, String)> {
    let address = parse_plugin_address(&payload.address).map_err(rejected)?;
    let metadata = run_call(address.endpoint.clone(), PluginAction::Metadata, Value::Null, None).await?;
    apply_move(&state.service, &state.plugin_config, &payload.plugin_id, &address.endpoint, &metadata)?;
    Ok(Json(PluginPreview {
        id: payload.plugin_id.clone(),
        endpoint: address.endpoint,
        metadata,
        installed_id: Some(payload.plugin_id),
        built_in: false,
    }))
}

fn apply_move(
    service: &DocumentService,
    config: &PluginConfigStore,
    plugin_id: &str,
    endpoint: &str,
    metadata: &Value,
) -> Result<(), (StatusCode, String)> {
    let installed = service.list("plugins", Some(1000), None).map_err(super::internal_error)?;
    if is_built_in(plugin_id) {
        return Err(rejected("This plugin comes with the app"));
    }
    if installed
        .iter()
        .any(|record| record.id != plugin_id && stored_endpoint(&record.data).as_deref() == Some(endpoint))
    {
        return Err(rejected("Another plugin uses that address"));
    }
    let record = installed
        .into_iter()
        .find(|record| record.id == plugin_id)
        .ok_or_else(|| rejected("That plugin isn't installed"))?;
    if !has_tag(metadata, &stored_tag(&record.data)) {
        return Err(rejected("That address is another plugin"));
    }
    let from = stored_endpoint(&record.data).ok_or_else(|| rejected("The plugin has no address"))?;

    let mut data = record.data;
    let fields = data.as_object_mut().ok_or_else(|| rejected("The plugin's record is damaged"))?;
    // The account knows the plugin by the address it was first added by. Local ones (debug
    // builds) aren't on it.
    if !fields.contains_key("accountId") {
        if let Some(address) = from.strip_prefix("https://") {
            fields.insert("accountId".into(), Value::String(format!("plugin:{address}")));
        }
    }
    fields.remove("url");
    fields.remove("movePending");
    fields.insert("endpoint".into(), Value::String(endpoint.to_string()));

    // The settings first: the store only gives them out for the address it has.
    config
        .follow(plugin_id, &from, endpoint)
        .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error))?;
    service
        .upsert("plugins", Some(plugin_id.to_string()), data)
        .map_err(super::internal_error)?;
    Ok(())
}

/// An installed plugin's address and the settings this device keeps for it.
pub(super) fn installed_plugin(state: &RestState, plugin_id: &str) -> Result<(String, Option<String>), (StatusCode, String)> {
    let endpoint = installed_endpoint(state, plugin_id)?;
    let config = state.plugin_config.get(plugin_id, &endpoint);
    Ok((endpoint, config))
}

fn installed_endpoint(state: &RestState, plugin_id: &str) -> Result<String, (StatusCode, String)> {
    let record = state
        .service
        .get("plugins", plugin_id)
        .map_err(super::internal_error)?
        .ok_or_else(|| rejected("That plugin isn't installed"))?;
    stored_endpoint(&record.data).ok_or_else(|| rejected("The plugin has no address"))
}

/// Keeps the settings a plugin's setup page gave it, on this device only.
#[utoipa::path(
    post,
    path = "/api/plugins/config",
    tag = "plugins",
    request_body = SavePluginConfigBody,
    responses(
        (status = 200, description = "Saved", body = PluginConfigStatus),
        (status = 400, description = "Unknown plugin or settings not allowed")
    )
)]
pub async fn save_plugin_config(
    State(state): State<RestState>,
    Json(payload): Json<SavePluginConfigBody>,
) -> Result<Json<PluginConfigStatus>, (StatusCode, String)> {
    let endpoint = installed_endpoint(&state, &payload.plugin_id)?;
    state
        .plugin_config
        .set(&payload.plugin_id, &endpoint, &payload.config)
        .map_err(rejected)?;
    Ok(Json(configured_plugins(&state)?))
}

/// Forgets a plugin's settings on this device.
#[utoipa::path(
    delete,
    path = "/api/plugins/config/{plugin_id}",
    tag = "plugins",
    params(("plugin_id" = String, Path, description = "Installed plugin id")),
    responses((status = 200, description = "Forgotten", body = PluginConfigStatus))
)]
pub async fn forget_plugin_config(
    State(state): State<RestState>,
    Path(plugin_id): Path<String>,
) -> Result<Json<PluginConfigStatus>, (StatusCode, String)> {
    state
        .plugin_config
        .remove(&plugin_id)
        .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error))?;
    Ok(Json(configured_plugins(&state)?))
}

/// Which installed plugins have settings here.
#[utoipa::path(
    get,
    path = "/api/plugins/config",
    tag = "plugins",
    responses((status = 200, description = "Plugins with settings", body = PluginConfigStatus))
)]
pub async fn plugin_config_status(
    State(state): State<RestState>,
) -> Result<Json<PluginConfigStatus>, (StatusCode, String)> {
    Ok(Json(configured_plugins(&state)?))
}

fn configured_plugins(state: &RestState) -> Result<PluginConfigStatus, (StatusCode, String)> {
    let installed: Vec<(String, String)> = state
        .service
        .list("plugins", Some(1000), None)
        .map_err(super::internal_error)?
        .into_iter()
        .filter_map(|record| stored_endpoint(&record.data).map(|endpoint| (record.id, endpoint)))
        .collect();
    Ok(PluginConfigStatus { configured: state.plugin_config.configured(&installed) })
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use serde_json::json;

    use super::*;
    use crate::application::test_store::MemoryStore;

    const ID: &str = "plugin:old.example.com/api";
    const OLD: &str = "https://old.example.com/api";
    const NEW: &str = "https://new.example.com/api";

    fn installed(name: &str) -> (DocumentService, PluginConfigStore) {
        let service = DocumentService::new(Arc::new(MemoryStore::default()));
        let save = |id: &str, data: Value| service.upsert("plugins", Some(id.to_string()), data).unwrap();
        save(ID, json!({ "name": "Example", "tag": "example", "endpoint": OLD, "enabled": false, "movePending": true }));
        save("plugin:other.example.com/api", json!({ "tag": "other", "endpoint": "https://other.example.com/api" }));
        save("plugin:anilist", json!({ "tag": "anilist", "endpoint": BUILT_IN_PLUGINS[0].1 }));
        let dir = std::env::temp_dir().join(format!("cu-plugin-move-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        (service, PluginConfigStore::new(dir.join("plugin-config.json")))
    }

    #[test]
    fn a_moved_plugin_keeps_its_id_and_settings() {
        let (service, config) = installed("keeps");
        config.set(ID, OLD, "secret").unwrap();
        apply_move(&service, &config, ID, NEW, &json!({ "tag": "example" })).unwrap();

        let data = service.get("plugins", ID).unwrap().unwrap().data;
        assert_eq!(data["endpoint"], NEW);
        assert_eq!(data["accountId"], ID);
        assert_eq!(data["enabled"], false);
        assert!(data.get("movePending").is_none());
        assert_eq!(config.get(ID, NEW).as_deref(), Some("secret"));
        assert_eq!(config.get(ID, OLD), None);

        // Moving again keeps the id the account knows.
        apply_move(&service, &config, ID, "https://third.example.com/api", &json!({ "tag": "example" })).unwrap();
        assert_eq!(service.get("plugins", ID).unwrap().unwrap().data["accountId"], ID);
    }

    #[test]
    fn nothing_changes_when_a_move_is_refused() {
        let (service, config) = installed("refused");
        config.set(ID, OLD, "secret").unwrap();
        let example = json!({ "tag": "example" });
        for (id, address, metadata) in [
            (ID, NEW, json!({ "tag": "other" })),
            (ID, NEW, json!({})),
            (ID, "https://other.example.com/api", example.clone()),
            (ID, BUILT_IN_PLUGINS[0].1, example.clone()),
            ("plugin:anilist", NEW, json!({ "tag": "anilist" })),
            ("plugin:missing", NEW, example),
        ] {
            assert!(apply_move(&service, &config, id, address, &metadata).is_err(), "{id} {address}");
        }
        assert_eq!(service.get("plugins", ID).unwrap().unwrap().data["endpoint"], OLD);
        assert_eq!(config.get(ID, OLD).as_deref(), Some("secret"));
    }
}
