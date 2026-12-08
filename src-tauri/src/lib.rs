//! Feynman's Rust backend: owns every network call, the database, files, secrets and generation.

pub mod ai;
pub mod db;
pub mod gen;
pub mod media;
pub mod secrets;

use std::sync::Arc;

use tauri::Manager;

/// Starts the app. All persistent state lives under the identifier's app-data directory:
/// `com.feynman.app.dev` for dev builds (tauri.conf.json) and `com.feynman.app` for the
/// release `.deb` (tauri.release.conf.json, merged in by `make deb`).
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            eprintln!("feynman: app data directory {}", dir.display());
            app.manage(secrets::Secrets(Arc::new(secrets::KeyringStore)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![secrets::set_secret, secrets::has_secret])
        .run(tauri::generate_context!())
        .expect("error while running Feynman");
}

#[cfg(test)]
mod tests {
    fn identifier(config: &str) -> String {
        let value: serde_json::Value = serde_json::from_str(config).expect("config is valid JSON");
        value["identifier"]
            .as_str()
            .expect("config has an identifier")
            .to_owned()
    }

    #[test]
    fn dev_and_release_builds_use_separate_app_data_directories() {
        assert_eq!(identifier(include_str!("../tauri.conf.json")), "com.feynman.app.dev");
        assert_eq!(
            identifier(include_str!("../tauri.release.conf.json")),
            "com.feynman.app"
        );
    }
}
