//! Which plugin addresses the app accepts, and the id each one gets.
//!
//! A plugin's id comes from its address, never from what a link or the plugin itself claims,
//! so installing one plugin can't overwrite another. The same address gives the same id on
//! every device.

use axum::http::Uri;

use super::network::is_local_host_name;

/// A plugin address that passed every check.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginAddress {
    /// `https://host[:port]/path`, without a trailing slash.
    pub endpoint: String,
    /// `plugin:host[:port]/path`.
    pub id: String,
}

/// Plain http to the plugin's own machine, for plugin authors running one locally.
fn allow_local_development() -> bool {
    cfg!(debug_assertions)
}

pub fn parse_plugin_address(raw: &str) -> Result<PluginAddress, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("The plugin address is empty".to_string());
    }
    if trimmed.len() > 300 {
        return Err("The plugin address is too long".to_string());
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("The plugin address has spaces or hidden characters".to_string());
    }
    // `?` and `#` would let an address swallow the action the app appends (`.../x?/search`).
    if trimmed.contains(['?', '#', '\\']) {
        return Err("The plugin address can't have a query or fragment".to_string());
    }

    let uri: Uri = trimmed.parse().map_err(|_| "That isn't a web address".to_string())?;
    let authority = uri.authority().ok_or_else(|| "The plugin address has no host".to_string())?;
    if authority.as_str().contains('@') {
        return Err("The plugin address can't contain a user name or password".to_string());
    }
    let host = authority.host().to_ascii_lowercase();
    let bare_host = host.trim_start_matches('[').trim_end_matches(']');
    let local = is_local_host_name(bare_host);

    match uri.scheme_str() {
        Some("https") => {}
        Some("http") if local && allow_local_development() => {}
        Some("http") => return Err("Plugins must use https".to_string()),
        _ => return Err("Plugins must use https".to_string()),
    }
    if local && !allow_local_development() {
        return Err("Plugins can't use local or private addresses".to_string());
    }
    if !local && bare_host.parse::<std::net::IpAddr>().is_ok() {
        return Err("Plugins need a domain name, not an IP address".to_string());
    }
    if !local && !bare_host.contains('.') {
        return Err("Plugins need a full domain name".to_string());
    }
    if !bare_host
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':'))
    {
        return Err("The plugin's domain has characters that aren't allowed".to_string());
    }

    let path = uri.path().trim_end_matches('/');
    if path.split('/').any(|segment| segment == ".." || segment == ".") {
        return Err("The plugin address can't contain . or .. segments".to_string());
    }
    if !path
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.' | '~'))
    {
        return Err("The plugin address has characters that aren't allowed".to_string());
    }

    let port = authority.port_u16().map(|port| format!(":{port}")).unwrap_or_default();
    let scheme = uri.scheme_str().unwrap_or("https");
    Ok(PluginAddress {
        endpoint: format!("{scheme}://{host}{port}{path}"),
        id: format!("plugin:{host}{port}{path}"),
    })
}

#[cfg(test)]
mod tests {
    use super::parse_plugin_address;

    #[test]
    fn accepts_public_https_and_normalizes() {
        let address = parse_plugin_address("  HTTPS://Plugin.Example.com/api/ ").unwrap();
        assert_eq!(address.endpoint, "https://plugin.example.com/api");
        assert_eq!(address.id, "plugin:plugin.example.com/api");

        let with_port = parse_plugin_address("https://plugin.example.com:8443").unwrap();
        assert_eq!(with_port.id, "plugin:plugin.example.com:8443");
    }

    #[test]
    fn rejects_unsafe_addresses() {
        for raw in [
            "",
            "http://plugin.example.com/api",
            "ftp://plugin.example.com",
            "javascript:alert(1)",
            "https://user:pass@plugin.example.com",
            "https://plugin.example.com/api?x=",
            "https://plugin.example.com/api#",
            "https://plugin.example.com/../admin",
            "https://plugin.example.com/a b",
            "https://93.184.216.34/api",
            "https://[2606:4700::1]/api",
            "https://intranet/api",
            "https://plugin.example.com/api%2F..",
        ] {
            assert!(parse_plugin_address(raw).is_err(), "{raw}");
        }
    }

    #[test]
    fn local_addresses_only_in_development() {
        for raw in [
            "https://localhost/api",
            "http://127.0.0.1:8787/api",
            "https://printer.local/api",
            "https://10.0.0.5/api",
        ] {
            assert_eq!(parse_plugin_address(raw).is_ok(), cfg!(debug_assertions), "{raw}");
        }
    }
}
