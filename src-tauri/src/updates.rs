//! New app releases on GitHub. A stable build looks at the latest stable release; a prerelease
//! build (`3.1.0-beta.1`) at every recent release, prereleases included. Nothing is downloaded:
//! the app shows the notes and opens the release page, where every platform's installer is.
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{cmp::Ordering, time::Duration};
use tauri_plugin_opener::OpenerExt;

const REPOSITORY: &str = "comic-universe/comic-universe";
const MAX_RESPONSE: u64 = 1024 * 1024;

fn latest_url() -> String {
    format!("https://api.github.com/repos/{REPOSITORY}/releases/latest")
}

/// Recent releases, prereleases included, newest first (drafts are not listed publicly).
fn list_url() -> String {
    format!("https://api.github.com/repos/{REPOSITORY}/releases?per_page=30")
}

fn release_page(tag: &str) -> String {
    format!("https://github.com/{REPOSITORY}/releases/tag/{tag}")
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    prerelease: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseInfo {
    version: String,
    tag: String,
    newer: bool,
    notes: String,
}

/// The installed app's version: the tag a release build was made from (`CU_RELEASE_TAG`, set by
/// release.yml), which names a prerelease (`v3.1.0-beta.1`) where the version files carry only
/// the number; otherwise the crate's.
pub fn installed_version() -> &'static str {
    option_env!("CU_RELEASE_TAG")
        .map(|tag| tag.strip_prefix('v').unwrap_or(tag))
        .filter(|v| Version::parse(v).is_ok())
        .unwrap_or(env!("CARGO_PKG_VERSION"))
}

fn is_prerelease(installed: &str) -> bool {
    Version::parse(installed).is_ok_and(|v| !v.pre.is_empty())
}

fn parse_tag(tag: &str) -> Option<Version> {
    Version::parse(tag.strip_prefix('v')?).ok()
}

fn stable_version(tag: &str) -> Result<Version, String> {
    let version = parse_tag(tag).ok_or("The release tag is not a version.")?;
    if !version.pre.is_empty() {
        return Err("The release tag is a prerelease.".into());
    }
    Ok(version)
}

fn decode_latest(status: u16, body: &[u8], current: &str) -> Result<Option<ReleaseInfo>, String> {
    if status == 404 {
        return Ok(None); // no release yet
    }
    if !(200..300).contains(&status) {
        return Err(format!("GitHub answered HTTP {status}."));
    }
    let release: GithubRelease =
        serde_json::from_slice(body).map_err(|_| "GitHub sent an invalid answer.".to_string())?;
    if release.draft || release.prerelease {
        return Ok(None);
    }
    let version = stable_version(&release.tag_name)?;
    let installed = Version::parse(current).map_err(|_| "The installed version is invalid.".to_string())?;
    Ok(Some(ReleaseInfo {
        newer: version.cmp_precedence(&installed) == Ordering::Greater,
        version: version.to_string(),
        tag: release.tag_name,
        notes: release.body.unwrap_or_default(),
    }))
}

/// A prerelease build's check: the highest release listed, prereleases included.
fn decode_list(status: u16, body: &[u8], current: &str) -> Result<Option<ReleaseInfo>, String> {
    if !(200..300).contains(&status) {
        return Err(format!("GitHub answered HTTP {status}."));
    }
    let releases: Vec<GithubRelease> =
        serde_json::from_slice(body).map_err(|_| "GitHub sent an invalid answer.".to_string())?;
    let installed = Version::parse(current).map_err(|_| "The installed version is invalid.".to_string())?;
    let newest = releases
        .into_iter()
        .filter(|release| !release.draft)
        .filter_map(|release| Some((parse_tag(&release.tag_name)?, release)))
        .max_by(|a, b| a.0.cmp_precedence(&b.0));
    Ok(newest.map(|(version, release)| ReleaseInfo {
        newer: version.cmp_precedence(&installed) == Ordering::Greater,
        version: version.to_string(),
        tag: release.tag_name,
        notes: release.body.unwrap_or_default(),
    }))
}

fn fetch(url: &str) -> Result<(u16, Vec<u8>), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .max_redirects(0)
        .http_status_as_error(false)
        .user_agent(concat!("comic-universe/", env!("CARGO_PKG_VERSION")))
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_global(Some(Duration::from_secs(15)))
        .build()
        .into();
    let mut response = agent
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .call()
        .map_err(|error| error.to_string())?;
    let status = response.status().as_u16();
    let body = response
        .body_mut()
        .with_config()
        .limit(MAX_RESPONSE)
        .read_to_vec()
        .map_err(|error| error.to_string())?;
    Ok((status, body))
}

#[tauri::command]
pub async fn check_release() -> Result<Option<ReleaseInfo>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let installed = installed_version();
        if is_prerelease(installed) {
            let (status, body) = fetch(&list_url())?;
            decode_list(status, &body, installed)
        } else {
            let (status, body) = fetch(&latest_url())?;
            decode_latest(status, &body, installed)
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn get_app_version() -> &'static str {
    installed_version()
}

