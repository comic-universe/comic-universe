//! Plugins that change address. What a plugin is comes from its `tag`; the address only says
//! where it is now. But a plugin writes its own tag, so a tag alone proves nothing: a new address
//! takes an installed plugin's place only when the old address says so and the new one agrees
//! (`announced_move`), or when the user confirms it.
//!
//! In its metadata a plugin gives `address` (where it lives now) and `previousAddresses`.

use serde_json::Value;

use super::{call_plugin, parse_plugin_address, PluginAction, PluginCallError};

/// More than any plugin moves; the rest is ignored.
const MAX_PREVIOUS_ADDRESSES: usize = 20;

pub fn describe_plugin(endpoint: &str) -> Result<Value, PluginCallError> {
    call_plugin(endpoint, PluginAction::Metadata, &Value::Null, None)
}

/// A tag as the app saves it (`normalizePluginTag` in the interface): lowercase, with a dash for
/// anything but letters, digits and `_`.
fn normalize_tag(raw: &str) -> String {
    let mut tag = String::new();
    for c in raw.trim().to_lowercase().chars() {
        let c = if c.is_ascii_alphanumeric() || c == '_' { c } else { '-' };
        if c != '-' || !tag.ends_with('-') {
            tag.push(c);
        }
    }
    tag.trim_matches('-').to_string()
}

/// Whether this description has the installed plugin's tag. No tag never matches.
pub fn has_tag(metadata: &Value, tag: &str) -> bool {
    let tag = normalize_tag(tag);
    !tag.is_empty() && metadata.get("tag").and_then(Value::as_str).is_some_and(|other| normalize_tag(other) == tag)
}

/// Where the plugin at `endpoint` says it moved, once the new address confirms it: same tag, and
/// `endpoint` among its previous addresses. None while it hasn't moved. The two may be the same
/// service (an old address that passes requests on to the new one).
pub fn announced_move(
    endpoint: &str,
    tag: &str,
    describe: impl Fn(&str) -> Result<Value, PluginCallError>,
) -> Result<Option<String>, PluginCallError> {
    let here = parse_plugin_address(endpoint).map_err(PluginCallError::Rejected)?;
    let metadata = describe(&here.endpoint)?;
    let Some(next) = metadata.get("address").and_then(Value::as_str) else {
        return Ok(None);
    };
    let Ok(next) = parse_plugin_address(next) else {
        return Ok(None);
    };
    if next.endpoint == here.endpoint || !has_tag(&metadata, tag) {
        return Ok(None);
    }

    let there = describe(&next.endpoint)?;
    let confirmed = has_tag(&there, tag)
        && there.get("previousAddresses").and_then(Value::as_array).is_some_and(|previous| {
            previous
                .iter()
                .take(MAX_PREVIOUS_ADDRESSES)
                .filter_map(Value::as_str)
                .filter_map(|address| parse_plugin_address(address).ok())
                .any(|address| address.endpoint == here.endpoint)
        });
    Ok(confirmed.then_some(next.endpoint))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const OLD: &str = "https://old.example.com/api";
    const NEW: &str = "https://new.example.com/api";

    fn moved(old: Value, new: Value) -> Option<String> {
        announced_move(OLD, "example", |endpoint| match endpoint {
            OLD => Ok(old.clone()),
            NEW => Ok(new.clone()),
            _ => Err(PluginCallError::Failed("unreachable".into())),
        })
        .unwrap_or(None)
    }

    #[test]
    fn a_move_needs_both_addresses() {
        let leaves = json!({ "tag": "example", "address": NEW });
        let arrives = json!({ "tag": "Example", "address": NEW, "previousAddresses": ["https://OLD.example.com/api/"] });
        assert_eq!(moved(leaves.clone(), arrives.clone()).as_deref(), Some(NEW));

        // The new address alone can't claim it, nor can the old one send it to someone else.
        assert_eq!(moved(json!({ "tag": "example" }), arrives.clone()), None);
        assert_eq!(moved(leaves.clone(), json!({ "tag": "example" })), None);
        assert_eq!(moved(leaves.clone(), json!({ "tag": "example", "previousAddresses": ["https://x.example.com"] })), None);
        // Another plugin, at either end.
        assert_eq!(moved(leaves, json!({ "tag": "other", "previousAddresses": [OLD] })), None);
        assert_eq!(moved(json!({ "tag": "other", "address": NEW }), arrives), None);
    }

    #[test]
    fn an_old_address_may_pass_requests_on() {
        let same = json!({ "tag": "example", "address": NEW, "previousAddresses": [OLD] });
        assert_eq!(moved(same.clone(), same).as_deref(), Some(NEW));
    }

    #[test]
    fn staying_or_naming_a_bad_address_is_no_move() {
        for address in [json!(OLD), json!("not an address"), json!("https://10.0.0.1/api"), json!(7), Value::Null] {
            assert_eq!(moved(json!({ "tag": "example", "address": address }), json!({})), None);
        }
    }

    #[test]
    fn a_missing_tag_matches_nothing() {
        assert!(!has_tag(&json!({ "tag": "" }), ""));
        assert!(!has_tag(&json!({}), "example"));
        assert!(has_tag(&json!({ "tag": " Example " }), "example"));
        assert!(has_tag(&json!({ "tag": "My  Plugin!" }), "my-plugin"));
        assert!(!has_tag(&json!({ "tag": "my_plugin" }), "my-plugin"));
    }
}
