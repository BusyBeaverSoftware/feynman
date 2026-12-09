//! Typed settings with the spec's defaults (spec: Platform & Stack » Secrets, settings and cost
//! metering), over the raw rows of `db::repo_settings`. `update` is the only way the front end
//! writes one, so a stored value is always valid. Secrets are not settings: see `secrets.rs`.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::ai::Role;
use crate::db::commands::with_conn;
use crate::db::{repo_settings, Db, DbError};

/// Every setting, serialized under the same dotted keys as the `settings` table.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(rename = "models.planner")]
    pub models_planner: String,
    #[serde(rename = "models.writer")]
    pub models_writer: String,
    #[serde(rename = "models.grader")]
    pub models_grader: String,
    #[serde(rename = "cost.confirmAboveUsd")]
    pub cost_confirm_above_usd: f64,
    #[serde(rename = "cost.monthlyWarnUsd")]
    pub cost_monthly_warn_usd: f64,
    /// Empty means no image model is configured.
    #[serde(rename = "media.imageModel")]
    pub media_image_model: String,
    #[serde(rename = "media.videoEnabled")]
    pub media_video_enabled: bool,
    #[serde(rename = "tts.voice")]
    pub tts_voice: String,
    #[serde(rename = "tts.autoNarrate")]
    pub tts_auto_narrate: bool,
    /// `system`, `light` or `dark`.
    #[serde(rename = "ui.theme")]
    pub ui_theme: String,
}

/// What a setting accepts.
#[derive(Debug, Clone, Copy)]
enum Kind {
    /// Text that is not blank.
    Name,
    /// Any text, including none.
    Text,
    /// A number of US dollars, zero or more.
    Usd,
    Bool,
    Theme,
}

impl Kind {
    /// The value as it is to be stored (text is trimmed), or what it should have been.
    fn accept(self, value: &Value) -> Result<Value, &'static str> {
        match self {
            Self::Name => value
                .as_str()
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(Value::from)
                .ok_or("text that is not empty"),
            Self::Text => value.as_str().map(|text| Value::from(text.trim())).ok_or("text"),
            Self::Usd => value
                .as_f64()
                .filter(|usd| usd.is_finite() && *usd >= 0.0)
                .map(|_| value.clone())
                .ok_or("a number, 0 or more"),
            Self::Bool => value.as_bool().map(Value::from).ok_or("true or false"),
            Self::Theme => value
                .as_str()
                .filter(|theme| matches!(*theme, "system" | "light" | "dark"))
                .map(Value::from)
                .ok_or("system, light or dark"),
        }
    }
}

fn model_key(role: Role) -> &'static str {
    match role {
        Role::Planner => "models.planner",
        Role::Writer => "models.writer",
        Role::Grader => "models.grader",
    }
}

