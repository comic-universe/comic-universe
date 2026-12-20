use std::path::PathBuf;
use tauri::Manager;

pub struct AppPaths {
    pub profile: String,
    pub base_root: PathBuf,
    pub root: PathBuf,
    pub database: PathBuf,
    pub comics: PathBuf,
    pub covers: PathBuf,
    pub settings: PathBuf,
    pub wallpapers: PathBuf,
}

pub fn resolve_app_paths(_app: &tauri::App) -> Result<AppPaths, String> {
    let (base_root, mode) = if let Ok(dev_root) = std::env::var("CU_DEV_DATA_DIR") {
        (PathBuf::from(dev_root), "env:CU_DEV_DATA_DIR")
    } else if is_ios_simulator_runtime() {
        (project_dev_data_dir(), "ios_simulator_runtime")
    } else if cfg!(debug_assertions) && !is_mobile_runtime() {
        (project_dev_data_dir(), "debug_assertions_desktop")
    } else {
        (
            _app.path()
                .app_data_dir()
                .map_err(|e| format!("Unable to resolve app data dir: {e}"))?,
            "app_data_dir",
        )
    };

    println!("[app_paths] base root mode: {mode}");

    let profile = if is_mobile_runtime() && std::env::var("CU_OS_PROFILE").is_err() {
        mobile_profile(&base_root.join("profiles"))
    } else {
        current_os_profile()
    };
    println!("[app_paths] profile: {profile}");
    let root = base_root.join("profiles").join(&profile);

    let paths = AppPaths {
        profile,
        base_root: base_root.clone(),
        database: root.join("database"),
        comics: root.join("comics"),
        covers: root.join("comics").join("covers"),
        settings: root.join("settings"),
        wallpapers: root.join("wallpapers"),
        root,
    };

    std::fs::create_dir_all(&paths.database)
        .map_err(|e| format!("Unable to create database dir: {e}"))?;
    std::fs::create_dir_all(&paths.comics)
        .map_err(|e| format!("Unable to create comics dir: {e}"))?;
    std::fs::create_dir_all(&paths.covers)
        .map_err(|e| format!("Unable to create covers dir: {e}"))?;
    std::fs::create_dir_all(&paths.settings)
        .map_err(|e| format!("Unable to create settings dir: {e}"))?;
    std::fs::create_dir_all(&paths.wallpapers)
        .map_err(|e| format!("Unable to create wallpapers dir: {e}"))?;

    Ok(paths)
}

fn is_mobile_runtime() -> bool {
    cfg!(target_os = "ios") || cfg!(target_os = "android")
}

fn project_dev_data_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("dev-data")
}

fn is_ios_simulator_runtime() -> bool {
    if !cfg!(target_os = "ios") {
        return false;
    }

    if std::env::var("SIMULATOR_DEVICE_NAME").is_ok() || std::env::var("SIMULATOR_UDID").is_ok() {
        return true;
    }

    std::env::var("HOME")
        .map(|home| home.contains("CoreSimulator"))
        .unwrap_or(false)
}

fn current_os_profile() -> String {
    let raw = std::env::var("CU_OS_PROFILE")
        .ok()
        .or_else(|| std::env::var("USER").ok())
        .or_else(|| std::env::var("USERNAME").ok())
        .or_else(|| std::env::var("LOGNAME").ok())
        // The build machine's user name only makes sense for builds made and run on it.
        .or_else(|| {
            if cfg!(debug_assertions) {
                dev_host_user_from_manifest_dir()
            } else {
                None
            }
        })
        .unwrap_or_else(|| "default".to_string());

    clean_profile_name(&raw)
}

