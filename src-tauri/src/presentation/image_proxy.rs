//! Fetches remote images (covers from plugin sources) on behalf of the webview.
//!
//! Some image hosts (e.g. uploads.mangadex.org) redirect any browser user agent to a bot
//! challenge, which an `<img>` can't pass, so the webview gets an HTML redirect and the image
//! is blocked. Fetching from Rust with a non-browser user agent sidesteps that.
//!
//! It also serves plain-http images (e.g. static.hq-now.com): Android blocks cleartext
//! requests from the webview, while Rust can fetch them (and follow their https redirect).

use std::net::IpAddr;
use std::time::Duration;

use axum::{
    extract::Query,
    http::{header, StatusCode, Uri},
    response::{IntoResponse, Redirect, Response},
};
use serde::Deserialize;

use crate::plugins::PublicOnlyResolver;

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
        ("url" = String, Query, description = "Remote http(s) image URL")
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

/// Response for a remote image the webview should load: https is redirected to (the webview
/// fetches and caches it), plain http goes through [`proxy_image`] (Android blocks cleartext).
pub fn remote_image_response(url: &str) -> Response {
    if url.starts_with("http://") {
        return Redirect::temporary(&format!("/api/proxy/image?url={}", encode_query_value(url)))
            .into_response();
    }
    Redirect::temporary(url).into_response()
}

fn encode_query_value(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len() * 3);
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

/// Only proxy public http(s) hosts: never local or private targets.
fn validate_remote_image_url(raw: &str) -> Result<(), String> {
    let uri: Uri = raw.trim().parse().map_err(|_| "Invalid URL".to_string())?;
    if !matches!(uri.scheme_str(), Some("https") | Some("http")) {
        return Err("Only http(s) URLs can be proxied".to_string());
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
    let config = ureq::Agent::config_builder()
        .user_agent(USER_AGENT)
        .max_redirects(3)
        // A proxy would be resolved instead of the image host, skipping the public-IP check.
        .proxy(None)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(15)))
        .timeout_recv_body(Some(Duration::from_secs(30)))
        .build();
    // Only public IPs, also after DNS and redirects: a public name can point at 127.0.0.1.
    let agent = ureq::Agent::with_parts(
        config,
        ureq::unversioned::transport::DefaultConnector::new(),
        PublicOnlyResolver::new(false),
    );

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
    use super::{encode_query_value, validate_remote_image_url};

    #[test]
    fn accepts_public_http_and_https_hosts() {
        assert!(validate_remote_image_url("https://uploads.mangadex.org/covers/a/b.jpg").is_ok());
        assert!(validate_remote_image_url("https://s4.anilist.co/file/cover.png?x=1").is_ok());
        assert!(validate_remote_image_url("http://static.hq-now.com/hqs/a.jpg").is_ok());
    }

    #[test]
    fn encodes_urls_as_query_values() {
        assert_eq!(
            encode_query_value("http://a.com/x y.jpg?a=1&b=2"),
            "http%3A%2F%2Fa.com%2Fx%20y.jpg%3Fa%3D1%26b%3D2"
        );
    }

    #[test]
    fn rejects_other_schemes_and_local_targets() {
        for url in [
            "http://localhost/a.jpg",
            "http://192.168.1.10/a.jpg",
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
