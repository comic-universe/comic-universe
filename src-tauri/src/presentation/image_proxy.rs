//! Fetches remote images (covers from plugin sources) on behalf of the webview.
//!
//! Some image hosts (e.g. uploads.mangadex.org) redirect any browser user agent to a bot
//! challenge, which an `<img>` can't pass, so the webview gets an HTML redirect and the image
//! is blocked. Fetching from Rust with a non-browser user agent sidesteps that.

use std::net::IpAddr;
use std::time::Duration;

use axum::{
    extract::Query,
    http::{header, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use serde::Deserialize;

const MAX_IMAGE_BYTES: u64 = 15 * 1024 * 1024;
const USER_AGENT: &str = concat!("comic-universe/", env!("CARGO_PKG_VERSION"));

#[derive(Debug, Deserialize)]
pub struct ImageProxyQuery {
    pub url: String,
}

#[utoipa::path(
    get,
    path = "/api/proxy/image",
    tag = "db",
    params(
        ("url" = String, Query, description = "Remote https image URL")
    ),
    responses(
        (status = 200, description = "Image bytes"),
        (status = 400, description = "URL not allowed"),
        (status = 502, description = "Remote fetch failed or did not return an image")
    )
)]
pub async fn proxy_image(Query(query): Query<ImageProxyQuery>) -> Result<Response, (StatusCode, String)> {
    fetch_remote_image(query.url).await
}

/// Validates `url`, fetches it off the async runtime and returns it as an image response.
pub async fn fetch_remote_image(url: String) -> Result<Response, (StatusCode, String)> {
    validate_remote_image_url(&url).map_err(|reason| (StatusCode::BAD_REQUEST, reason))?;

    let (content_type, bytes) = tokio::task::spawn_blocking(move || download_image(&url))
        .await
        .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))?
        .map_err(|reason| (StatusCode::BAD_GATEWAY, reason))?;

    Ok((
        [
            (header::CONTENT_TYPE, content_type),
            (header::CACHE_CONTROL, "public, max-age=86400".to_string()),
        ],
        bytes,
    )
        .into_response())
}

/// The API is reachable from any local origin, so only proxy public https hosts.
fn validate_remote_image_url(raw: &str) -> Result<(), String> {
    let uri: Uri = raw.trim().parse().map_err(|_| "Invalid URL".to_string())?;
    if uri.scheme_str() != Some("https") {
        return Err("Only https URLs can be proxied".to_string());
    }
    let host = uri.host().ok_or_else(|| "URL has no host".to_string())?;
    let bare_host = host.trim_start_matches('[').trim_end_matches(']');
    if bare_host.parse::<IpAddr>().is_ok() {
        return Err("IP address hosts are not allowed".to_string());
    }
    let lower = bare_host.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") || !lower.contains('.') {
        return Err("Local hosts are not allowed".to_string());
    }
    Ok(())
}

fn download_image(url: &str) -> Result<(String, Vec<u8>), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .user_agent(USER_AGENT)
        .max_redirects(3)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(15)))
        .timeout_recv_body(Some(Duration::from_secs(30)))
        .build()
        .into();

    let mut response = agent
        .get(url)
        .call()
        .map_err(|error| format!("Failed to fetch {url}: {error}"))?;

    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    if !content_type.starts_with("image/") {
        return Err(format!("{url} did not return an image (content-type: {content_type:?})"));
    }

    let bytes = response
        .body_mut()
        .with_config()
        .limit(MAX_IMAGE_BYTES)
        .read_to_vec()
        .map_err(|error| format!("Failed to read {url}: {error}"))?;
    Ok((content_type, bytes))
}

#[cfg(test)]
mod tests {
    use super::validate_remote_image_url;

    #[test]
    fn accepts_public_https_hosts() {
        assert!(validate_remote_image_url("https://uploads.mangadex.org/covers/a/b.jpg").is_ok());
        assert!(validate_remote_image_url("https://s4.anilist.co/file/cover.png?x=1").is_ok());
    }

    #[test]
    fn rejects_non_https_and_local_targets() {
        for url in [
            "http://uploads.mangadex.org/covers/a.jpg",
            "file:///etc/passwd",
            "https://localhost/x.png",
            "https://app.localhost/x.png",
            "https://127.0.0.1/x.png",
            "https://[::1]/x.png",
            "https://192.168.1.10/x.png",
            "https://intranet/x.png",
            "not a url",
        ] {
            assert!(validate_remote_image_url(url).is_err(), "{url} should be rejected");
        }
    }
}
