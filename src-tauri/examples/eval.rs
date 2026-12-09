//! The generating half of the teaching-quality eval (DEC-02; `npm run eval`): every query of
//! `eval/queries.json` as a depth-3 lesson, through the app's own generator and the live API.
//! It costs money. It writes only into the run folder it is given: no database, no `cost_events`.
//! Never print or write the API key.

use std::error::Error;
use std::path::Path;
use std::process::ExitCode;
use std::sync::{Arc, Mutex, PoisonError};

use feynman_lib::ai::client::HttpClient;
use feynman_lib::ai::{pricing, AiClient, AiError, AiRequest, BoxFuture, MessageResult, Role, Usage};
use feynman_lib::gen::lesson::{generate_lesson_d23, LessonOutcome};
use feynman_lib::gen::{GenError, LessonCheck, LessonProfile, LessonValidator};
use feynman_lib::secrets::{KeyringStore, SecretName, SecretStore};
use serde::Deserialize;
use serde_json::{json, Value};

const QUERIES: &str = include_str!("../../eval/queries.json");
const DEPTH: u8 = 3;

#[derive(Debug, Deserialize)]
struct Query {
    id: String,
    category: String,
    query: String,
}

fn queries() -> Result<Vec<Query>, serde_json::Error> {
    serde_json::from_str(QUERIES)
}

fn check_key(secrets: &dyn SecretStore) -> Result<(), String> {
    match secrets.get(SecretName::Anthropic) {
        Ok(Some(_)) => Ok(()),
        Ok(None) => Err("no Anthropic key: set it in Feynman's Settings".to_owned()),
        Err(error) => Err(format!(
            "cannot read the Anthropic key set in Feynman's Settings: {error}"
        )),
    }
}

/// An `AiClient` that remembers the served model and usage of every response of `inner`.
struct UsageMeter {
    inner: Box<dyn AiClient>,
    seen: Mutex<Vec<(String, Usage)>>,
}

impl UsageMeter {
    fn new(inner: Box<dyn AiClient>) -> Self {
        Self {
            inner,
            seen: Mutex::default(),
        }
    }

    fn seen(&self) -> Vec<(String, Usage)> {
        self.seen.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }
}

impl AiClient for UsageMeter {
    fn send<'a>(
        &'a self,
        req: AiRequest,
        on_text: &'a (dyn Fn(&str) + Send + Sync),
    ) -> BoxFuture<'a, Result<MessageResult, AiError>> {
        Box::pin(async move {
            let result = self.inner.send(req, on_text).await?;
            self.seen
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push((result.model.clone(), result.usage));
            Ok(result)
        })
    }
}

/// There is no webview here to run `validateLesson()`; the schema check and repair still run.
struct PassThrough;

impl LessonValidator for PassThrough {
    fn validate<'a>(&'a self, _: &'a Value, _: LessonProfile) -> BoxFuture<'a, Result<LessonCheck, GenError>> {
        Box::pin(async { Ok(LessonCheck::default()) })
    }
}

fn write_json(path: &Path, value: &Value) -> Result<(), Box<dyn Error>> {
    std::fs::write(path, serde_json::to_string_pretty(value)?)?;
    Ok(())
}

/// Generates the queries one at a time and writes `<run_dir>/<id>.json` for each. A query that
/// fails is written with its reason and the run goes on; only a file that cannot be written ends it.
async fn run_queries(client: &dyn AiClient, queries: &[Query], run_dir: &Path) -> Result<(), Box<dyn Error>> {
    let model = Role::Planner.default_model();
    for (index, query) in queries.iter().enumerate() {
        let generated = generate_lesson_d23(client, &PassThrough, model, &query.query, DEPTH, &|_| {}).await;
        let mut entry = match generated {
            Ok(LessonOutcome::Ready { lesson, warnings, log }) => {
                json!({"outcome": "ready", "lesson": lesson, "warnings": warnings, "log": log})
            }
            Ok(LessonOutcome::Failed { reason, log }) => {
                json!({"outcome": "failed", "reason": reason, "log": log})
            }
            Err(error) => json!({"outcome": "error", "reason": error.to_string()}),
        };
        entry["id"] = json!(query.id);
        entry["category"] = json!(query.category);
        entry["query"] = json!(query.query);
        write_json(&run_dir.join(format!("{}.json", query.id)), &entry)?;

        let outcome = entry["outcome"].as_str().unwrap_or_default();
        let reason = entry["reason"]
            .as_str()
            .map_or_else(String::new, |reason| format!(" ({reason})"));
        println!("[{}/{}] {}: {outcome}{reason}", index + 1, queries.len(), query.id);
    }
    Ok(())
}

