//! The About tab: what the app runs on, and the project's pages.
use crate::updates::installed_version;
use serde::{Deserialize, Serialize};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: &'static str,
    os: &'static str,
    arch: &'static str,
    tauri: &'static str,
    webview: Option<String>,
}

#[tauri::command]
pub fn get_app_info() -> AppInfo {
    AppInfo {
        version: installed_version(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        tauri: tauri::VERSION,
        webview: tauri::webview_version().ok(),
    }
}

/// The pages the app links to. The web view names one; the addresses are only here.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AppLink {
    Website,
    Source,
    Releases,
    Issues,
    Discord,
    Sponsor,
    License,
    Contributors,
    ThirdParty,
    ContentPolicy,
    Privacy,
}

fn link_url(link: AppLink) -> &'static str {
    match link {
        AppLink::Website => "https://www.comicuniverse.app",
        AppLink::Source => "https://github.com/comic-universe/comic-universe",
        AppLink::Releases => "https://github.com/comic-universe/comic-universe/releases",
        AppLink::Issues => "https://github.com/comic-universe/comic-universe/issues",
        AppLink::Discord => "https://discord.gg/gPsQkDGDfc",
        AppLink::Sponsor => "https://github.com/sponsors/PabloVSouza",
        AppLink::License => "https://github.com/comic-universe/comic-universe/blob/main/LICENSE",
        AppLink::Contributors => "https://github.com/comic-universe/comic-universe/blob/main/CONTRIBUTORS.md",
        AppLink::ThirdParty => "https://github.com/comic-universe/comic-universe/blob/main/THIRD-PARTY.md",
        AppLink::ContentPolicy => "https://www.comicuniverse.app/content-policy",
        AppLink::Privacy => "https://www.comicuniverse.app/privacy",
    }
}

#[tauri::command]
pub fn open_app_link(app: tauri::AppHandle, link: AppLink) -> Result<(), String> {
    app.opener().open_url(link_url(link), None::<&str>).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_go_by_the_names_the_interface_uses() {
        for name in [
            "website", "source", "releases", "issues", "discord", "sponsor", "license", "contributors",
            "thirdParty", "contentPolicy", "privacy",
        ] {
            let link: AppLink = serde_json::from_value(name.into()).unwrap();
            assert!(link_url(link).starts_with("https://"), "{name}");
        }
        assert!(serde_json::from_value::<AppLink>("https://example.com".into()).is_err());
    }
}
