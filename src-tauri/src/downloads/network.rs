//! Whether torrents may run now, by the user's choice ("Wi-Fi only" or "any connection").
//!
//! "Wi-Fi only" means not on a metered connection, as Android defines it (mobile data, or a
//! Wi-Fi the user marked as metered). Desktops have no such signal the app can read, so there
//! the choice changes nothing.

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub enum TorrentNetwork {
    WifiOnly,
    Any,
}

impl Default for TorrentNetwork {
    /// Torrents can use a lot of data: off mobile data unless the user allows it.
    fn default() -> Self {
        Self::WifiOnly
    }
}

pub fn torrents_allowed(choice: TorrentNetwork) -> bool {
    match choice {
        TorrentNetwork::Any => true,
        // Unknown counts as metered: better to wait than to spend someone's data.
        TorrentNetwork::WifiOnly => !on_metered_connection().unwrap_or(cfg!(target_os = "android")),
    }
}

#[cfg(target_os = "android")]
fn on_metered_connection() -> Option<bool> {
    use jni::{objects::JObject, JavaVM};

    let context = ndk_context::android_context();
    // SAFETY: the VM and the activity come from ndk-context, which Tauri sets up at start and
    // keeps alive for the whole process.
    let vm = unsafe { JavaVM::from_raw(context.vm().cast()) }.ok()?;
    let mut env = vm.attach_current_thread().ok()?;
    let activity = unsafe { JObject::from_raw(context.context().cast()) };
    let name = env.new_string("connectivity").ok()?;
    let manager = env
        .call_method(&activity, "getSystemService", "(Ljava/lang/String;)Ljava/lang/Object;", &[(&name).into()])
        .ok()?
        .l()
        .ok()?;
    if manager.is_null() {
        return None;
    }
    env.call_method(&manager, "isActiveNetworkMetered", "()Z", &[]).ok()?.z().ok()
}

#[cfg(not(target_os = "android"))]
fn on_metered_connection() -> Option<bool> {
    Some(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn any_connection_always_allows_torrents() {
        assert!(torrents_allowed(TorrentNetwork::Any));
        // Desktops can't tell, so Wi-Fi only doesn't stop them there.
        #[cfg(not(target_os = "android"))]
        assert!(torrents_allowed(TorrentNetwork::WifiOnly));
        assert_eq!(TorrentNetwork::default(), TorrentNetwork::WifiOnly);
    }
}
