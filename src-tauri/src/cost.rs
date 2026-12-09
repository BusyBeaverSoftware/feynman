//! Cost metering and estimates (spec: Platform & Stack » Secrets, settings and cost metering).
//! The app's `AiClient` is a [`MeteredClient`], so every Claude response becomes a `cost_events`
//! row whoever asked for it.

use std::sync::Arc;

use rusqlite::Connection;

use crate::ai::pricing::{self, expected_calls};
use crate::ai::{AiClient, AiError, AiRequest, BoxFuture, MessageResult, Role, Usage};
use crate::db::commands::with_conn;
use crate::db::{repo_cost, Db, DbError};
use crate::settings;

/// The model configured for each role.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Models {
    pub planner: String,
    pub writer: String,
    pub grader: String,
}

impl Models {
    pub fn from_settings(conn: &Connection) -> Result<Models, DbError> {
        Ok(Models {
            planner: settings::model_for(conn, Role::Planner)?,
            writer: settings::model_for(conn, Role::Writer)?,
            grader: settings::model_for(conn, Role::Grader)?,
        })
    }

    fn of(&self, role: Role) -> &str {
        match role {
            Role::Planner => &self.planner,
            Role::Writer => &self.writer,
            Role::Grader => &self.grader,
        }
    }
}

/// The expected USD cost of a whole generation of `depth` (1 to 5); 0 for any other depth.
pub fn estimate(depth: u8, models: &Models) -> f64 {
    expected_calls(depth)
        .into_iter()
        .map(|(role, input_tokens, output_tokens)| {
            let usage = Usage {
                input_tokens,
                output_tokens,
                ..Usage::default()
            };
            pricing::usd(models.of(role), &usage)
        })
        .sum()
}

fn purpose(role: Role) -> &'static str {
    match role {
        Role::Planner => "planner",
        Role::Writer => "writer",
        Role::Grader => "grader",
    }
}

/// An `AiClient` that records what each successful response of `inner` cost.
pub struct MeteredClient {
    inner: Arc<dyn AiClient>,
    db: Db,
}

impl MeteredClient {
    pub fn new(inner: Arc<dyn AiClient>, db: Db) -> Self {
        Self { inner, db }
    }

    /// Writes the row of a response. The database is locked only here, never across an await.
    fn record(&self, role: Role, result: &MessageResult) -> Result<(), DbError> {
        let usd = pricing::usd(&result.model, &result.usage);
        let conn = self.db.conn()?;
        repo_cost::insert_cost_event(
            &conn,
            "anthropic",
            &result.model,
            purpose(role),
            &result.usage,
            None,
            usd,
        )
    }
}

impl AiClient for MeteredClient {
    fn send<'a>(
        &'a self,
        req: AiRequest,
        on_text: &'a (dyn Fn(&str) + Send + Sync),
    ) -> BoxFuture<'a, Result<MessageResult, AiError>> {
        Box::pin(async move {
            let role = req.role;
            let result = self.inner.send(req, on_text).await?;
            // The response is paid for: losing its row must not lose it too.
            if let Err(error) = self.record(role, &result) {
                eprintln!("feynman: cost event not recorded: {error}");
            }
            Ok(result)
        })
    }
}

/// The estimate for a generation of `depth` with the configured models.
fn estimate_configured(conn: &Connection, depth: u8) -> Result<f64, DbError> {
    // An estimate of 0 would skip the confirmation, so an unknown depth is an error.
    if expected_calls(depth).is_empty() {
        return Err(DbError::Invalid(format!("depth must be 1 to 5, not {depth}")));
    }
    Ok(estimate(depth, &Models::from_settings(conn)?))
}

#[tauri::command(async)]
pub fn estimate_cost(db: tauri::State<'_, Db>, depth: u8) -> Result<f64, String> {
    with_conn(&db, |conn| estimate_configured(conn, depth))
}

