//! Preferences and the account: how each comic is read (`comic-preferences:<comic id>`), the
//! defaults for every comic (`reading-preferences`) and search's plugin filter
//! (`search-preferences`), all in `app_state`. Like reading progress, a
//! change is saved here first and queued (one entry per scope) until the account has it; changes
//! from the account are applied without being queued again. The latest change wins.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::DocumentStore;
use crate::domain::{AppError, DbRecord, Table};

const COMIC_PREFIX: &str = "comic-preferences:";
const SEARCH_ID: &str = "search-preferences";
/// The account's scope for search; a comic's scope is its id.
const SEARCH_SCOPE: &str = "search";
const READING_ID: &str = "reading-preferences";
/// The account's scope for the default reading settings.
const READING_SCOPE: &str = "reading";
const OUTBOX_PREFIX: &str = "preferences_outbox:";
const OUTBOX_KIND: &str = "preferences_outbox";
/// When a preference came from the account: kept in the record to compare with later changes.
const CHANGED_AT: &str = "changedAt";
const ALL: Option<u32> = Some(1_000_000);

/// A preference as the account keeps it: the scope (a comic id, or `search`), its settings, and
/// when they changed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PreferenceChange {
    pub scope: String,
    #[schema(value_type = Object)]
    pub data: Value,
    pub changed_at: String,
}

/// Whether an `app_state` record id holds a preference that goes to the account.
pub fn is_preference_id(id: &str) -> bool {
    id == SEARCH_ID
        || id == READING_ID
        || id.strip_prefix(COMIC_PREFIX).is_some_and(|comic| !comic.is_empty())
}

fn scope_of(id: &str) -> Option<String> {
    if id == SEARCH_ID {
        return Some(SEARCH_SCOPE.to_string());
    }
    if id == READING_ID {
        return Some(READING_SCOPE.to_string());
    }
    id.strip_prefix(COMIC_PREFIX).filter(|comic| !comic.is_empty()).map(ToOwned::to_owned)
}

/// The local record id and `scopeId` for an account scope.
fn local_of(scope: &str) -> (String, String) {
    if scope == SEARCH_SCOPE {
        (SEARCH_ID.to_string(), SEARCH_ID.to_string())
    } else if scope == READING_SCOPE {
        (READING_ID.to_string(), READING_ID.to_string())
    } else {
        (format!("{COMIC_PREFIX}{scope}"), scope.to_string())
    }
}

fn outbox_id(scope: &str) -> String {
    format!("{OUTBOX_PREFIX}{scope}")
}

fn changed_at_of(record: &DbRecord) -> String {
    record
        .data
        .get(CHANGED_AT)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .unwrap_or(&record.updated_at)
        .to_string()
}

/// The settings to send: the record's data without the local bookkeeping.
fn settings_of(data: &Value) -> Value {
    let mut settings = data.as_object().cloned().unwrap_or_default();
    settings.remove("scopeId");
    settings.remove(CHANGED_AT);
    Value::Object(settings)
}

fn change_of(record: &DbRecord) -> Option<PreferenceChange> {
    Some(PreferenceChange {
        scope: scope_of(&record.id)?,
        data: settings_of(&record.data),
        changed_at: changed_at_of(record),
    })
}

fn queue(store: &dyn DocumentStore, change: &PreferenceChange) -> Result<(), AppError> {
    let mut data = serde_json::to_value(change).map_err(|e| AppError::infrastructure(e.to_string()))?;
    data["kind"] = json!(OUTBOX_KIND);
    store.upsert(Table::AppState, Some(outbox_id(&change.scope)), data)?;
    Ok(())
}

/// Saves a preference changed on this device and queues it for the account. The new settings
/// join the ones already saved (a screen that changes one setting keeps the others).
pub fn save_local(store: &dyn DocumentStore, id: &str, data: Value) -> Result<DbRecord, AppError> {
    let Some(changes) = data.as_object() else {
        return Err(AppError::Validation("Expected data to be a JSON object".to_string()));
    };
    let mut merged: Map<String, Value> = store
        .get(Table::AppState, id)?
        .and_then(|record| record.data.as_object().cloned())
        .unwrap_or_default();
    for (key, value) in changes {
        merged.insert(key.clone(), value.clone());
    }
    // A local change happens now: the time a remote change carried no longer applies.
    merged.remove(CHANGED_AT);

    let record = store.upsert(Table::AppState, Some(id.to_string()), Value::Object(merged))?;
    if let Some(change) = change_of(&record) {
        if let Err(error) = queue(store, &change) {
            eprintln!("[preferences-sync] couldn't queue {}: {error}", change.scope);
        }
    }
    Ok(record)
}

