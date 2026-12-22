use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, Default)]
#[serde(rename_all = "camelCase")]
pub struct ComicCover {
    pub remote_url: Option<String>,
    pub local_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, Default)]
#[serde(rename_all = "camelCase")]
pub struct ComicSource {
    pub plugin_id: Option<String>,
    pub plugin_tag: Option<String>,
    pub plugin_name: Option<String>,
    pub source_site_id: Option<String>,
    pub source_site_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ComicPage {
    pub index: usize,
    pub file_name: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, Default)]
#[serde(rename_all = "camelCase")]
pub struct OfflineChapterFile {
    pub available: bool,
    pub cbz_file: Option<String>,
    pub page_count: Option<usize>,
    pub size_bytes: Option<u64>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, Default)]
#[serde(rename_all = "camelCase")]
pub struct ChapterVariant {
    pub id: String,
    pub language: Option<String>,
    pub plugin_id: Option<String>,
    pub plugin_tag: Option<String>,
    pub plugin_name: Option<String>,
    pub chapter_site_id: Option<String>,
    pub chapter_site_url: Option<String>,
    #[serde(default)]
    pub pages: Vec<ComicPage>,
    pub offline: Option<OfflineChapterFile>,
    #[serde(default)]
    pub source_data: serde_json::Value,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, Default)]
#[serde(rename_all = "camelCase")]
pub struct ComicChapter {
    pub id: String,
    pub number: String,
    pub sort_key: Option<f64>,
    pub title: Option<String>,
    #[serde(default)]
    pub title_by_language: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub available_languages: Vec<String>,
    #[serde(default)]
    pub variants: Vec<ChapterVariant>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ComicMetadata {
    pub schema_version: u32,
    pub id: String,
    pub slug: String,
    pub title: String,
    pub description: Option<String>,
    pub publisher: Option<String>,
    pub status: Option<String>,
    pub content_type: Option<String>,
    pub cover: Option<ComicCover>,
    #[serde(default)]
    pub sources: Vec<ComicSource>,
    #[serde(default)]
    pub languages: Vec<String>,
    #[serde(default)]
    pub chapters: Vec<ComicChapter>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LibraryListItem {
    pub comic_id: String,
    pub slug: String,
    pub title: String,
    pub description_preview: Option<String>,
    pub cover_url: Option<String>,
    pub status: Option<String>,
    pub content_type: Option<String>,
    #[serde(default)]
    pub languages: Vec<String>,
    #[serde(default)]
    pub source_keys: Vec<String>,
    pub chapter_count: usize,
    pub offline_chapter_count: usize,
    pub metadata_path: String,
    pub updated_at: String,
}

/// A plugin as the library records it: comics name a plugin by its id and its tag, and older
/// comics may only have the tag.
#[derive(Debug, Clone, Copy)]
pub struct PluginRef<'a> {
    pub id: &'a str,
    pub tag: Option<&'a str>,
}

impl PluginRef<'_> {
    fn matches(&self, plugin_id: Option<&str>, plugin_tag: Option<&str>) -> bool {
        let same_id = plugin_id.is_some_and(|id| id.trim() == self.id);
        let same_tag = match (self.tag, plugin_tag) {
            (Some(own), Some(other)) => !own.trim().is_empty() && own.trim().eq_ignore_ascii_case(other.trim()),
            _ => false,
        };
        same_id || same_tag
    }
}

impl ChapterVariant {
    /// The plugin that gave this chapter. Comics added before 3.0.0-beta.6 saved the details
    /// plugin here for every chapter; the chapter's own data still names the right one.
    pub fn chapter_plugin(&self) -> (Option<&str>, Option<&str>) {
        let own = |key: &str| self.source_data.get(key).and_then(serde_json::Value::as_str);
        match own("pluginId") {
            Some(id) if !id.trim().is_empty() => (Some(id), own("pluginTag")),
            _ => (self.plugin_id.as_deref(), self.plugin_tag.as_deref()),
        }
    }
}