/// Every key, what it accepts and its default.
fn table() -> [(&'static str, Kind, Value); 10] {
    let model = |role: Role| (model_key(role), Kind::Name, json!(role.default_model()));
    [
        model(Role::Planner),
        model(Role::Writer),
        model(Role::Grader),
        ("cost.confirmAboveUsd", Kind::Usd, json!(1.0)),
        ("cost.monthlyWarnUsd", Kind::Usd, json!(100.0)),
        // PLACEHOLDER: the spec says "adapter-specific" and names no model (DECISIONS.md, #23).
        ("media.imageModel", Kind::Text, json!("")),
        ("media.videoEnabled", Kind::Bool, json!(true)),
        ("tts.voice", Kind::Name, json!("en_US-lessac-medium")),
        ("tts.autoNarrate", Kind::Bool, json!(true)),
        ("ui.theme", Kind::Theme, json!("system")),
    ]
}

/// Every setting. A key that was never set, or whose stored value is not acceptable, reads as
/// its default; nothing is written.
pub fn load(conn: &Connection) -> Result<AppSettings, DbError> {
    let mut values = Map::new();
    for (key, kind, default) in table() {
        let stored = repo_settings::get_setting(conn, key)?.and_then(|value| kind.accept(&value).ok());
        values.insert(key.to_owned(), stored.unwrap_or(default));
    }
    Ok(serde_json::from_value(Value::Object(values))?)
}

/// Stores one setting. An unknown key or an unacceptable value is `Invalid` and stores nothing.
pub fn update(conn: &Connection, key: &str, value: &Value) -> Result<(), DbError> {
    let (_, kind, _) = table()
        .into_iter()
        .find(|(known, ..)| *known == key)
        .ok_or_else(|| DbError::Invalid(format!("unknown setting {key}")))?;
    let value = kind
        .accept(value)
        .map_err(|expected| DbError::Invalid(format!("{key} must be {expected}")))?;
    repo_settings::set_setting(conn, key, &value)
}

/// The model to request for `role`. Every Claude caller takes its model from here, and must
/// release the database lock before awaiting the request.
pub fn model_for(conn: &Connection, role: Role) -> Result<String, DbError> {
    let settings = load(conn)?;
    Ok(match role {
        Role::Planner => settings.models_planner,
        Role::Writer => settings.models_writer,
        Role::Grader => settings.models_grader,
    })
}

#[tauri::command(async)]
pub fn get_settings(db: tauri::State<'_, Db>) -> Result<AppSettings, String> {
    with_conn(&db, load)
}

#[tauri::command(async)]
pub fn update_setting(db: tauri::State<'_, Db>, key: String, value: Value) -> Result<(), String> {
    with_conn(&db, |conn| update(conn, &key, &value))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::ai::recorded::{sse_text_response, RecordedClient};
    use crate::ai::{Ai, AiRequest};
    use crate::db::test_support::memory_db;

    fn defaults() -> Value {
        json!({
            "models.planner": "claude-opus-5-5",
            "models.writer": "claude-sonnet-5-5",
            "models.grader": "claude-haiku-5-5",
            "cost.confirmAboveUsd": 1.0,
            "cost.monthlyWarnUsd": 100.0,
            "media.imageModel": "",
            "media.videoEnabled": true,
            "tts.voice": "en_US-lessac-medium",
            "tts.autoNarrate": true,
            "ui.theme": "system",
        })
    }

    fn loaded(conn: &Connection) -> Value {
        serde_json::to_value(load(conn).expect("loaded")).expect("serializable")
    }

    fn rows(conn: &Connection) -> i64 {
        conn.query_row("SELECT count(*) FROM settings", [], |row| row.get(0))
            .expect("count")
    }

    #[test]
    fn an_empty_database_has_every_default_and_reading_writes_nothing() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        assert_eq!(loaded(&conn), defaults());
        assert_eq!(rows(&conn), 0);
    }

    #[test]
    fn a_valid_value_of_every_key_is_stored() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let changed = json!({
            "models.planner": "planner-model",
            "models.writer": "writer-model",
            "models.grader": "grader-model",
            "cost.confirmAboveUsd": 0.0,
            "cost.monthlyWarnUsd": 12.5,
            "media.imageModel": "image-model",
            "media.videoEnabled": false,
            "tts.voice": "en_GB-alan-medium",
            "tts.autoNarrate": false,
            "ui.theme": "dark",
        });

        for (key, value) in changed.as_object().expect("object") {
            update(&conn, key, value).expect(key);
        }

        assert_eq!(loaded(&conn), changed);
    }

    #[test]
    fn text_is_trimmed_and_only_the_image_model_may_be_emptied() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        update(&conn, "models.writer", &json!("  writer-model\n")).expect("stored");
        update(&conn, "media.imageModel", &json!("image-model")).expect("stored");
        update(&conn, "media.imageModel", &json!("  ")).expect("cleared");

        let settings = load(&conn).expect("loaded");
        assert_eq!(settings.models_writer, "writer-model");
        assert_eq!(settings.media_image_model, "");
    }

    #[test]
    fn a_whole_number_of_dollars_is_accepted() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        update(&conn, "cost.monthlyWarnUsd", &json!(40)).expect("stored");

        let settings = load(&conn).expect("loaded");
        assert!((settings.cost_monthly_warn_usd - 40.0).abs() < f64::EPSILON);
    }

    #[test]
    fn unknown_keys_are_rejected_and_store_nothing() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        for key in ["theme", "models.Writer", ""] {
            assert!(matches!(update(&conn, key, &json!("x")), Err(DbError::Invalid(_))));
        }

        assert_eq!(rows(&conn), 0);
    }

    #[test]
    fn unacceptable_values_are_rejected_and_store_nothing() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        for (key, value) in [
            ("models.planner", json!("")),
            ("models.writer", json!("   ")),
            ("models.grader", json!(5)),
            ("cost.confirmAboveUsd", json!("1.0")),
            ("cost.confirmAboveUsd", json!(-0.01)),
            ("cost.monthlyWarnUsd", Value::Null),
            ("media.imageModel", json!(false)),
            ("media.videoEnabled", json!("true")),
            ("tts.voice", json!("")),
            ("tts.autoNarrate", json!(1)),
            ("ui.theme", json!("sepia")),
            ("ui.theme", json!(["dark"])),
        ] {
            let result = update(&conn, key, &value);
            assert!(matches!(result, Err(DbError::Invalid(_))), "{key} = {value}");
        }

        assert_eq!(rows(&conn), 0);
    }

    #[test]
    fn an_unacceptable_stored_value_reads_as_the_default() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        repo_settings::set_setting(&conn, "models.writer", &json!(7)).expect("set");
        repo_settings::set_setting(&conn, "ui.theme", &json!("sepia")).expect("set");

        assert_eq!(loaded(&conn), defaults());
    }

    #[tokio::test]
    async fn the_next_writer_request_uses_the_new_writer_model() {
        let db = memory_db();
        let recorded = Arc::new(RecordedClient::new([sse_text_response("ok", "end_turn")]));
        let ai = Ai(recorded.clone());
        update(&db.conn().expect("lock"), "models.writer", &json!("another-model")).expect("stored");

        // The lock is a temporary of this statement, so it is released before the await.
        let model = model_for(&db.conn().expect("lock"), Role::Writer).expect("model");
        let request = AiRequest {
            role: Role::Writer,
            model,
            effort: Role::Writer.default_effort(),
            system: "system".to_owned(),
            user: "user".to_owned(),
            images: vec![],
            schema: None,
        };
        ai.0.send(request, &|_| {}).await.expect("replayed");

        assert_eq!(recorded.requests()[0].model, "another-model");
        let conn = db.conn().expect("lock");
        assert_eq!(
            model_for(&conn, Role::Planner).expect("model"),
            Role::Planner.default_model()
        );
    }
}
