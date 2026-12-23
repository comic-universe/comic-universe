//! Chapters from plugins kept for reading offline: queued on the downloads, then packed as the
//! chapter's CBZ in the library.

use std::{
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
};

use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

use super::{plugin_routes::installed_plugin, RestState};
use crate::{
    application::LibraryService,
    domain::{ChapterVariant, OfflineChapterFile},
    downloads::{DownloadHooks, DownloadRequest},
    infrastructure::build_variant_cbz_relative_path_from_parts,
};

/// Gives the downloads what they need from the app; unfinished chapters go on.
pub(super) fn connect(state: &RestState) {
    let (library, comics_dir, for_plugins) = (state.library_service.clone(), state.comics_dir.clone(), state.clone());
    // One chapter at a time: each reads the comic, changes it and saves it.
    let saving = Mutex::new(());
    state.downloads.connect(DownloadHooks {
        plugin: Box::new(move |plugin_id| installed_plugin(&for_plugins, plugin_id).ok()),
        keep_pages: Box::new(move |request, files| {
            let _one = saving.lock().unwrap_or_else(PoisonError::into_inner);
            keep_pages(&library, &comics_dir, request, files)
        }),
    });
}

/// What to download for a variant, when a plugin gives it (imported comics have their own pages).
pub(super) fn request_for(
    comic_id: &str,
    comic_title: &str,
    chapter_id: &str,
    chapter_number: &str,
    variant: &ChapterVariant,
) -> Option<DownloadRequest> {
    let filled = |value: &Option<String>| value.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(str::to_string);
    let is_link = |url: &str| url.starts_with("https://") || url.starts_with("http://");
    if variant.pages.iter().any(|page| !is_link(&page.url)) {
        return None;
    }
    Some(DownloadRequest {
        plugin_id: filled(&variant.plugin_id)?,
        chapter_site_id: filled(&variant.chapter_site_id)?,
        comic_id: Some(comic_id.to_string()),
        chapter_id: Some(chapter_id.to_string()),
        title: Some(format!("{comic_title} · {chapter_number}")),
        variant_id: Some(variant.id.clone()),
        pages: true,
    })
}

/// Queues it: as a file when the plugin gives files, as pages otherwise.
pub(super) fn queue(state: &RestState, mut request: DownloadRequest) -> Result<(), String> {
    let (endpoint, config) = installed_plugin(state, &request.plugin_id).map_err(|(_, message)| message)?;
    let record = state.service.get("plugins", &request.plugin_id).map_err(|error| error.to_string())?;
    request.pages = !record.is_some_and(|record| gives_files(&record.data));
    state.downloads.start(request, endpoint, config, true);
    Ok(())
}

fn gives_files(plugin: &serde_json::Value) -> bool {
    plugin.pointer("/features/files").and_then(serde_json::Value::as_bool) == Some(true)
}

fn keep_pages(
    library: &LibraryService,
    comics_dir: &Path,
    request: &DownloadRequest,
    files: &[PathBuf],
) -> Result<(), String> {
    let gone = || "The chapter isn't in the library anymore".to_string();
    let comic_id = request.comic_id.as_deref().ok_or_else(gone)?;
    let find = |comic: &mut crate::domain::ComicMetadata, change: &mut dyn FnMut(&str, &mut ChapterVariant)| {
        for chapter in &mut comic.chapters {
            for variant in &mut chapter.variants {
                if Some(&variant.id) == request.variant_id.as_ref() {
                    change(&chapter.number, variant);
                    return true;
                }
            }
        }
        false
    };

    let mut comic = library.get_comic(comic_id).map_err(|error| error.to_string())?.ok_or_else(gone)?;
    let comic_slug = comic.slug.clone();
    let mut relative = String::new();
    if !find(&mut comic, &mut |number, variant| {
        relative = build_variant_cbz_relative_path_from_parts(
            &comic_slug,
            number,
            variant.language.as_deref(),
            variant.plugin_tag.as_deref(),
            variant.plugin_id.as_deref(),
        );
    }) {
        return Err(gone());
    }
    let target = comics_dir.join(&comic_slug).join(&relative);
    let size_bytes = pack(&target, files).map_err(|error| format!("The chapter couldn't be saved: {error}"))?;

    // Read again: packing takes a while, and reading may have changed the comic meanwhile.
    let mut comic = library.get_comic(comic_id).map_err(|error| error.to_string())?.ok_or_else(gone)?;
    let now = super::now_unix_string();
    if !find(&mut comic, &mut |_, variant| {
        variant.offline = Some(OfflineChapterFile {
            available: true,
            cbz_file: Some(relative.clone()),
            page_count: Some(files.len()),
            size_bytes: Some(size_bytes),
            updated_at: Some(now.clone()),
        });
    }) {
        let _ = fs::remove_file(&target);
        return Err(gone());
    }
    comic.updated_at = now;
    library.save_comic(&comic).map_err(|error| error.to_string())?;
    Ok(())
}

