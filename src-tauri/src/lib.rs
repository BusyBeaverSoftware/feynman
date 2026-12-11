//! Feynman's Rust backend: owns every network call, the database, files, secrets and generation.

pub mod ai;
pub mod cost;
pub mod db;
pub mod gen;
pub mod media;
pub mod models;
pub mod nav_guard;
pub mod secrets;
#[cfg(debug_assertions)]
pub mod selftest;
pub mod settings;

use std::sync::Arc;

use tauri::{Emitter, Manager};

/// Starts the app. All persistent state lives under the identifier's app-data directory:
/// `com.feynman.app.dev` for dev builds (tauri.conf.json) and `com.feynman.app` for the
/// release `.deb` (tauri.release.conf.json, merged in by `make deb`).
pub fn run() {
    tauri::Builder::default()
        .plugin(nav_guard::plugin())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            eprintln!("feynman: app data directory {}", dir.display());
            let db = db::Db::open(&dir)?;
            // Whatever was resolving these stopped with the last run.
            db::repo_media::fail_stale_pending(&*db.conn()?, "image")?;
            db::repo_media::fail_stale_pending(&*db.conn()?, "video")?;
            app.manage(db.clone());
            let store: Arc<dyn secrets::SecretStore> = Arc::new(secrets::KeyringStore);
            app.manage(secrets::Secrets(Arc::clone(&store)));
            let http = Arc::new(ai::client::HttpClient::new(Arc::clone(&store)));
            let client: Arc<dyn ai::AiClient> = Arc::new(cost::MeteredClient::new(http, db.clone()));
            app.manage(ai::Ai(Arc::clone(&client)));
            let media_http = media::http::MediaHttp::new();
            app.manage(media_http.clone());
            let imagegen: Arc<dyn media::imagegen::ImageGenerator> =
                Arc::new(media::imagegen::OpenAiImages::new(Arc::clone(&store)));
            app.manage(media::imagegen::ImageGen(Arc::clone(&imagegen)));
            let videos = media::youtube::VideoResolver {
                db: db.clone(),
                ai: Arc::clone(&client),
                http: media_http.clone(),
                secrets: Arc::clone(&store),
                emit: Arc::new(media::resolve::emitter(app.handle().clone())),
            };
            let images = media::resolve::ImageResolver {
                db: db.clone(),
                ai: client,
                http: media_http,
                imagegen,
                emit: Arc::new(media::resolve::emitter(app.handle().clone())),
            };
            // Piper may be missing: the app still starts, and each narration row then fails.
            let resource_dir = app.path().resource_dir().ok();
            let handle = app.handle().clone();
            let queue = media::narrate::NarrationQueue::start(media::narrate::Narrator {
                db: db.clone(),
                engines: Arc::new(media::narrate::PiperFactory::locate(resource_dir.as_deref())),
                voices_url: media::voice::VOICES_URL.to_owned(),
                emit: Arc::new(move |row| {
                    if let Err(error) = handle.emit(media::narrate::Narrator::EVENT, row) {
                        eprintln!("feynman: could not emit {}: {error}", media::narrate::Narrator::EVENT);
                    }
                }),
            });
            if settings::load(&*db.conn()?)?.tts_auto_narrate {
                queue.enqueue_pending(&db)?;
            }
            app.manage(queue.clone());
            app.manage(media::commands::Resolver(Arc::new(media::narrate::KindResolver {
                db,
                queue,
                video: Arc::new(videos),
                other: Arc::new(images),
            })));
            app.manage(Arc::new(gen::validate_ipc::PendingValidations::default()));
            app.manage(gen::jit::Generations::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ai::grade::grade_with_ai,
            secrets::set_secret,
            secrets::has_secret,
            secrets::delete_secret,
            settings::get_settings,
            settings::update_setting,
            models::list_models,
            cost::estimate_cost,
            cost::month_to_date_spend,
            db::commands::list_recent_courses,
            db::commands::list_courses,
            db::commands::set_course_archived,
            db::commands::get_course,
            db::commands::touch_course_opened,
            db::commands::delete_course,
            db::commands::list_lessons,
            db::commands::get_lesson,
            db::commands::list_activities,
            db::commands::save_attempt,
            db::commands::list_attempts,
            db::commands::save_draft,
            db::commands::get_draft,
            db::commands::list_objective_mastery,
            db::commands::set_objective_mastery,
            db::commands::set_course_review_enabled,
            db::commands::add_review_cards,
            db::commands::list_review_session,
            db::commands::record_review,
            db::commands::set_card_suspended,
            db::commands::count_due_cards,
            db::commands::get_progress,
            db::commands::add_reading_time,
            db::commands::update_attempt_result,
            db::commands::list_pending_attempts,
            media::commands::list_lesson_media,
            media::commands::read_media,
            media::commands::read_media_text,
            media::commands::attach_project_file,
            media::commands::retry_media,
            media::commands::narrate_lesson,
            gen::orchestrator::start_generation,
            gen::jit::generate_lesson,
            gen::jit::generate_remedial_lesson,
            db::commands::dismiss_suggestion,
            db::commands::list_suggestion_dismissals,
            gen::jit::cancel_generation,
            gen::validate_ipc::validate_lesson_result,
            #[cfg(debug_assertions)]
            selftest::selftest_mode,
            #[cfg(debug_assertions)]
            selftest::selftest_forged_probe,
            #[cfg(debug_assertions)]
            selftest::selftest_report,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Feynman");
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    fn parse(config: &str) -> Value {
        serde_json::from_str(config).expect("config is valid JSON")
    }

    fn identifier(config: &str) -> String {
        parse(config)["identifier"]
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

    // Only the release build bundles Piper: tauri-build fails on a listed resource that is missing,
    // and `binaries/` is only there after `make piper`.
    #[test]
    fn only_the_release_build_bundles_piper_as_a_resource() {
        let release = parse(include_str!("../tauri.release.conf.json"));
        assert_eq!(release["bundle"]["resources"], json!({"binaries/piper/": "piper/"}));
        assert_eq!(release["bundle"].get("externalBin"), None);

        let dev = parse(include_str!("../tauri.conf.json"));
        assert_eq!(dev["bundle"].get("resources"), None);
        assert_eq!(dev["bundle"].get("externalBin"), None);
    }

    // Lab sandboxes must never get IPC (DEC-21): only the `main` window exists and has a capability.
    #[test]
    fn the_only_capability_file_covers_only_the_main_window() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities");
        let files: Vec<_> = std::fs::read_dir(dir)
            .expect("capabilities directory is readable")
            .map(|entry| entry.expect("directory entry is readable").file_name())
            .collect();
        assert_eq!(files, ["main.json"]);
        assert_eq!(
            parse(include_str!("../capabilities/main.json"))["windows"],
            json!(["main"])
        );
    }

    #[test]
    fn the_app_has_only_the_main_window() {
        let config = parse(include_str!("../tauri.conf.json"));
        let labels: Vec<&Value> = config["app"]["windows"]
            .as_array()
            .expect("config lists windows")
            .iter()
            .map(|window| &window["label"])
            .collect();
        assert_eq!(labels, [&json!("main")]);
    }

    #[test]
    fn the_app_has_no_csp_for_lab_sandboxes_to_inherit() {
        assert_eq!(
            parse(include_str!("../tauri.conf.json"))["app"]["security"]["csp"],
            Value::Null,
            "the lab sandbox iframe inherits the app CSP: make sure it allows `blob:` workers \
             (worker-src blob:), check that labs still boot, then update this test"
        );
    }
}
