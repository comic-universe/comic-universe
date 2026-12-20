//! Keeps plugin requests on the public internet.
//!
//! Checking the address's text isn't enough: a public domain can resolve to 127.0.0.1 or a
//! router's address (DNS rebinding). So the check also runs on every IP the app actually
//! connects to, redirects included.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use ureq::{
    config::Config,
    http::Uri,
    unversioned::{
        resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver},
        transport::NextTimeout,
    },
    Error,
};

/// Hosts that name this machine or the local network, by name or by IP.
pub fn is_local_host_name(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    if let Ok(ip) = host.parse::<IpAddr>() {
        return !is_public_ip(ip);
    }
    host == "localhost"
        || [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".intranet", ".corp"]
            .iter()
            .any(|suffix| host.ends_with(suffix))
}

/// Whether `ip` is on the public internet (not loopback, private, link-local, reserved...).
pub fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => is_public_v6(v6),
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || a == 0
        || (a == 100 && (64..128).contains(&b)) // carrier-grade NAT
        || (a == 192 && b == 0 && c == 0) // IETF protocol assignments
        || (a == 198 && (b == 18 || b == 19)) // benchmarking
        || a >= 240) // reserved
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_public_v4(v4);
    }
    let segments = ip.segments();
    // NAT64 (64:ff9b::/96) embeds an IPv4 address.
    if segments[0] == 0x64 && segments[1] == 0xff9b && segments[2..6] == [0, 0, 0, 0] {
        let [_, _, _, _, _, _, high, low] = segments;
        return is_public_v4(Ipv4Addr::from(((high as u32) << 16) | low as u32));
    }
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_multicast()
        || (segments[0] & 0xfe00) == 0xfc00 // unique local
        || (segments[0] & 0xffc0) == 0xfe80 // link-local
        || (segments[0] & 0xffc0) == 0xfec0 // site-local
        || (segments[0] == 0x2001 && segments[1] == 0x0db8) // documentation
        || segments[..6] == [0, 0, 0, 0, 0, 0]) // IPv4-compatible
}

/// Resolves like the default resolver, then drops every address that isn't public.
/// With `allow_local`, local addresses are kept (local plugin development builds only).
#[derive(Debug, Default)]
pub struct PublicOnlyResolver {
    inner: DefaultResolver,
    allow_local: bool,
}

impl PublicOnlyResolver {
    pub fn new(allow_local: bool) -> Self {
        Self { inner: DefaultResolver::default(), allow_local }
    }
}

impl Resolver for PublicOnlyResolver {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, Error> {
        let resolved = self.inner.resolve(uri, config, timeout)?;
        if self.allow_local {
            return Ok(resolved);
        }
        let mut public = self.empty();
        for address in resolved.iter().filter(|address| is_public_ip(address.ip())) {
            public.push(*address);
        }
        if public.is_empty() {
            return Err(Error::HostNotFound);
        }
        Ok(public)
    }
}

#[cfg(test)]
mod tests {
    use super::{is_local_host_name, is_public_ip};

    #[test]
    fn public_addresses() {
        for ip in ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"] {
            assert!(is_public_ip(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn non_public_addresses() {
        for ip in [
            "127.0.0.1",
            "0.0.0.0",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "192.0.0.8",
            "198.18.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "240.0.0.1",
            "::1",
            "::",
            "fc00::1",
            "fd12:3456::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.0.1",
            "64:ff9b::7f00:1",
            "2001:db8::1",
        ] {
            assert!(!is_public_ip(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn resolver_refuses_local_targets() {
        use ureq::unversioned::{resolver::Resolver, transport::NextTimeout};

        let uri: ureq::http::Uri = "https://localhost/api".parse().unwrap();
        let config = ureq::config::Config::default();
        let timeout = NextTimeout::default();
        assert!(super::PublicOnlyResolver::new(false).resolve(&uri, &config, timeout).is_err());
        assert!(super::PublicOnlyResolver::new(true).resolve(&uri, &config, timeout).is_ok());
    }

    #[test]
    fn local_host_names() {
        for host in ["localhost", "api.localhost", "nas.local", "[::1]", "10.0.0.1", "router.lan"] {
            assert!(is_local_host_name(host), "{host}");
        }
        for host in ["plugin.example.com", "93.184.216.34", "vercel.app"] {
            assert!(!is_local_host_name(host), "{host}");
        }
    }
}