/// The preferences waiting for the account.
pub fn pending(store: &dyn DocumentStore) -> Result<Vec<PreferenceChange>, AppError> {
    Ok(store
        .find_by_json_field(Table::AppState, "$.kind", json!(OUTBOX_KIND), ALL)?
        .into_iter()
        .filter_map(|record| serde_json::from_value(record.data).ok())
        .collect())
}

/// The account has these: drop them from the queue, unless they changed again since.
pub fn acknowledge(store: &dyn DocumentStore, sent: &[PreferenceChange]) -> Result<usize, AppError> {
    let mut dropped = 0;
    for change in sent {
        let id = outbox_id(&change.scope);
        let same = store
            .get(Table::AppState, &id)?
            .and_then(|record| serde_json::from_value::<PreferenceChange>(record.data).ok())
            .is_some_and(|queued| queued == *change);
        if same && store.delete(Table::AppState, &id)? {
            dropped += 1;
        }
    }
    Ok(dropped)
}

/// Queues every preference on this device, for its first sync with an account.
pub fn queue_all(store: &dyn DocumentStore) -> Result<usize, AppError> {
    let mut queued = 0;
    for record in store.list(Table::AppState, ALL, None)? {
        if !is_preference_id(&record.id) {
            continue;
        }
        let Some(change) = change_of(&record) else { continue };
        if store.get(Table::AppState, &outbox_id(&change.scope))?.is_none() {
            queue(store, &change)?;
            queued += 1;
        }
    }
    Ok(queued)
}

