mod about;
mod application;
mod bootstrap;
mod comic_files;
mod domain;
mod downloads;
mod infrastructure;
mod plugins;
mod presentation;
mod transfers;
mod updates;

pub fn run() {
    bootstrap::run();
}