/// A phone or tablet has a single user: use the profile that already holds the library.
///
/// Builds before 3.0.0-beta.2 named the mobile profile after the user of the machine that built
/// them (`pablo` for local builds, `default` for CI builds), so an update from one to the other
/// opened an empty database next to the real one. Nothing is moved or deleted here: with several
/// profiles, the one holding the most data wins, then `default`, then the first by name.
fn mobile_profile(profiles_dir: &std::path::Path) -> String {
    let mut candidates: Vec<(String, i64)> = std::fs::read_dir(profiles_dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let database = entry.path().join("database").join("comic_universe.db");
            // Only folders this code could have made, so the chosen name opens the same folder.
            (database.is_file() && clean_profile_name(&name) == name)
                .then(|| (name, count_user_rows(&database)))
        })
        .collect();

    candidates.sort_by(|(a_name, a_comics), (b_name, b_comics)| {
        b_comics
            .cmp(a_comics)
            .then_with(|| (b_name == "default").cmp(&(a_name == "default")))
            .then_with(|| a_name.cmp(b_name))
    });

    candidates
        .into_iter()
        .next()
        .map(|(name, _)| name)
        .unwrap_or_else(|| "default".to_string())
}

/// How much a profile holds: its comics, reading progress and saved state (the sign-in lives in
/// app_state), so a signed-in profile with no comics still beats an empty one.
fn count_user_rows(database: &std::path::Path) -> i64 {
    let Ok(conn) =
        rusqlite::Connection::open_with_flags(database, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return 0;
    };
    ["comics", "read_progress", "app_state"]
        .iter()
        .map(|table| {
            conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap_or(0)
        })
        .sum()
}

fn clean_profile_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();

    let cleaned = cleaned.trim_matches('_').to_string();
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned
    }
}

fn dev_host_user_from_manifest_dir() -> Option<String> {
    let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut prev_was_users = false;

    for component in manifest.components() {
        let segment = component.as_os_str().to_string_lossy();
        if prev_was_users && !segment.is_empty() {
            return Some(segment.to_string());
        }
        prev_was_users = segment == "Users";
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn profiles_with(comics_per_profile: &[(&str, usize)]) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("cu-profiles-{}", uuid::Uuid::new_v4()));
        for (name, comics) in comics_per_profile {
            let database = dir.join(name).join("database");
            fs::create_dir_all(&database).unwrap();
            let conn = rusqlite::Connection::open(database.join("comic_universe.db")).unwrap();
            conn.execute("CREATE TABLE comics (id TEXT PRIMARY KEY, data TEXT)", [])
                .unwrap();
            conn.execute(
                "CREATE TABLE app_state (id TEXT PRIMARY KEY, data TEXT)",
                [],
            )
            .unwrap();
            for index in 0..*comics {
                conn.execute(
                    "INSERT INTO comics (id, data) VALUES (?1, '{}')",
                    [index.to_string()],
                )
                .unwrap();
            }
        }
        dir
    }

    #[test]
    fn mobile_profile_is_default_on_a_fresh_install() {
        let dir = profiles_with(&[]);
        assert_eq!(mobile_profile(&dir), "default");
    }

    #[test]
    fn mobile_profile_keeps_the_only_existing_profile() {
        let dir = profiles_with(&[("pablo", 0)]);
        assert_eq!(mobile_profile(&dir), "pablo");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn mobile_profile_prefers_the_library_over_an_empty_profile() {
        // A local build's profile next to the empty one a CI build created
        let dir = profiles_with(&[("default", 0), ("pablo", 12)]);
        assert_eq!(mobile_profile(&dir), "pablo");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn mobile_profile_keeps_a_signed_in_profile_without_comics() {
        let dir = profiles_with(&[("default", 0), ("pablo", 0)]);
        let conn =
            rusqlite::Connection::open(dir.join("pablo/database/comic_universe.db")).unwrap();
        conn.execute(
            "INSERT INTO app_state (id, data) VALUES ('account_session', '{}')",
            [],
        )
        .unwrap();
        assert_eq!(mobile_profile(&dir), "pablo");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn mobile_profile_falls_back_to_default_between_equals() {
        let dir = profiles_with(&[("aaa", 3), ("default", 3)]);
        assert_eq!(mobile_profile(&dir), "default");
        fs::remove_dir_all(dir).unwrap();
    }
}