#[tauri::command(async)]
pub fn month_to_date_spend(db: tauri::State<'_, Db>) -> Result<f64, String> {
    with_conn(&db, repo_cost::month_to_date_usd)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::ai::recorded::RecordedClient;
    use crate::db::test_support::memory_db;

    /// The columns of a row, `course_id` and `units` last.
    type Row = (String, String, String, [i64; 4], f64, Option<String>, Option<i64>);

    fn rows(db: &Db) -> Vec<Row> {
        let conn = db.conn().expect("lock");
        let mut statement = conn
            .prepare(
                "SELECT provider, model, purpose, input_tokens, output_tokens, cache_read_tokens,
                        cache_write_tokens, usd, course_id, units FROM cost_events",
            )
            .expect("query");
        statement
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    [row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?],
                    row.get(7)?,
                    row.get(8)?,
                    row.get(9)?,
                ))
            })
            .expect("rows")
            .collect::<Result<_, _>>()
            .expect("columns")
    }

    /// A response served by `model` that used 1000, 2000, 3000 and 4000 tokens.
    fn response(model: &str) -> String {
        [
            json!({"type": "message_start", "message": {"model": model, "usage": {
                "input_tokens": 1000, "output_tokens": 1,
                "cache_read_input_tokens": 3000, "cache_creation_input_tokens": 4000}}}),
            json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"},
                "usage": {"output_tokens": 2000}}),
            json!({"type": "message_stop"}),
        ]
        .iter()
        .map(|data| {
            let event = data["type"].as_str().expect("type");
            format!("event: {event}\ndata: {data}\n\n")
        })
        .collect()
    }

    fn request(role: Role) -> AiRequest {
        AiRequest {
            role,
            model: role.default_model().to_owned(),
            effort: role.default_effort(),
            system: "system".to_owned(),
            user: "user".to_owned(),
            images: vec![],
            schema: None,
        }
    }

    fn metered(response: impl Into<String>, db: &Db) -> MeteredClient {
        MeteredClient::new(Arc::new(RecordedClient::new([response.into()])), db.clone())
    }

    #[tokio::test]
    async fn a_response_writes_one_row_priced_for_the_served_model() {
        for (role, name) in [
            (Role::Planner, "planner"),
            (Role::Writer, "writer"),
            (Role::Grader, "grader"),
        ] {
            let db = memory_db();
            // Served by a model other than the requested one, as after a fallback.
            let served = if role == Role::Writer {
                "claude-opus-5-5"
            } else {
                "claude-sonnet-5-5"
            };

            let result = metered(response(served), &db)
                .send(request(role), &|_| {})
                .await
                .expect("replayed");

            assert_eq!(result.model, served);
            let rows = rows(&db);
            assert_eq!(rows.len(), 1);
            let (provider, model, purpose, tokens, usd, course_id, units) = &rows[0];
            assert_eq!(
                (provider.as_str(), model.as_str(), purpose.as_str()),
                ("anthropic", served, name)
            );
            assert_eq!(*tokens, [1000, 2000, 3000, 4000]);
            // Opus: 1000×4 + 2000×20 + 3000×0.2 + 4000×5; Sonnet: half of each price.
            let expected = if served == "claude-opus-5-5" { 0.0646 } else { 0.0323 };
            assert!((usd - expected).abs() < 1e-12, "{usd}");
            assert_eq!((course_id, units), (&None, &None));
        }
    }

    #[tokio::test]
    async fn a_failed_request_writes_no_row() {
        let db = memory_db();
        let overloaded = "event: error\ndata: {\"type\": \"error\", \"error\": \
                          {\"type\": \"overloaded_error\", \"message\": \"busy\"}}\n\n";

        let result = metered(overloaded, &db).send(request(Role::Writer), &|_| {}).await;

        assert!(matches!(result, Err(AiError::Api { .. })), "{result:?}");
        assert!(rows(&db).is_empty());
    }

    #[tokio::test]
    async fn a_row_that_cannot_be_written_does_not_fail_the_response() {
        let db = memory_db();
        db.conn()
            .expect("lock")
            .execute_batch("DROP TABLE cost_events")
            .expect("dropped");

        let result = metered(response("claude-opus-5-5"), &db)
            .send(request(Role::Writer), &|_| {})
            .await;

        assert_eq!(result.expect("still a response").usage.output_tokens, 2000);
    }

    #[test]
    fn the_default_models_give_the_specs_estimates() {
        let db = memory_db();
        let models = Models::from_settings(&db.conn().expect("lock")).expect("models");

        for (depth, figure) in [(1, 0.01), (2, 0.06), (3, 0.20), (4, 0.60)] {
            let usd = estimate(depth, &models);
            assert!((usd - figure).abs() <= figure * 0.25, "d{depth}: {usd}");
        }
        let thorough = estimate(5, &models);
        assert!((2.0..=6.0).contains(&thorough), "d5: {thorough}");
    }

    #[test]
    fn the_estimate_uses_the_configured_models() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let default = estimate_configured(&conn, 3).expect("estimate");

        settings::update(&conn, "models.planner", &json!("claude-sonnet-5-5")).expect("stored");

        let cheaper = estimate_configured(&conn, 3).expect("estimate");
        assert!((cheaper - default / 2.0).abs() < 1e-12, "{cheaper} of {default}");
    }

    #[test]
    fn an_unknown_depth_is_an_error_rather_than_free() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        for depth in [0, 6] {
            assert!(matches!(estimate_configured(&conn, depth), Err(DbError::Invalid(_))));
        }
    }
}
