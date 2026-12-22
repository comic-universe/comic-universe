use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// A reading to send to the account, or one that came from it: where the user is in a chapter
/// and when they were there. The latest reading of a chapter wins on every device.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProgressChange {
    pub comic_id: String,
    pub chapter_id: String,
    pub page: u64,
    pub total_pages: u64,
    /// Marked unread: the chapter has no progress any more.
    #[serde(default)]
    pub cleared: bool,
    /// ISO 8601 in UTC with milliseconds, like the records' own timestamps, so they compare as
    /// text.
    pub read_at: String,
}
