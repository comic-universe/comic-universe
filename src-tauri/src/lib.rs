mod application;
mod bootstrap;
mod domain;
mod infrastructure;
mod presentation;
mod updates;

pub fn run() {
    bootstrap::run();
}