fn total_usd(calls: &[(String, Usage)]) -> f64 {
    // Not `sum()`: of no calls it is -0.0, which prints as "$-0.00".
    calls
        .iter()
        .fold(0.0, |total, (model, usage)| total + pricing::usd(model, usage))
}

/// Writes `<run_dir>/run.json` and returns the run's total cost.
fn write_summary(run_dir: &Path, calls: &[(String, Usage)]) -> Result<f64, Box<dyn Error>> {
    let usd = total_usd(calls);
    let calls: Vec<Value> = calls
        .iter()
        .map(|(model, usage)| {
            json!({
                "model": model,
                "input_tokens": usage.input_tokens,
                "output_tokens": usage.output_tokens,
                "cache_read_input_tokens": usage.cache_read_input_tokens,
                "cache_creation_input_tokens": usage.cache_creation_input_tokens,
            })
        })
        .collect();
    let summary = json!({"model": Role::Planner.default_model(), "usd": usd, "calls": calls});
    write_json(&run_dir.join("run.json"), &summary)?;
    Ok(usd)
}

async fn run(run_dir: &Path) -> Result<(), Box<dyn Error>> {
    let secrets: Arc<dyn SecretStore> = Arc::new(KeyringStore);
    check_key(secrets.as_ref())?;
    let meter = UsageMeter::new(Box::new(HttpClient::new(secrets)));

    let generated = run_queries(&meter, &queries()?, run_dir).await;
    // Also after an error: what was spent is still reported.
    let usd = write_summary(run_dir, &meter.seen())?;
    println!("Total API cost: ${usd:.2}");
    generated
}

