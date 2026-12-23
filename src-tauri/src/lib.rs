mod about;
mod application;
mod bootstrap;
mod domain;
mod infrastructure;
mod plugins;
mod presentation;
mod transfers;
mod updates;

pub fn run() {
    bootstrap::run();
}
