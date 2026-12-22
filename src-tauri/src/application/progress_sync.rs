//! Reading progress and the account. Progress is saved on the device first, so reading works
//! offline; every local change is also queued (in `app_state`, one entry per chapter) until the
//! account has it. Readings that come from the account are applied without being queued again,
//! or two devices would send the same reading back and forth.

use serde_json::{json, Value};

use super::DocumentStore;
use crate::domain::{AppError, DbRecord, ProgressChange, Table};

const OUTBOX_PREFIX: &str = "progress_outbox:";
const OUTBOX_KIND: &str = "progress_outbox";
/// More than any library holds: lists are read whole.
const ALL: Option<u32> = Some(1_000_000);

fn outbox_id(chapter_id: &str) -> String {
    format!("{OUTBOX_PREFIX}{chapter_id}")
}

/// When a local record was read: `readAt` when it came from the account, otherwise the time it
/// was saved.
fn read_at_of(record: &DbRecord) -> String {
    record
        .data
        .get("readAt")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .unwrap_or(&record.updated_at)
        .to_string()
}

fn text(data: &Value, key: &str) -> Option<String> {
    data.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn count(data: &Value, key: &str) -> u64 {
    data.get(key)
        .and_then(|value| value.as_u64().or_else(|| value.as_f64().map(|n| n.max(0.0) as u64)))
        .unwrap_or(0)
}

/// The reading a local progress record holds, if it names its chapter and comic.
pub fn reading_of(record: &DbRecord) -> Option<ProgressChange> {
    Some(ProgressChange {
        comic_id: text(&record.data, "comicId")?,
        chapter_id: text(&record.data, "chapterId")?,
        page: count(&record.data, "page"),
        total_pages: count(&record.data, "totalPages"),
        cleared: false,
        read_at: read_at_of(record),
    })
}

fn queue(store: &dyn DocumentStore, change: &ProgressChange) -> Result<(), AppError> {
    let mut data = serde_json::to_value(change).map_err(|e| AppError::infrastructure(e.to_string()))?;
    data["kind"] = json!(OUTBOX_KIND);
    store.upsert(Table::AppState, Some(outbox_id(&change.chapter_id)), data)?;
    Ok(())
}

/// Saves a reading made on this device and queues it for the account. A `readAt` sent along is
/// dropped: a local reading happens now.
pub fn save_local(store: &dyn DocumentStore, id: Option<String>, mut data: Value) -> Result<DbRecord, AppError> {
    if let Some(fields) = data.as_object_mut() {
        fields.remove("readAt");
    }
    let record = store.upsert(Table::ReadProgress, id, data)?;
    if let Some(change) = reading_of(&record) {
        // The reading is saved either way; a failed queue only delays the account.
        if let Err(error) = queue(store, &change) {
            eprintln!("[progress-sync] couldn't queue {}: {error}", change.chapter_id);
        }
    }
    Ok(record)
}

/// Deletes a reading on this device (marked unread) and queues that for the account.
pub fn delete_local(store: &dyn DocumentStore, id: &str, now: &str) -> Result<bool, AppError> {
    let reading = store.get(Table::ReadProgress, id)?.as_ref().and_then(reading_of);
    let deleted = store.delete(Table::ReadProgress, id)?;
    if let (true, Some(reading)) = (deleted, reading) {
        let change = ProgressChange { page: 0, total_pages: 0, cleared: true, read_at: now.to_string(), ..reading };
        if let Err(error) = queue(store, &change) {
            eprintln!("[progress-sync] couldn't queue {}: {error}", change.chapter_id);
        }
    }
    Ok(deleted)
}

/// The readings waiting for the account.
pub fn pending(store: &dyn DocumentStore) -> Result<Vec<ProgressChange>, AppError> {
    Ok(store
        .find_by_json_field(Table::AppState, "$.kind", json!(OUTBOX_KIND), ALL)?
        .into_iter()
        .filter_map(|record| serde_json::from_value(record.data).ok())
        .collect())
}

/// The account has these readings: drop them from the queue, unless the chapter was read again
/// since (then the newer reading still goes, even within the same millisecond). Returns how many were dropped.
pub fn acknowledge(store: &dyn DocumentStore, sent: &[ProgressChange]) -> Result<usize, AppError> {
    let mut dropped = 0;
    for change in sent {
        let id = outbox_id(&change.chapter_id);
        let queued = store.get(Table::AppState, &id)?;
        let same = queued
            .and_then(|record| serde_json::from_value::<ProgressChange>(record.data).ok())
            .is_some_and(|queued| queued == *change);
        if same && store.delete(Table::AppState, &id)? {
            dropped += 1;
        }
    }
    Ok(dropped)
}

/// Queues every reading on this device, for its first sync with an account. Chapters already
/// queued keep their entry. Returns how many were queued.
pub fn queue_all(store: &dyn DocumentStore) -> Result<usize, AppError> {
    let mut queued = 0;
    for record in store.list(Table::ReadProgress, ALL, None)? {
        let Some(change) = reading_of(&record) else { continue };
        if store.get(Table::AppState, &outbox_id(&change.chapter_id))?.is_none() {
            queue(store, &change)?;
            queued += 1;
        }
    }
    Ok(queued)
}

/// Applies readings from the account where they are newer than what this device has, without
/// queueing them. Returns the comics whose progress changed.
pub fn apply_remote(store: &dyn DocumentStore, changes: &[ProgressChange]) -> Result<Vec<String>, AppError> {
    let mut comics = Vec::new();
    for change in changes {
        let queue_id = outbox_id(&change.chapter_id);
        if let Some(queued) = store
            .get(Table::AppState, &queue_id)?
            .and_then(|record| serde_json::from_value::<ProgressChange>(record.data).ok())
        {
            if queued.read_at >= change.read_at {
                continue; // read here more recently: that reading goes to the account
            }
            store.delete(Table::AppState, &queue_id)?;
        }

        let local = store.find_by_json_field(Table::ReadProgress, "$.chapterId", json!(change.chapter_id), Some(20))?;
        if local.iter().any(|record| read_at_of(record) >= change.read_at) {
            continue;
        }

        if change.cleared {
            for record in &local {
                store.delete(Table::ReadProgress, &record.id)?;
            }
            if local.is_empty() {
                continue;
            }
        } else {
            let id = local.first().map(|record| record.id.clone()).unwrap_or_else(|| change.chapter_id.clone());
            store.upsert(
                Table::ReadProgress,
                Some(id),
                json!({
                    "chapterId": change.chapter_id,
                    "comicId": change.comic_id,
                    "page": change.page,
                    "totalPages": change.total_pages,
                    "readAt": change.read_at,
                }),
            )?;
        }
        if !comics.contains(&change.comic_id) {
            comics.push(change.comic_id.clone());
        }
    }
    Ok(comics)
}

/// Now as ISO 8601 in UTC with milliseconds (`2026-12-22T10:00:00.000Z`), the format SQLite gives
/// the records' timestamps.
pub fn now_iso() -> String {
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0);
    iso_from_unix_millis(millis)
}

