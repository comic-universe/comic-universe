//! A document store in memory, for the sync modules' tests.

use std::collections::BTreeMap;
use std::sync::Mutex;

use serde_json::Value;

use super::progress_sync::iso_from_unix_millis;
use super::DocumentStore;
use crate::domain::{AppError, DbRecord, Table};

/// A store in memory whose clock moves one second per write.
#[derive(Default)]
pub struct MemoryStore {
    rows: Mutex<BTreeMap<(String, String), DbRecord>>,
    clock: Mutex<i64>,
}

impl MemoryStore {
    fn tick(&self) -> String {
        let mut clock = self.clock.lock().expect("clock");
        *clock += 1000;
        iso_from_unix_millis(1_797_900_000_000 + *clock)
    }
    pub fn progress(&self) -> Vec<DbRecord> {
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
