//! New app releases on GitHub: the latest stable one or, for who wants betas, the newest of all
//! recent ones, prereleases included. Until the user chooses (Settings → About), a prerelease
//! build (`3.1.0-beta.1`) gets betas and a stable one doesn't. The app downloads nothing itself: it shows the notes and has the browser download this system's installer, or
//! opens the release page when the release has none for it.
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

/// The installer for this system, by the names release.yml gives them; none for a system that
/// isn't built. `appimage`: on Linux, whether the AppImage fits better than the .deb.
fn installer_name(os: &str, arch: &str, appimage: bool, version: &Version) -> Option<String> {
    let suffix = match (os, arch) {
        ("macos", _) => "mac-universal.dmg",
        // Windows on ARM runs the x64 build
        ("windows", _) => "windows-x64-setup.exe",
        ("android", "aarch64") => "android-arm64.apk",
        ("linux", "x86_64") if appimage => "linux-x86_64.AppImage",
        ("linux", "x86_64") => "linux-amd64.deb",
        _ => return None,
    };
    Some(format!("Comic-Universe-{version}-{suffix}"))
}

/// Whether to update with the AppImage: it is what runs now, or this Linux doesn't use .deb.
fn prefers_appimage() -> bool {
    std::env::var_os("APPIMAGE").is_some() || !std::path::Path::new("/usr/bin/dpkg").exists()
}

fn this_installer(version: &Version) -> Option<String> {
    installer_name(std::env::consts::OS, std::env::consts::ARCH, prefers_appimage(), version)
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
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
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

impl GithubRelease {
    fn has_installer(&self, version: &Version) -> bool {
        this_installer(version).is_some_and(|name| self.assets.iter().any(|asset| asset.name == name))
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseInfo {
    version: String,
    tag: String,
    newer: bool,
    notes: String,
    /// The release has an installer for this system, so it can be downloaded directly.
    installer: bool,
}

/// The installed app's version: the tag a release build was made from (`CU_RELEASE_TAG`, set by
/// release.yml), which names a prerelease (`v3.1.0-beta.1`) where the version files carry only
/// the number; otherwise the crate's. A development build says so: `3.1.0-dev`.
pub fn installed_version() -> &'static str {
    if cfg!(debug_assertions) {
        return concat!(env!("CARGO_PKG_VERSION"), "-dev");
    }
    option_env!("CU_RELEASE_TAG")
        .map(|tag| tag.strip_prefix('v').unwrap_or(tag))
        .filter(|v| Version::parse(v).is_ok())
        .unwrap_or(env!("CARGO_PKG_VERSION"))
}

fn is_prerelease(installed: &str) -> bool {
    Version::parse(installed).is_ok_and(|v| !v.pre.is_empty())
}

/// A development build is never out of date: its code is ahead of any release.
fn is_update(version: &Version, installed: &Version) -> bool {
    installed.pre.as_str() != "dev" && version.cmp_precedence(installed) == Ordering::Greater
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
        newer: is_update(&version, &installed),
        installer: release.has_installer(&version),
        version: version.to_string(),
        tag: release.tag_name,
        notes: release.body.unwrap_or_default(),
    }))
}

/// The check with betas: the highest release listed, prereleases included.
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
        newer: is_update(&version, &installed),
        installer: release.has_installer(&version),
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

/// `betas`: the user's choice; none follows the installed build.
fn wants_betas(betas: Option<bool>, installed: &str) -> bool {
    betas.unwrap_or_else(|| is_prerelease(installed))
}