/// Packs pages (named in order) as a CBZ, which only gets its name once whole.
fn pack(target: &Path, files: &[PathBuf]) -> Result<u64, Box<dyn std::error::Error>> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let partial = target.with_extension("cbz.part");
    let mut archive = ZipWriter::new(File::create(&partial)?);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for file in files {
        let name = file.file_name().ok_or("a page without a name")?.to_string_lossy();
        archive.start_file(name, options)?;
        archive.write_all(&fs::read(file)?)?;
    }
    archive.finish()?;
    fs::rename(&partial, target)?;
    Ok(fs::metadata(target)?.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_chapters_from_plugins_are_queued() {
        let mut variant = ChapterVariant {
            id: "v".into(),
            plugin_id: Some("p".into()),
            chapter_site_id: Some("c".into()),
            ..Default::default()
        };
        let request = request_for("comic", "Title", "ch", "3", &variant).unwrap();
        assert!(request.pages);
        assert_eq!(request.title.as_deref(), Some("Title · 3"));
        assert_eq!(request.variant_id.as_deref(), Some("v"));

        variant.pages = vec![crate::domain::ComicPage { index: 0, file_name: "1.png".into(), url: "pages/1.png".into() }];
        assert!(request_for("comic", "Title", "ch", "3", &variant).is_none(), "its pages are here already");
        variant.pages.clear();
        variant.chapter_site_id = Some(" ".into());
        assert!(request_for("comic", "Title", "ch", "3", &variant).is_none());
    }

    #[test]
    fn packs_pages_in_order() {
        let dir = std::env::temp_dir().join(format!("cu-pack-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let files: Vec<_> = ["00000.png", "00001.jpeg"].iter().map(|name| dir.join(name)).collect();
        for file in &files {
            fs::write(file, file.to_string_lossy().as_bytes()).unwrap();
        }
        let target = dir.join("chapters/3.cbz");
        let size = pack(&target, &files).unwrap();
        assert_eq!(size, fs::metadata(&target).unwrap().len());
        let archive = zip::ZipArchive::new(File::open(&target).unwrap()).unwrap();
        assert_eq!(archive.file_names().map(|name| name.unwrap().into_owned()).collect::<Vec<_>>(), ["00000.png", "00001.jpeg"]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_finished_chapter_is_offline_in_the_library() {
        use crate::domain::{ComicChapter, ComicMetadata};
        let dir = std::env::temp_dir().join(format!("cu-keep-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let comics = dir.join("comics");
        let store = crate::infrastructure::FilesystemComicLibraryStore::initialize(&dir.join("db"), &comics).unwrap();
        let library = LibraryService::new(std::sync::Arc::new(store));
        let variant = |id: &str| ChapterVariant {
            id: id.into(),
            plugin_id: Some("plugin:a".into()),
            language: Some(id.into()),
            chapter_site_id: Some(id.into()),
            ..Default::default()
        };
        library
            .save_comic(&ComicMetadata {
                schema_version: 1,
                id: "comic:a:1".into(),
                slug: "title".into(),
                title: "Title".into(),
                description: None,
                publisher: None,
                status: None,
                content_type: None,
                cover: None,
                sources: vec![],
                languages: vec![],
                chapters: vec![ComicChapter {
                    id: "ch".into(),
                    number: "3".into(),
                    variants: vec![variant("en"), variant("pt")],
                    ..Default::default()
                }],
                updated_at: "0".into(),
            })
            .unwrap();
        let page = dir.join("00000.png");
        fs::write(&page, b"page").unwrap();
        let request = request_for("comic:a:1", "Title", "ch", "3", &variant("pt")).unwrap();
        keep_pages(&library, &comics, &request, &[page.clone()]).unwrap();

        let comic = library.get_comic("comic:a:1").unwrap().unwrap();
        let [en, pt] = &comic.chapters[0].variants[..] else { panic!("two variants") };
        assert!(en.offline.is_none());
        let offline = pt.offline.as_ref().unwrap();
        assert_eq!((offline.available, offline.page_count), (true, Some(1)));
        assert!(crate::infrastructure::resolve_variant_cbz_path(&comics, &comic, pt).is_some_and(|path| path.is_file()));

        library.delete_comic("comic:a:1").unwrap();
        assert!(keep_pages(&library, &comics, &request, &[page]).is_err());
        assert!(!comics.join("title").exists(), "a removed comic doesn't come back");
        fs::remove_dir_all(&dir).unwrap();
    }
}