/// Applies preferences from the account where they are newer than this device's, without
/// queueing them. Returns the scopes that changed.
pub fn apply_remote(store: &dyn DocumentStore, changes: &[PreferenceChange]) -> Result<Vec<String>, AppError> {
    let mut applied = Vec::new();
    for change in changes {
        let queue_id = outbox_id(&change.scope);
        if let Some(queued) = store
            .get(Table::AppState, &queue_id)?
            .and_then(|record| serde_json::from_value::<PreferenceChange>(record.data).ok())
        {
            if queued.changed_at >= change.changed_at {
                continue; // changed here more recently: that change goes to the account
            }
            store.delete(Table::AppState, &queue_id)?;
        }

        let (id, scope_id) = local_of(&change.scope);
        if let Some(local) = store.get(Table::AppState, &id)? {
            if changed_at_of(&local) >= change.changed_at {
                continue;
            }
        }
        let mut data = change.data.as_object().cloned().unwrap_or_default();
        data.insert("scopeId".to_string(), json!(scope_id));
        data.insert(CHANGED_AT.to_string(), json!(change.changed_at));
        store.upsert(Table::AppState, Some(id), Value::Object(data))?;
        applied.push(change.scope.clone());
    }
    Ok(applied)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::test_store::MemoryStore;

    const COMIC: &str = "comic-preferences:comic:c";

    fn remote(mode: &str, changed_at: &str) -> PreferenceChange {
        PreferenceChange {
            scope: "comic:c".into(),
            data: json!({ "readingMode": mode }),
            changed_at: changed_at.into(),
        }
    }

    #[test]
    fn only_comic_and_search_preferences_sync() {
        assert!(is_preference_id(COMIC));
        assert!(is_preference_id("search-preferences"));
        assert!(is_preference_id("reading-preferences"));
        assert_eq!(scope_of("reading-preferences").as_deref(), Some("reading"));
        assert_eq!(local_of("reading").0, "reading-preferences");
        assert!(!is_preference_id("comic-preferences:"));
        assert!(!is_preference_id("account_session"));
        assert!(!is_preference_id("progress_outbox:chapter:c:1"));
    }

    #[test]
    fn changing_one_setting_keeps_the_others() {
        let store = MemoryStore::default();
        save_local(&store, COMIC, json!({ "scopeId": "comic:c", "readingMode": "vertical", "readingDirection": "rtl" }))
            .expect("save");
        let record = save_local(&store, COMIC, json!({ "scopeId": "comic:c", "chapterLanguageMode": "pt-br" }))
            .expect("save language");
        assert_eq!(record.data["readingMode"], "vertical");
        assert_eq!(record.data["readingDirection"], "rtl");
        assert_eq!(record.data["chapterLanguageMode"], "pt-br");
    }

    #[test]
    fn a_local_change_is_queued_with_its_scope_until_acknowledged() {
        let store = MemoryStore::default();
        save_local(&store, COMIC, json!({ "scopeId": "comic:c", "readingMode": "vertical" })).expect("save");
        save_local(&store, "search-preferences", json!({ "scopeId": "search-preferences", "disabledPluginIds": ["plugin:anilist"] }))
            .expect("save search");
        let queued = pending(&store).expect("pending");
        let scopes: Vec<_> = queued.iter().map(|change| change.scope.as_str()).collect();
        assert!(scopes.contains(&"comic:c") && scopes.contains(&"search"));
        let comic = queued.iter().find(|change| change.scope == "comic:c").expect("comic");
        assert_eq!(comic.data, json!({ "readingMode": "vertical" }));
        assert_eq!(acknowledge(&store, &queued).expect("ack"), 2);
        assert!(pending(&store).expect("pending").is_empty());
    }

    #[test]
    fn a_change_made_after_sending_stays_queued() {
        let store = MemoryStore::default();
        save_local(&store, COMIC, json!({ "readingMode": "vertical" })).expect("save");
        let sent = pending(&store).expect("pending");
        save_local(&store, COMIC, json!({ "readingMode": "horizontal" })).expect("save again");
        assert_eq!(acknowledge(&store, &sent).expect("ack"), 0);
        assert_eq!(pending(&store).expect("pending")[0].data["readingMode"], "horizontal");
    }

    #[test]
    fn a_newer_remote_change_is_applied_without_being_queued() {
        let store = MemoryStore::default();
        let applied = apply_remote(&store, &[remote("vertical", "2030-01-01T00:00:00.000Z")]).expect("apply");
        assert_eq!(applied, vec!["comic:c".to_string()]);
        let record = store.get(Table::AppState, COMIC).expect("get").expect("record");
        assert_eq!(record.data["readingMode"], "vertical");
        assert_eq!(record.data["scopeId"], "comic:c");
        assert!(pending(&store).expect("pending").is_empty());
    }

    #[test]
    fn an_older_remote_change_does_nothing() {
        let store = MemoryStore::default();
        save_local(&store, COMIC, json!({ "readingMode": "horizontal" })).expect("save");
        let applied = apply_remote(&store, &[remote("vertical", "2001-01-01T00:00:00.000Z")]).expect("apply");
        assert!(applied.is_empty());
        let record = store.get(Table::AppState, COMIC).expect("get").expect("record");
        assert_eq!(record.data["readingMode"], "horizontal");
        assert_eq!(pending(&store).expect("pending").len(), 1);
    }

    #[test]
    fn search_preferences_come_back_under_their_local_id() {
        let store = MemoryStore::default();
        let change = PreferenceChange {
            scope: "search".into(),
            data: json!({ "disabledPluginIds": ["plugin:anilist"] }),
            changed_at: "2030-01-01T00:00:00.000Z".into(),
        };
        apply_remote(&store, &[change]).expect("apply");
        let record = store.get(Table::AppState, "search-preferences").expect("get").expect("record");
        assert_eq!(record.data["scopeId"], "search-preferences");
        assert_eq!(record.data["disabledPluginIds"], json!(["plugin:anilist"]));
    }

    #[test]
    fn a_local_change_after_a_remote_one_goes_out_with_its_own_time() {
        let store = MemoryStore::default();
        apply_remote(&store, &[remote("vertical", "2001-01-01T00:00:00.000Z")]).expect("apply");
        let record = save_local(&store, COMIC, json!({ "readingDirection": "rtl" })).expect("save");
        assert!(record.data.get("changedAt").is_none());
        let queued = pending(&store).expect("pending");
        assert_eq!(queued[0].changed_at, record.updated_at);
        assert_eq!(queued[0].data, json!({ "readingMode": "vertical", "readingDirection": "rtl" }));
    }

    #[test]
    fn queue_all_queues_each_preference_once() {
        let store = MemoryStore::default();
        store.upsert(Table::AppState, Some(COMIC.into()), json!({ "readingMode": "vertical" })).expect("seed");
        store.upsert(Table::AppState, Some("account_session".into()), json!({ "token": "x" })).expect("seed other");
        assert_eq!(queue_all(&store).expect("queue"), 1);
        assert_eq!(queue_all(&store).expect("queue again"), 0);
    }
}