/// A release's page: the tag must be a whole version (a stable one, unless this build is a
/// prerelease), so the link cannot leave the project's release pages.
fn release_url(tag: &str, prerelease: bool) -> Result<String, String> {
    if prerelease {
        parse_tag(tag).ok_or("The release tag is not a version.")?;
    } else {
        stable_version(tag)?;
    }
    Ok(release_page(tag))
}

#[tauri::command]
pub fn open_release(app: tauri::AppHandle, tag: String) -> Result<(), String> {
    let url = release_url(&tag, is_prerelease(installed_version()))?;
    app.opener().open_url(url, None::<&str>).map_err(|error| error.to_string())
}

/// The account page on the website, where the account's devices and synced data are managed.
const ACCOUNT_PAGE: &str = "https://www.comicuniverse.app/account";

/// Opens the website's account page in the browser (a fixed address: the web view can't pick).
#[tauri::command]
pub fn open_account_page(app: tauri::AppHandle) -> Result<(), String> {
    app.opener().open_url(ACCOUNT_PAGE, None::<&str>).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str) -> Vec<u8> {
        serde_json::to_vec(&serde_json::json!({"tag_name": tag, "draft": false, "prerelease": false})).unwrap()
    }

    #[test]
    fn newer_by_version_precedence() {
        for (tag, current, newer) in [
            ("v3.0.1", "3.0.0", true),
            ("v3.10.0", "3.9.0", true),
            ("v3.0.0", "3.0.1", false),
            ("v3.0.0", "3.0.0", false),
            ("v3.0.0", "3.0.0-beta.3", true),
        ] {
            let info = decode_latest(200, &release(tag), current).unwrap().unwrap();
            assert_eq!(info.newer, newer, "{tag} vs {current}");
        }
    }

    #[test]
    fn drafts_prereleases_and_failures() {
        for flag in ["draft", "prerelease"] {
            let mut value: serde_json::Value = serde_json::from_slice(&release("v3.1.0")).unwrap();
            value[flag] = true.into();
            let body = serde_json::to_vec(&value).unwrap();
            assert!(decode_latest(200, &body, "3.0.0").unwrap().is_none());
        }
        assert!(decode_latest(404, &[], "3.0.0").unwrap().is_none());
        for status in [403, 429, 500] {
            assert!(decode_latest(status, &[], "3.0.0").is_err());
        }
        for body in [b"{}".to_vec(), release("latest"), release("v3.1.0-beta.1")] {
            assert!(decode_latest(200, &body, "3.0.0").is_err());
        }
    }

    #[test]
    fn prereleases_see_newer_prereleases_and_the_final_release() {
        let list = |releases: &[(&str, bool)]| {
            serde_json::to_vec(
                &releases
                    .iter()
                    .map(|(tag, draft)| serde_json::json!({"tag_name": tag, "draft": draft, "prerelease": tag.contains('-')}))
                    .collect::<Vec<_>>(),
            )
            .unwrap()
        };
        let newest = |releases: &[(&str, bool)], current: &str| {
            decode_list(200, &list(releases), current).unwrap().map(|info| (info.tag, info.newer))
        };
        assert_eq!(newest(&[("v3.1.0", false), ("v3.1.0-beta.2", false)], "3.1.0-beta.2"), Some(("v3.1.0".into(), true)));
        assert_eq!(newest(&[("v3.1.0-beta.3", false), ("v3.0.0", false)], "3.1.0-beta.2"), Some(("v3.1.0-beta.3".into(), true)));
        assert_eq!(newest(&[("v3.1.0-beta.2", false)], "3.1.0-beta.2"), Some(("v3.1.0-beta.2".into(), false)));
        // the v2 (Electron) releases share the repository: they are never newer than 3.x
        assert_eq!(newest(&[("v2.0.2", false), ("v2.0.2-dev.13", false)], "3.0.0-beta.1"), Some(("v2.0.2".into(), false)));
        assert_eq!(newest(&[("v4.0.0", true), ("latest", false)], "3.1.0-beta.2"), None);
        assert!(is_prerelease("3.1.0-beta.2") && !is_prerelease("3.1.0"));
    }

    #[test]
    fn links_stay_on_the_release_pages() {
        assert_eq!(release_url("v3.0.1", false).unwrap(), release_page("v3.0.1"));
        for tag in ["https://example.com", "../../evil", "v3.0.1?x=1", "v3.0.1/evil", "v3.0.1-beta.1"] {
            assert!(release_url(tag, false).is_err(), "{tag}");
        }
        assert!(release_url("v3.0.1-beta.1", true).is_ok());
        for tag in ["https://example.com", "v3.0.1/evil", "3.0.1"] {
            assert!(release_url(tag, true).is_err(), "{tag}");
        }
    }
}
