//! Who may talk to the local REST API.
//!
//! The API listens on 127.0.0.1, which every website open in the user's browser can also reach.
//! CORS limits which pages may read responses (and send JSON writes, which need a preflight), and
//! the Host check stops DNS-rebinding pages that resolve their own domain to 127.0.0.1.

use axum::{
    extract::Request,
    http::{header, HeaderValue, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use tower_http::cors::{AllowOrigin, CorsLayer};

/// Origins the Tauri webview loads the app from, per platform.
const APP_ORIGINS: [&str; 3] = [
    "tauri://localhost",       // macOS, iOS, Linux
    "http://tauri.localhost",  // Windows, Android
    "https://tauri.localhost", // Windows with `useHttpsScheme`
];

/// Vite dev server port (`vite.config.ts`), used by `tauri dev` and mobile dev on a LAN IP.
const DEV_SERVER_PORT: &str = "1420";

fn is_allowed_origin(origin: &str, allow_dev_server: bool) -> bool {
    if APP_ORIGINS.contains(&origin) {
        return true;
    }
    if !allow_dev_server {
        return false;
    }
    origin
        .strip_prefix("http://")
        .and_then(|authority| authority.rsplit_once(':'))
        .is_some_and(|(host, port)| port == DEV_SERVER_PORT && !host.is_empty())
}

pub fn cors_layer() -> CorsLayer {
    let allow_dev_server = cfg!(debug_assertions);
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin: &HeaderValue, _| {
            origin
                .to_str()
                .is_ok_and(|origin| is_allowed_origin(origin, allow_dev_server))
        }))
        .allow_methods([Method::GET, Method::POST, Method::DELETE])
        .allow_headers([header::CONTENT_TYPE])
}

fn is_loopback_host(host_header: &str) -> bool {
    let host = match host_header.strip_prefix('[') {
        // [::1]:8787
        Some(rest) => rest.split_once(']').map(|(host, _)| host).unwrap_or(rest),
        None => host_header.split_once(':').map(|(host, _)| host).unwrap_or(host_header),
    };
    matches!(host.to_ascii_lowercase().as_str(), "127.0.0.1" | "localhost" | "::1")
}

pub async fn require_loopback_host(request: Request, next: Next) -> Response {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    if !is_loopback_host(host) {
        return (StatusCode::FORBIDDEN, "Host not allowed").into_response();
    }
    next.run(request).await
}

#[cfg(test)]
mod tests {
    use super::{is_allowed_origin, is_loopback_host};

    #[test]
    fn allows_only_app_origins_in_release() {
        for origin in ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"] {
            assert!(is_allowed_origin(origin, false), "{origin}");
        }
        for origin in [
            "http://localhost:1420",
            "https://evil.example",
            "http://tauri.localhost.evil.example",
            "null",
            "",
        ] {
            assert!(!is_allowed_origin(origin, false), "{origin}");
        }
    }

    #[test]
    fn allows_vite_dev_server_in_debug() {
        for origin in ["http://localhost:1420", "http://127.0.0.1:1420", "http://192.168.1.20:1420"] {
            assert!(is_allowed_origin(origin, true), "{origin}");
        }
        for origin in ["https://evil.example:1420", "http://localhost:3000", "http://:1420"] {
            assert!(!is_allowed_origin(origin, true), "{origin}");
        }
    }

    #[test]
    fn host_check_accepts_only_loopback() {
        for host in ["127.0.0.1:8787", "localhost:8787", "LOCALHOST", "[::1]:8787", "127.0.0.1"] {
            assert!(is_loopback_host(host), "{host}");
        }
        for host in ["evil.example:8787", "192.168.1.20:8787", "127.0.0.1.evil.example", ""] {
            assert!(!is_loopback_host(host), "{host}");
        }
    }
}