#[tokio::main]
async fn main() -> ExitCode {
    let Some(run_dir) = std::env::args_os().nth(1) else {
        eprintln!("usage: eval <run folder> (use `npm run eval`)");
        return ExitCode::FAILURE;
    };
    match run(Path::new(&run_dir)).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::path::PathBuf;

    use feynman_lib::ai::prompts::lesson_system;
    use feynman_lib::ai::recorded::{sse_text_response, RecordedClient};
    use feynman_lib::secrets::MemoryStore;

    use super::*;

    const D3: &str = include_str!("../../src/lesson/fixtures/lesson.d3.json");
    const REFUSAL: &str = include_str!("../tests/fixtures/sse/refusal.sse");

    /// A new empty folder, removed when dropped.
    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("feynman-eval-{}", ulid::Ulid::new()));
            std::fs::create_dir(&path).expect("temp dir");
            Self(path)
        }

        fn read(&self, name: &str) -> Value {
            let text = std::fs::read_to_string(self.0.join(name)).expect("written");
            serde_json::from_str(&text).expect("JSON")
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn query(id: &str) -> Query {
        Query {
            id: id.to_owned(),
            category: "science".to_owned(),
            query: format!("Teach me {id}"),
        }
    }

    fn valid() -> String {
        sse_text_response(D3, "end_turn")
    }

    fn not_json() -> String {
        sse_text_response("not JSON", "end_turn")
    }

    #[test]
    fn there_are_two_short_queries_of_each_category() {
        let queries = queries().expect("eval/queries.json parses");
        let ids: Vec<&str> = queries.iter().map(|query| query.id.as_str()).collect();
        let mut expected = Vec::new();
        for category in ["science", "programming", "history", "maths", "practical"] {
            expected.extend([format!("{category}-1"), format!("{category}-2")]);
        }
        assert_eq!(ids, expected);
        for query in queries {
            assert!(query.id.starts_with(&query.category), "{}", query.id);
            assert!(!query.query.trim().is_empty(), "{}", query.id);
            assert!(query.query.chars().count() < 500, "{}", query.id);
            assert!(!query.query.contains('\n'), "{}", query.id);
        }
    }

    #[test]
    fn a_missing_key_is_reported_with_where_to_set_it() {
        let store = MemoryStore::default();
        let error = check_key(&store).expect_err("no key");
        assert!(error.contains("Settings"), "{error}");

        store.set(SecretName::Anthropic, "test-key").expect("stored");
        assert_eq!(check_key(&store), Ok(()));
    }

    #[tokio::test]
    async fn every_query_gets_a_file_and_a_failure_does_not_stop_the_run() {
        let dir = TempDir::new();
        // Ready; invalid twice (the call and its repair); refused; ready again.
        let client = RecordedClient::new([valid(), not_json(), not_json(), REFUSAL.to_owned(), valid()]);
        let queries = ["a", "b", "c", "d"].map(query);

        run_queries(&client, &queries, &dir.0).await.expect("written");

        let entries: BTreeMap<&str, Value> = ["a", "b", "c", "d"]
            .map(|id| (id, dir.read(&format!("{id}.json"))))
            .into();
        for (id, entry) in &entries {
            assert_eq!(entry["id"], *id);
            assert_eq!(entry["category"], "science");
            assert_eq!(entry["query"], format!("Teach me {id}"));
        }
        let lesson: Value = serde_json::from_str(D3).expect("fixture");
        for id in ["a", "d"] {
            assert_eq!(entries[id]["outcome"], "ready");
            assert_eq!(entries[id]["lesson"], lesson);
            assert_eq!(entries[id]["warnings"], json!([]));
            assert_eq!(entries[id]["log"], json!([]));
        }
        assert_eq!(entries["b"]["outcome"], "failed");
        assert_eq!(entries["b"]["reason"], "no usable lesson after repair");
        assert_eq!(entries["b"]["log"].as_array().map(Vec::len), Some(2));
        assert_eq!(entries["c"]["outcome"], "error");
        let reason = entries["c"]["reason"].as_str().expect("reason");
        assert!(reason.contains("refused"), "{reason}");

        let first = &client.requests()[0];
        assert_eq!(first.model, Role::Planner.default_model());
        assert_eq!(first.system, lesson_system(3));
        assert_eq!(first.user, "Teach me a");
    }

    #[tokio::test]
    async fn the_total_cost_covers_every_response_including_the_repair() {
        let dir = TempDir::new();
        let meter = UsageMeter::new(Box::new(RecordedClient::new([not_json(), valid()])));

        run_queries(&meter, &[query("a")], &dir.0).await.expect("written");
        let usd = write_summary(&dir.0, &meter.seen()).expect("written");

        // What `sse_text_response` reports for one response.
        let usage = Usage {
            input_tokens: 1,
            output_tokens: 1,
            ..Usage::default()
        };
        let expected = 2.0 * pricing::usd("claude-opus-5-5", &usage);
        assert!(expected > 0.0);
        assert!((usd - expected).abs() < 1e-12, "{usd}");

        let summary = dir.read("run.json");
        assert_eq!(summary["model"], Role::Planner.default_model());
        assert_eq!(summary["usd"].as_f64(), Some(usd));
        let call = json!({
            "model": "claude-opus-5-5",
            "input_tokens": 1,
            "output_tokens": 1,
            "cache_read_input_tokens": 0,
            "cache_creation_input_tokens": 0,
        });
        assert_eq!(summary["calls"], json!([call, call]));
    }

    #[test]
    fn a_run_without_responses_costs_zero() {
        assert_eq!(format!("{:.2}", total_usd(&[])), "0.00");
    }
}