fn iso_from_unix_millis(millis: i64) -> String {
    let days = millis.div_euclid(86_400_000);
    let in_day = millis.rem_euclid(86_400_000);
    // Howard Hinnant's days-to-civil.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        in_day / 3_600_000,
        in_day / 60_000 % 60,
        in_day / 1000 % 60,
        in_day % 1000
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::sync::Mutex;

    /// A store in memory whose clock moves one second per write.
    #[derive(Default)]
    struct MemoryStore {
        rows: Mutex<BTreeMap<(String, String), DbRecord>>,
        clock: Mutex<i64>,
    }

    impl MemoryStore {
        fn tick(&self) -> String {
            let mut clock = self.clock.lock().expect("clock");
            *clock += 1000;
            iso_from_unix_millis(1_797_900_000_000 + *clock)
        }
        fn progress(&self) -> Vec<DbRecord> {
            self.list(Table::ReadProgress, None, None).expect("list")
        }
    }

    impl DocumentStore for MemoryStore {
        fn upsert(&self, table: Table, id: Option<String>, data: Value) -> Result<DbRecord, AppError> {
            let now = self.tick();
            let id = id.unwrap_or_else(|| format!("generated-{now}"));
            let mut rows = self.rows.lock().expect("rows");
            let created_at = rows
                .get(&(table.as_str().to_string(), id.clone()))
                .map(|record| record.created_at.clone())
                .unwrap_or_else(|| now.clone());
            let record = DbRecord { id: id.clone(), data, created_at, updated_at: now };
            rows.insert((table.as_str().to_string(), id), record.clone());
            Ok(record)
        }
        fn get(&self, table: Table, id: &str) -> Result<Option<DbRecord>, AppError> {
            Ok(self.rows.lock().expect("rows").get(&(table.as_str().to_string(), id.to_string())).cloned())
        }
        fn list(&self, table: Table, _limit: Option<u32>, _offset: Option<u32>) -> Result<Vec<DbRecord>, AppError> {
            Ok(self
                .rows
                .lock()
                .expect("rows")
                .iter()
                .filter(|((name, _), _)| name == table.as_str())
                .map(|(_, record)| record.clone())
                .collect())
        }
        fn find_by_json_field(&self, table: Table, path: &str, value: Value, _limit: Option<u32>) -> Result<Vec<DbRecord>, AppError> {
            let key = path.trim_start_matches("$.");
            Ok(self.list(table, None, None)?.into_iter().filter(|record| record.data.get(key) == Some(&value)).collect())
        }
        fn delete(&self, table: Table, id: &str) -> Result<bool, AppError> {
            Ok(self.rows.lock().expect("rows").remove(&(table.as_str().to_string(), id.to_string())).is_some())
        }
        fn mark_chapters_read_state(&self, _ids: &[String], _read: bool) -> Result<(usize, usize), AppError> {
            Ok((0, 0))
        }
    }

    fn reading(page: u64) -> Value {
        json!({ "chapterId": "chapter:c:1", "comicId": "comic:c", "page": page, "totalPages": 10 })
    }

    fn remote(page: u64, read_at: &str, cleared: bool) -> ProgressChange {
        ProgressChange {
            comic_id: "comic:c".into(),
            chapter_id: "chapter:c:1".into(),
            page,
            total_pages: 10,
            cleared,
            read_at: read_at.into(),
        }
    }

    #[test]
    fn a_local_reading_is_queued_until_the_account_has_it() {
        let store = MemoryStore::default();
        save_local(&store, Some("chapter:c:1".into()), reading(3)).expect("save");
        let queued = pending(&store).expect("pending");
        assert_eq!(queued.len(), 1);
        assert_eq!(queued[0].page, 3);
        assert_eq!(acknowledge(&store, &queued).expect("ack"), 1);
        assert!(pending(&store).expect("pending").is_empty());
    }

    #[test]
    fn a_newer_reading_stays_queued_after_an_older_one_is_acknowledged() {
        let store = MemoryStore::default();
        save_local(&store, Some("chapter:c:1".into()), reading(3)).expect("save");
        let sent = pending(&store).expect("pending");
        save_local(&store, Some("chapter:c:1".into()), reading(4)).expect("save again");
        assert_eq!(acknowledge(&store, &sent).expect("ack"), 0);
        assert_eq!(pending(&store).expect("pending")[0].page, 4);
    }

    #[test]
    fn a_read_at_sent_with_a_local_reading_is_dropped() {
        let store = MemoryStore::default();
        let mut data = reading(3);
        data["readAt"] = json!("2001-01-01T00:00:00.000Z");
        let record = save_local(&store, Some("chapter:c:1".into()), data).expect("save");
        assert!(record.data.get("readAt").is_none());
        assert_eq!(pending(&store).expect("pending")[0].read_at, record.updated_at);
    }

    #[test]
    fn marking_unread_queues_a_cleared_reading() {
        let store = MemoryStore::default();
        save_local(&store, Some("chapter:c:1".into()), reading(3)).expect("save");
        assert!(delete_local(&store, "chapter:c:1", "2030-01-01T00:00:00.000Z").expect("delete"));
        let queued = pending(&store).expect("pending");
        assert!(queued[0].cleared);
        assert_eq!(queued[0].read_at, "2030-01-01T00:00:00.000Z");
        assert!(store.progress().is_empty());
    }

    #[test]
    fn a_newer_remote_reading_is_applied_without_being_queued() {
        let store = MemoryStore::default();
        let comics = apply_remote(&store, &[remote(7, "2030-01-01T00:00:00.000Z", false)]).expect("apply");
        assert_eq!(comics, vec!["comic:c".to_string()]);
        let saved = store.progress();
        assert_eq!(saved[0].data["page"], 7);
        assert_eq!(read_at_of(&saved[0]), "2030-01-01T00:00:00.000Z");
        assert!(pending(&store).expect("pending").is_empty());
    }

    #[test]
    fn an_older_remote_reading_changes_nothing() {
        let store = MemoryStore::default();
        save_local(&store, Some("chapter:c:1".into()), reading(3)).expect("save");
        let comics = apply_remote(&store, &[remote(9, "2001-01-01T00:00:00.000Z", false)]).expect("apply");
        assert!(comics.is_empty());
        assert_eq!(store.progress()[0].data["page"], 3);
        assert_eq!(pending(&store).expect("pending").len(), 1);
    }

    #[test]
    fn a_newer_remote_reading_replaces_an_older_queued_one() {
        let store = MemoryStore::default();
        save_local(&store, Some("chapter:c:1".into()), reading(3)).expect("save");
        apply_remote(&store, &[remote(8, "2030-01-01T00:00:00.000Z", false)]).expect("apply");
        assert_eq!(store.progress()[0].data["page"], 8);
        assert!(pending(&store).expect("pending").is_empty());
    }

    #[test]
    fn a_newer_remote_unread_clears_the_chapter() {
        let store = MemoryStore::default();
        save_local(&store, Some("chapter:c:1".into()), reading(3)).expect("save");
        let comics = apply_remote(&store, &[remote(0, "2030-01-01T00:00:00.000Z", true)]).expect("apply");
        assert_eq!(comics.len(), 1);
        assert!(store.progress().is_empty());
        assert!(pending(&store).expect("pending").is_empty());
    }

    #[test]
    fn queue_all_queues_each_reading_once() {
        let store = MemoryStore::default();
        store.upsert(Table::ReadProgress, Some("chapter:c:1".into()), reading(2)).expect("seed");
        assert_eq!(queue_all(&store).expect("queue"), 1);
        assert_eq!(queue_all(&store).expect("queue again"), 0);
    }

    #[test]
    fn iso_times_match_sqlite_timestamps() {
        assert_eq!(iso_from_unix_millis(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_from_unix_millis(1_797_811_200_123), "2026-12-21T00:00:00.123Z");
        assert_eq!(iso_from_unix_millis(951_782_400_000), "2000-02-29T00:00:00.000Z");
        assert_eq!(now_iso().len(), "2026-12-21T00:00:00.123Z".len());
    }
}