#[tauri::command]
pub async fn check_release(betas: Option<bool>) -> Result<Option<ReleaseInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let installed = installed_version();
        if wants_betas(betas, installed) {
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

/// The tag must be a whole version, so a link made from it cannot leave the project's releases.
fn checked_tag(tag: &str) -> Result<Version, String> {
    parse_tag(tag).ok_or_else(|| "The release tag is not a version.".into())
}

fn release_url(tag: &str) -> Result<String, String> {
    checked_tag(tag)?;
    Ok(release_page(tag))
}

/// The address of a file of a release; the file's name is made here, never by the web view.
fn installer_url(tag: &str, name: impl Fn(&Version) -> Option<String>) -> Result<String, String> {
    let version = checked_tag(tag)?;
    let name = name(&version).ok_or("There is no installer for this system.")?;
    Ok(format!("https://github.com/{REPOSITORY}/releases/download/{tag}/{name}"))
}

#[tauri::command]
pub fn open_release(app: tauri::AppHandle, tag: String) -> Result<(), String> {
    let url = release_url(&tag)?;
    app.opener().open_url(url, None::<&str>).map_err(|error| error.to_string())
}

/// Has the browser download this system's installer.
#[tauri::command]
pub fn download_release(app: tauri::AppHandle, tag: String) -> Result<(), String> {
    let url = installer_url(&tag, this_installer)?;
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
    fn a_development_build_says_so_in_its_version() {
        let version = Version::parse(installed_version()).unwrap();
        assert_eq!(version.pre.as_str() == "dev", cfg!(debug_assertions));
    }

    #[test]
    fn newer_by_version_precedence() {
        for (tag, current, newer) in [
            ("v3.0.1", "3.0.0", true),
            ("v3.10.0", "3.9.0", true),
            ("v3.0.0", "3.0.1", false),
            ("v3.0.0", "3.0.0", false),
            ("v3.0.0", "3.0.0-beta.3", true),
            ("v3.1.0", "3.1.0-dev", false),
            ("v3.2.0", "3.1.0-dev", false),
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
    fn each_system_gets_its_installer() {
        let version = Version::parse("3.0.0-beta.10").unwrap();
        for (os, arch, appimage, file) in [
            ("macos", "aarch64", false, Some("mac-universal.dmg")),
            ("macos", "x86_64", true, Some("mac-universal.dmg")),
            ("windows", "x86_64", true, Some("windows-x64-setup.exe")),
            ("android", "aarch64", true, Some("android-arm64.apk")),
            ("android", "arm", true, None),
            ("linux", "x86_64", true, Some("linux-x86_64.AppImage")),
            ("linux", "x86_64", false, Some("linux-amd64.deb")),
            ("linux", "aarch64", false, None),
        ] {
            let name = installer_name(os, arch, appimage, &version);
            assert_eq!(name, file.map(|file| format!("Comic-Universe-3.0.0-beta.10-{file}")), "{os} {arch}");
        }
    }

    #[test]
    fn installers_are_offered_only_when_the_release_has_them() {
        let version = Version::parse("3.0.1").unwrap();
        let mut value: serde_json::Value = serde_json::from_slice(&release("v3.0.1")).unwrap();
        let offered = |value: &serde_json::Value| {
            decode_latest(200, &serde_json::to_vec(value).unwrap(), "3.0.0").unwrap().unwrap().installer
        };
        assert!(!offered(&value));
        value["assets"] = serde_json::json!([{"name": "other.zip"}]);
        assert!(!offered(&value));
        if let Some(name) = this_installer(&version) {
            value["assets"] = serde_json::json!([{"name": name}]);
            assert!(offered(&value));
        }
        let url = |tag: &str| installer_url(tag, |_| Some("file".into()));
        assert_eq!(url("v3.0.1").unwrap(), "https://github.com/comic-universe/comic-universe/releases/download/v3.0.1/file");
        assert!(url("v3.1.0-beta.1").unwrap().ends_with("/v3.1.0-beta.1/file"));
        for tag in ["https://example.com", "../../evil", "v3.0.1/evil", "v3.1.0-beta.1/evil", "v3.1.0-../evil"] {
            assert!(url(tag).is_err(), "{tag}");
        }
        assert!(installer_url("v3.0.1", |_| None).is_err());
    }

    #[test]
    fn links_stay_on_the_release_pages() {
        for tag in ["v3.0.1", "v3.0.1-beta.1"] {
            assert_eq!(release_url(tag).unwrap(), release_page(tag));
        }
        for tag in ["https://example.com", "../../evil", "v3.0.1?x=1", "v3.0.1/evil", "v3.0.1-beta.1?x=1", "3.0.1"] {
            assert!(release_url(tag).is_err(), "{tag}");
        }
    }

    #[test]
    fn betas_follow_the_choice_then_the_build() {
        assert!(!wants_betas(None, "3.0.0") && wants_betas(None, "3.1.0-beta.1"));
        assert!(wants_betas(Some(true), "3.0.0") && !wants_betas(Some(false), "3.1.0-beta.1"));

        let list = |tags: &[&str]| {
            let releases: Vec<_> = tags
                .iter()
                .map(|tag| serde_json::json!({"tag_name": tag, "prerelease": tag.contains('-')}))
                .collect();
            serde_json::to_vec(&releases).unwrap()
        };
        // a stable build that wants betas: a newer beta, never the ones before it
        let offered = |tags: &[&str]| {
            decode_list(200, &list(tags), "3.0.0").unwrap().filter(|info| info.newer).map(|info| info.tag)
        };
        assert_eq!(offered(&["v3.1.0-beta.1", "v3.0.0", "v3.0.0-beta.12"]), Some("v3.1.0-beta.1".into()));
        assert_eq!(offered(&["v3.0.0", "v3.0.0-beta.12"]), None);
        // a development build is offered nothing
        assert!(!decode_list(200, &list(&["v3.2.0-beta.1", "v3.1.0"]), "3.1.0-dev").unwrap().unwrap().newer);
        // a beta that no longer wants them waits for the stable that follows it
        assert!(!decode_latest(200, &release("v3.0.0"), "3.1.0-beta.1").unwrap().unwrap().newer);
        assert!(decode_latest(200, &release("v3.1.0"), "3.1.0-beta.1").unwrap().unwrap().newer);
    }
}
