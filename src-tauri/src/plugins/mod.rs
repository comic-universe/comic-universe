//! Installing plugins and talking to them safely. See each module for its rules.

mod address;
mod client;
mod config;
mod moves;
mod network;
mod sanitize;

pub use address::{parse_plugin_address, plugin_setup_page};
pub use client::{call_plugin, PluginAction, PluginCallError};
pub use config::PluginConfigStore;
pub use moves::{announced_move, describe_plugin, has_tag};
pub use network::{is_local_host_name, is_public_ip, PublicOnlyResolver};
