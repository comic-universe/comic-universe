//! Installing plugins and talking to them safely. See each module for its rules.

mod address;
mod client;
mod network;
mod sanitize;

pub use address::parse_plugin_address;
pub use client::{call_plugin, PluginAction, PluginCallError};
pub use network::PublicOnlyResolver;