impl ComicMetadata {
    /// Whether the comic can't stay without this plugin: it gives the comic's details, or it is
    /// the only source of its chapters. Removing the plugin removes such comics with it.
    pub fn depends_on_plugin(&self, plugin: PluginRef<'_>) -> bool {
        let gives_details = !self.sources.is_empty()
            && self
                .sources
                .iter()
                .all(|source| plugin.matches(source.plugin_id.as_deref(), source.plugin_tag.as_deref()));

        let mut variants = self.chapters.iter().flat_map(|chapter| chapter.variants.iter()).peekable();
        let only_chapter_source = variants.peek().is_some()
            && variants.all(|variant| {
                let (id, tag) = variant.chapter_plugin();
                plugin.matches(id, tag)
            });

        gives_details || only_chapter_source
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source(id: Option<&str>, tag: &str) -> ComicSource {
        ComicSource {
            plugin_id: id.map(ToOwned::to_owned),
            plugin_tag: Some(tag.to_owned()),
            ..ComicSource::default()
        }
    }

    fn variant(id: &str, tag: &str) -> ChapterVariant {
        ChapterVariant {
            plugin_id: Some(id.to_owned()),
            plugin_tag: Some(tag.to_owned()),
            ..ChapterVariant::default()
        }
    }

    fn comic(sources: Vec<ComicSource>, variants: Vec<ChapterVariant>) -> ComicMetadata {
        ComicMetadata {
            schema_version: 1,
            id: "comic:test:x".into(),
            slug: "x".into(),
            title: "X".into(),
            description: None,
            publisher: None,
            status: None,
            content_type: None,
            cover: None,
            sources,
            languages: vec![],
            chapters: variants
                .into_iter()
                .map(|variant| ComicChapter {
                    variants: vec![variant],
                    ..ComicChapter::default()
                })
                .collect(),
            updated_at: String::new(),
        }
    }

    const MANGADEX: PluginRef<'static> = PluginRef {
        id: "plugin:mangadex.example/api",
        tag: Some("mangadex"),
    };

    #[test]
    fn a_comic_goes_with_the_plugin_that_gives_its_details() {
        let comic = comic(vec![source(Some(MANGADEX.id), "mangadex")], vec![]);
        assert!(comic.depends_on_plugin(MANGADEX));
    }

    #[test]
    fn a_comic_goes_with_its_only_source_of_chapters() {
        let comic = comic(
            vec![source(Some("plugin:anilist"), "anilist")],
            vec![variant(MANGADEX.id, "mangadex"), variant(MANGADEX.id, "mangadex")],
        );
        assert!(comic.depends_on_plugin(MANGADEX));
    }

    #[test]
    fn a_comic_with_chapters_from_another_plugin_stays() {
        let comic = comic(
            vec![source(Some("plugin:anilist"), "anilist")],
            vec![variant(MANGADEX.id, "mangadex"), variant("plugin:other.example", "other")],
        );
        assert!(!comic.depends_on_plugin(MANGADEX));
    }

    #[test]
    fn chapters_saved_under_the_details_plugin_count_for_their_real_plugin() {
        // Before 3.0.0-beta.6 every chapter was saved with the details plugin's id; the
        // chapter's own data names the plugin it came from.
        let mut saved = variant("plugin:anilist", "anilist");
        saved.source_data = serde_json::json!({ "pluginId": MANGADEX.id, "pluginTag": "mangadex" });
        let comic = comic(vec![source(Some("plugin:anilist"), "anilist")], vec![saved]);
        assert!(comic.depends_on_plugin(MANGADEX));
        // AniList still gives the details, so the comic goes with it too.
        assert!(comic.depends_on_plugin(PluginRef { id: "plugin:anilist", tag: Some("anilist") }));
    }

    #[test]
    fn older_comics_are_matched_by_tag() {
        let comic = comic(vec![source(None, "MangaDex")], vec![]);
        assert!(comic.depends_on_plugin(MANGADEX));
    }

    #[test]
    fn unrelated_and_empty_comics_stay() {
        assert!(!comic(vec![source(Some("plugin:anilist"), "anilist")], vec![]).depends_on_plugin(MANGADEX));
        assert!(!comic(vec![], vec![]).depends_on_plugin(MANGADEX));
        let no_tag = PluginRef { id: "plugin:a.example", tag: None };
        assert!(!comic(vec![source(None, "")], vec![]).depends_on_plugin(no_tag));
    }
}
