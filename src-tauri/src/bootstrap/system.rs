/// The name this device shows in the account's device list. The website keeps one session per
/// name, so a development build has its own: signing in there leaves the installed app signed in.
pub fn resolve_machine_hostname() -> String {
    device_label(machine_name(), cfg!(debug_assertions))
}

fn device_label(name: String, development: bool) -> String {
    if development {
        format!("{name} (dev)")
    } else {
        name
    }
}

fn machine_name() -> String {
    #[cfg(target_os = "android")]
    if let Some(name) = android::device_name() {
        return name;
    }
    // iOS keeps the name its owner gave it from apps, and has no `hostname` to run.
    #[cfg(target_os = "ios")]
    return ios_model().unwrap_or_else(|| "iPhone or iPad".to_string());

    #[cfg(not(target_os = "ios"))]
    computer_name()
}

/// Apple's name for the model, e.g. "iPhone18,2".
#[cfg(target_os = "ios")]
fn ios_model() -> Option<String> {
    let mut info = std::mem::MaybeUninit::<libc::utsname>::zeroed();
    // SAFETY: uname fills the struct it is given; zeroed, its strings always end.
    let info = unsafe {
        if libc::uname(info.as_mut_ptr()) != 0 {
            return None;
        }
        info.assume_init()
    };
    // SAFETY: `machine` is a C string inside `info`, which outlives this borrow.
    let model = unsafe { std::ffi::CStr::from_ptr(info.machine.as_ptr()) };
    usable_name(&model.to_string_lossy())
}

#[cfg(not(target_os = "ios"))]
fn computer_name() -> String {
    for key in ["COMPUTERNAME", "HOSTNAME"] {
        if let Some(name) = std::env::var(key).ok().and_then(|value| usable_name(&value)) {
            return name;
        }
    }

    if let Ok(output) = std::process::Command::new("hostname").output() {
        if output.status.success() {
            if let Some(name) = usable_name(&String::from_utf8_lossy(&output.stdout)) {
                return name;
            }
        }
    }

    "unknown-device".to_string()
}

/// A hostname worth showing: Android always answers "localhost", which tells nobody which
/// device it is, and macOS adds ".local".
fn usable_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    let name = name.strip_suffix(".local").unwrap_or(name);
    if name.is_empty() || name.eq_ignore_ascii_case("localhost") {
        None
    } else {
        Some(name.to_string())
    }
}

/// "samsung" + "SM-X200" gives "Samsung SM-X200"; "Google" + "Pixel 8" gives "Google Pixel 8";
/// a model that already names its maker ("Xiaomi" + "Xiaomi Pad 6") isn't repeated.
#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
fn maker_and_model(manufacturer: &str, model: &str) -> Option<String> {
    let model = model.trim();
    let manufacturer = manufacturer.trim();
    if model.is_empty() {
        return None;
    }
    if manufacturer.is_empty() || model.to_lowercase().starts_with(&manufacturer.to_lowercase()) {
        return Some(model.to_string());
    }
    let mut maker = manufacturer.chars();
    let maker = maker
        .next()
        .map(|first| first.to_uppercase().collect::<String>() + maker.as_str())
        .unwrap_or_default();
    Some(format!("{maker} {model}"))
}

#[cfg(target_os = "android")]
mod android {
    use std::ffi::{c_char, c_int, CStr, CString};

    extern "C" {
        // Bionic's system properties, the values Settings > About shows.
        fn __system_property_get(name: *const c_char, value: *mut c_char) -> c_int;
    }

    /// PROP_VALUE_MAX in <sys/system_properties.h>.
    const PROP_VALUE_MAX: usize = 92;

    fn property(name: &str) -> Option<String> {
        let key = CString::new(name).ok()?;
        let mut value = [0 as c_char; PROP_VALUE_MAX];
        // SAFETY: `key` is NUL-terminated and `value` has the PROP_VALUE_MAX bytes the call
        // writes at most, NUL included.
        let len = unsafe { __system_property_get(key.as_ptr(), value.as_mut_ptr()) };
        if len <= 0 {
            return None;
        }
        // SAFETY: the call NUL-terminated `value`.
        let text = unsafe { CStr::from_ptr(value.as_ptr()) }.to_string_lossy().trim().to_string();
        (!text.is_empty()).then_some(text)
    }

    /// The marketing name when the maker sets one (Xiaomi, Huawei, some Samsung), otherwise
    /// maker and model.
    pub fn device_name() -> Option<String> {
        ["ro.product.marketname", "ro.product.vendor.marketname", "ro.config.marketing_name"]
            .into_iter()
            .find_map(property)
            .or_else(|| {
                super::maker_and_model(
                    &property("ro.product.manufacturer").unwrap_or_default(),
                    &property("ro.product.model")?,
                )
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn localhost_and_empty_names_are_not_used() {
        assert_eq!(usable_name("localhost\n"), None);
        assert_eq!(usable_name("  "), None);
        assert_eq!(usable_name("Pablos-MacBook.local\n").as_deref(), Some("Pablos-MacBook"));
        assert_eq!(usable_name("DESKTOP-1234").as_deref(), Some("DESKTOP-1234"));
    }

    #[test]
    fn a_development_build_is_another_device() {
        assert_eq!(device_label("MacBook".into(), true), "MacBook (dev)");
        assert_eq!(device_label("MacBook".into(), false), "MacBook");
    }

    #[test]
    fn maker_and_model_read_like_settings() {
        assert_eq!(maker_and_model("samsung", "SM-X200").as_deref(), Some("Samsung SM-X200"));
        assert_eq!(maker_and_model("Google", "Pixel 8").as_deref(), Some("Google Pixel 8"));
        assert_eq!(maker_and_model("Xiaomi", "Xiaomi Pad 6").as_deref(), Some("Xiaomi Pad 6"));
        assert_eq!(maker_and_model("", "Lenovo TB-X606F").as_deref(), Some("Lenovo TB-X606F"));
        assert_eq!(maker_and_model("samsung", " "), None);
    }
}
