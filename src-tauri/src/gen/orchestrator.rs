//! Runs a generation in the background (spec: Platform & Stack » Generation pipeline): creates the
//! course, calls the pipeline, saves what it returns and reports `gen://progress`. A lesson's images
//! are resolved after it is reported done. Depth-4/5 courses continue in [`super::jit`].

use std::sync::{Arc, Mutex, PoisonError};

use rusqlite::Connection;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use super::jit::{Context, Generations};
use super::lesson::{generate_lesson_d23, LessonOutcome};
use super::quick::{generate_quick_answer, QuickOutcome};
use super::validate_ipc::PendingValidations;
use super::{LessonValidator, LogEntry, Phase};
use crate::ai::prompts::activity_schema_version;
use crate::ai::{Ai, AiClient, Role};
use crate::db::commands::with_conn;
use crate::db::{repo_activities, repo_courses, repo_generation_log, repo_lessons, repo_media, Db, DbError};
use crate::media::speakable::speakable;
use crate::settings;

/// The longest query, in characters: the limit of the Home box.
const MAX_QUERY_CHARS: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProgressPhase {
    Planning,
    Writing,
    Validating,
    Done,
    Failed,
}

/// The payload of `gen://progress`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub course_id: String,
    /// Absent while a course is being planned.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lesson_id: Option<String>,
    pub phase: ProgressPhase,
    pub pct: u8,
    pub message: String,
}

/// The payload of `gen://quick-text`: the whole of a depth-1 answer written so far.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickText {
    pub course_id: String,
    pub text: String,
}

/// The event that carries [`QuickText`].
pub const TEXT_EVENT: &str = "gen://quick-text";

/// Checks the request and creates its course row and, for depths 1 to 3, its lesson row. A depth-4
/// or depth-5 course gets its lessons from its plan. Returns the ids.
pub(super) fn create_generation(
    conn: &Connection,
    query: &str,
    depth: u8,
) -> Result<(String, Option<String>), DbError> {
    if !matches!(depth, 1..=5) {
        return Err(DbError::Invalid(format!("depth {depth} cannot be generated yet")));
    }
    if query.is_empty() || query.chars().count() > MAX_QUERY_CHARS {
        return Err(DbError::Invalid(format!(
            "the question must be 1 to {MAX_QUERY_CHARS} characters"
        )));
    }
    let transaction = conn.unchecked_transaction()?;
    let course = repo_courses::create_course(&transaction, query, i64::from(depth))?;
    let lesson = if depth < 4 {
        let lesson = repo_lessons::insert_lesson(&transaction, &course.id, 0, 0, query, "planned")?;
        Some(lesson.id)
    } else {
        None
    };
    transaction.commit()?;
    Ok((course.id, lesson))
}

fn text<'a>(value: &'a Value, field: &str) -> Result<&'a str, DbError> {
    value[field]
        .as_str()
        .ok_or_else(|| DbError::Invalid(format!("the lesson has no text \"{field}\"")))
}

/// The lesson's activities in block order, each with its assessment key.
fn activities(lesson: &Value) -> Vec<(&Value, Option<String>)> {
    let blocks = lesson["blocks"].as_array().into_iter().flatten();
    let mut found = Vec::new();
    for (index, block) in blocks.enumerate() {
        match block["kind"].as_str() {
            Some("activity") => found.push((&block["activity"], None)),
            Some("assessment") => {
                let key = format!("assessment-{index}");
                let items = block["activities"].as_array().into_iter().flatten();
                found.extend(items.map(|item| (item, Some(key.clone()))));
            }
            _ => {}
        }
    }
    found
}

/// Each image block's index and request.
fn image_requests(lesson: &Value) -> impl Iterator<Item = (i64, &Value)> {
    let blocks = lesson["blocks"].as_array().into_iter().flatten();
    (0..)
        .zip(blocks)
        .filter(|(_, block)| block["kind"] == "image")
        .map(|(index, block)| (index, &block["request"]))
}

/// Each video block's index and request.
fn video_requests(lesson: &Value) -> impl Iterator<Item = (i64, &Value)> {
    let blocks = lesson["blocks"].as_array().into_iter().flatten();
    (0..)
        .zip(blocks)
        .filter(|(_, block)| block["kind"] == "video")
        .map(|(index, block)| (index, &block["request"]))
}

/// Each narrated text block's index and speakable text. A block with nothing left to say (only
/// code, say) is skipped.
fn narrations(lesson: &Value) -> impl Iterator<Item = (i64, String)> + '_ {
    let blocks = lesson["blocks"].as_array().into_iter().flatten();
    (0..).zip(blocks).filter_map(|(index, block)| {
        if block["kind"] != "text" || block["narrate"] != true {
            return None;
        }
        let spoken = speakable(block["markdown"].as_str()?);
        (!spoken.is_empty()).then_some((index, spoken))
    })
}

/// Saves a generated lesson, all of it or nothing. A depth-2 or depth-3 lesson is its whole course,
/// so it also gives the course its title and status; a depth-4/5 course has those from its plan.
pub(super) fn save_lesson(conn: &Connection, course_id: &str, lesson_id: &str, lesson: &Value) -> Result<(), DbError> {
    let transaction = conn.unchecked_transaction()?;
    repo_lessons::set_lesson_content(&transaction, lesson_id, lesson, text(lesson, "summary")?)?;
    repo_lessons::set_lesson_status(&transaction, lesson_id, "ready")?;
    // A remedial lesson is not its course's lesson: it leaves the course's title and status alone.
    let planned = repo_lessons::get_lesson(&transaction, lesson_id)?.kind == "planned";
    if planned && repo_courses::get_course(&transaction, course_id)?.depth < 4 {
        repo_courses::set_course_title_and_plan(&transaction, course_id, text(lesson, "title")?, None)?;
        repo_courses::set_course_status(&transaction, course_id, "ready")?;
    }
    for (index, request) in image_requests(lesson) {
        repo_media::insert_pending(&transaction, course_id, lesson_id, index, "image", request)?;
    }
    let settings = settings::load(&transaction)?;
    // With videos off, the block has no row and shows nothing.
    if settings.media_video_enabled {
        for (index, request) in video_requests(lesson) {
            repo_media::insert_pending(&transaction, course_id, lesson_id, index, "video", request)?;
        }
    }
    let voice = settings.tts_voice;
    for (index, text) in narrations(lesson) {
        let request = json!({ "text": text, "voice": voice });
        repo_media::insert_pending(&transaction, course_id, lesson_id, index, "narration", &request)?;
    }
    for (position, (activity, assessment_key)) in (0..).zip(activities(lesson)) {
        let kind = text(activity, "type")?;
        let version =
            activity_schema_version(kind).ok_or_else(|| DbError::Invalid(format!("unknown activity type {kind}")))?;
        repo_activities::insert_activity(
            &transaction,
            lesson_id,
            text(activity, "key")?,
            kind,
            version,
            activity,
            assessment_key.as_deref(),
            position,
        )?;
    }
    transaction.commit()?;
    Ok(())
}

/// Where one generation reports to.
pub(super) struct Run<'a> {
    pub(super) db: &'a Db,
    pub(super) emit: &'a (dyn Fn(Progress) + Send + Sync),
    pub(super) course_id: &'a str,
    /// `None` for a course plan.
    pub(super) lesson_id: Option<&'a str>,
}

impl Run<'_> {
    pub(super) fn progress(&self, phase: ProgressPhase, pct: u8, message: &str) {
        (self.emit)(Progress {
            course_id: self.course_id.to_owned(),
            lesson_id: self.lesson_id.map(str::to_owned),
            phase,
            pct,
            message: message.to_owned(),
        });
    }

    /// Writes to `generation_log`. A failure is only printed: there is nowhere else to report it.
    pub(super) fn log(&self, entries: &[LogEntry]) {
        for entry in entries {
            let written = with_conn(self.db, |conn| {
                repo_generation_log::insert_log(
                    conn,
                    Some(self.course_id),
                    self.lesson_id,
                    entry.level,
                    &entry.message,
                    Some(entry.detail.clone()),
                )
            });
            if let Err(error) = written {
                eprintln!(
                    "feynman: could not log \"{}\" for course {}: {error}",
                    entry.message, self.course_id
                );
            }
        }
    }

    pub(super) fn log_error(&self, message: &str) {
        self.log(&[LogEntry {
            level: "error",
            message: message.to_owned(),
            detail: Value::Null,
        }]);
    }

    /// Marks the course, and its lesson if it has one, `failed` and reports why: for a generation the
    /// course cannot do without. The rows are gone if the course was deleted meanwhile, which is only
    /// printed.
    pub(super) fn fail(&self, reason: &str) {
        let marked = with_conn(self.db, |conn| {
            if let Some(lesson_id) = self.lesson_id {
                repo_lessons::set_lesson_status(conn, lesson_id, "failed")?;
            }
            repo_courses::set_course_status(conn, self.course_id, "failed")
        });
        if let Err(error) = marked {
            eprintln!("feynman: could not mark course {} failed: {error}", self.course_id);
        }
        self.progress(ProgressPhase::Failed, 100, reason);
    }

    /// Logs an error the pipeline did not log itself, then fails.
    pub(super) fn abort(&self, reason: &str) {
        self.log_error(reason);
        self.fail(reason);
    }
}

/// Generates the lesson of an already created course and saves it. Every way it can end is
/// recorded in the database and reported through `emit`.
#[allow(clippy::too_many_arguments)] // the collaborators, then what to generate
pub async fn run_generation(
    db: &Db,
    client: &dyn AiClient,
    validator: &dyn LessonValidator,
    emit: &(dyn Fn(Progress) + Send + Sync),
    course_id: &str,
    lesson_id: &str,
    query: &str,
    depth: u8,
) {
    let run = Run {
        db,
        emit,
        course_id,
        lesson_id: Some(lesson_id),
    };
    // The caller has already claimed the lesson (`generating`); the task must not write that
    // status itself, or it could undo a cancel that reset the lesson before the task first ran.
    // The lock is released when this returns, before anything is awaited.
    let model = with_conn(db, |conn| settings::model_for(conn, Role::Planner));
    let model = match model {
        Ok(model) => model,
        Err(error) => return run.abort(&error),
    };

    let on_phase = |phase| match phase {
        Phase::Writing => run.progress(ProgressPhase::Writing, 10, "Writing the lesson"),
        Phase::Validating => run.progress(ProgressPhase::Validating, 80, "Checking the lesson"),
    };
    match generate_lesson_d23(client, validator, &model, query, depth, &on_phase).await {
        Ok(LessonOutcome::Ready { lesson, log, .. }) => {
            run.log(&log); // the warnings are already in it
            match with_conn(db, |conn| save_lesson(conn, course_id, lesson_id, &lesson)) {
                Ok(()) => run.progress(ProgressPhase::Done, 100, "The lesson is ready"),
                Err(error) => run.abort(&error),
            }
        }
        Ok(LessonOutcome::Failed { reason, log }) => {
            run.log(&log);
            run.fail(&reason);
        }
        Err(error) => run.abort(&error.to_string()),
    }
}

/// Answers a depth-1 question into its already created lesson. The text is reported through
/// `emit_text` as it streams in, each event holding all of it so far, and `done` comes after the
/// last of them. Every way it can end is recorded in the database and reported through `emit`.
pub async fn run_quick_answer(
    db: &Db,
    client: &dyn AiClient,
    emit: &(dyn Fn(Progress) + Send + Sync),
    emit_text: &(dyn Fn(QuickText) + Send + Sync),
    course_id: &str,
    lesson_id: &str,
    query: &str,
) {
    let run = Run {
        db,
        emit,
        course_id,
        lesson_id: Some(lesson_id),
    };
    let model = with_conn(db, |conn| settings::model_for(conn, Role::Writer));
    let model = match model {
        Ok(model) => model,
        Err(error) => return run.abort(&error),
    };

    run.progress(ProgressPhase::Writing, 10, "Writing the answer");
    let written = Mutex::new(String::new());
    let on_text = |piece: &str| {
        let mut written = written.lock().unwrap_or_else(PoisonError::into_inner);
        written.push_str(piece);
        emit_text(QuickText {
            course_id: course_id.to_owned(),
            text: written.clone(),
        });
    };
    match generate_quick_answer(client, &model, query, &on_text).await {
        Ok(QuickOutcome::Ready { lesson, log }) => {
            run.log(&log);
            match with_conn(db, |conn| save_lesson(conn, course_id, lesson_id, &lesson)) {
                Ok(()) => run.progress(ProgressPhase::Done, 100, "The answer is ready"),
                Err(error) => run.abort(&error),
            }
        }
        Ok(QuickOutcome::Failed { reason, log }) => {
            run.log(&log);
            run.fail(&reason);
        }
        Err(error) => run.abort(&error.to_string()),
    }
}

/// Creates a course for `query` and generates it in the background: the lesson of a depth-1/2/3
/// course, the plan of a depth-4/5 one. Returns the course id at once.
#[tauri::command]
pub async fn start_generation(
    app: AppHandle,
    db: tauri::State<'_, Db>,
    ai: tauri::State<'_, Ai>,
    pending: tauri::State<'_, Arc<PendingValidations>>,
    generations: tauri::State<'_, Generations>,
    query: String,
    depth: u8,
) -> Result<String, String> {
    let query = query.trim().to_owned();
    let (course_id, lesson_id) = with_conn(&db, |conn| create_generation(conn, &query, depth))?;
    let context = Context::of(app, &ai, &pending);
    generations.start_course(&context, &course_id, lesson_id, query, depth)?;
    Ok(course_id)
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;
    use std::time::Duration;

    use serde_json::json;

    use super::*;
    use crate::ai::recorded::{sse_text_chunks, sse_text_response, RecordedClient};
    use crate::ai::BoxFuture;
    use crate::db::repo_generation_log::Log;
    use crate::db::test_support::memory_db;
    use crate::gen::validate_ipc::IpcValidator;
    use crate::gen::{GenError, LessonCheck, LessonProfile};

    const D2: &str = include_str!("../../../src/lesson/fixtures/lesson.d2.json");
    const D3: &str = include_str!("../../../src/lesson/fixtures/lesson.d3.json");
    const REFUSAL: &str = include_str!("../../tests/fixtures/sse/refusal.sse");
    const QUERY: &str = "Why do screens mix red, green and blue?";
    /// The index of the first activity block in the depth-2 fixture.
    const ACTIVITY: usize = 4;

    /// Accepts every lesson that reaches it.
    struct Accepting;

    impl LessonValidator for Accepting {
        fn validate<'a>(&'a self, _: &'a Value, _: LessonProfile) -> BoxFuture<'a, Result<LessonCheck, GenError>> {
            Box::pin(async { Ok(LessonCheck::default()) })
        }
    }

    struct Ran {
        db: Db,
        course_id: String,
        lesson_id: String,
        events: Vec<Progress>,
    }

    impl Ran {
        fn course(&self) -> repo_courses::Course {
            repo_courses::get_course(&self.db.conn().expect("lock"), &self.course_id).expect("course")
        }

        fn lesson(&self) -> repo_lessons::Lesson {
            repo_lessons::get_lesson(&self.db.conn().expect("lock"), &self.lesson_id).expect("lesson")
        }

        fn activities(&self) -> Vec<repo_activities::Activity> {
            repo_activities::list_activities(&self.db.conn().expect("lock"), &self.lesson_id).expect("listed")
        }

        fn media(&self) -> Vec<repo_media::Media> {
            repo_media::list_for_lesson(&self.db.conn().expect("lock"), &self.lesson_id).expect("listed")
        }

        fn logs(&self) -> Vec<Log> {
            repo_generation_log::list_logs(&self.db.conn().expect("lock"), &self.course_id).expect("logs")
        }

        fn phases(&self) -> Vec<ProgressPhase> {
            self.events.iter().map(|event| event.phase).collect()
        }

        fn assert_failed(&self, reason: &str) {
            assert_eq!(self.course().status, "failed");
            assert_eq!(self.lesson().status, "failed");
            assert_eq!(self.lesson().content_json, None);
            assert!(self.activities().is_empty());
            let last = self.events.last().expect("an event");
            assert_eq!((last.phase, last.message.as_str()), (ProgressPhase::Failed, reason));
            let logs = self.logs();
            let errors: Vec<&str> = logs
                .iter()
                .filter(|log| log.level == "error")
                .map(|log| log.message.as_str())
                .collect();
            assert_eq!(errors, [reason]);
        }
    }

    async fn run(db: Db, client: &RecordedClient, validator: &dyn LessonValidator, depth: u8) -> Ran {
        let (course_id, lesson_id) = create_generation(&db.conn().expect("lock"), QUERY, depth).expect("created");
        let lesson_id = lesson_id.expect("a lesson");
        let events = Mutex::new(Vec::new());
        let emit = |progress| events.lock().expect("lock").push(progress);
        run_generation(&db, client, validator, &emit, &course_id, &lesson_id, QUERY, depth).await;
        Ran {
            db,
            course_id,
            lesson_id,
            events: events.into_inner().expect("events"),
        }
    }

    /// Runs a depth-1 answer. Returns what it did and each text event, in order.
    async fn run_quick(client: &RecordedClient) -> (Ran, Vec<QuickText>) {
        let db = memory_db();
        let (course_id, lesson_id) = create_generation(&db.conn().expect("lock"), QUERY, 1).expect("created");
        let lesson_id = lesson_id.expect("a lesson");
        // One log so that the order of progress and text events can be told.
        let log = Mutex::new(Vec::new());
        let emit = |progress: Progress| log.lock().expect("lock").push(Err(progress));
        let emit_text = |text: QuickText| log.lock().expect("lock").push(Ok(text));
        run_quick_answer(&db, client, &emit, &emit_text, &course_id, &lesson_id, QUERY).await;
        let log: Vec<Result<QuickText, Progress>> = log.into_inner().expect("log");
        let done_at = log
            .iter()
            .position(|event| matches!(event, Err(p) if p.phase == ProgressPhase::Done));
        if let Some(done_at) = done_at {
            assert!(log[done_at..].iter().all(Result::is_err), "text after done");
        }
        let texts = log.iter().filter_map(|event| event.clone().ok()).collect();
        let events = log.into_iter().filter_map(Result::err).collect();
        let ran = Ran {
            db,
            course_id,
            lesson_id,
            events,
        };
        (ran, texts)
    }

    fn fixture(text: &str) -> Value {
        serde_json::from_str(text).expect("fixture is JSON")
    }

    fn answer(lesson: &Value) -> String {
        sse_text_response(&lesson.to_string(), "end_turn")
    }

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row.get(0))
            .expect("count")
    }

    #[tokio::test]
    async fn an_accepted_lesson_is_saved_and_reported() {
        let client = RecordedClient::new([answer(&fixture(D2))]);

        let ran = run(memory_db(), &client, &Accepting, 2).await;

        let course = ran.course();
        assert_eq!(course.status, "ready");
        assert_eq!(course.title.as_deref(), fixture(D2)["title"].as_str());
        assert_eq!(course.plan_json, None);
        let lesson = ran.lesson();
        assert_eq!(lesson.status, "ready");
        assert_eq!(lesson.content_json, Some(fixture(D2)));
        assert_eq!(lesson.summary.as_deref(), fixture(D2)["summary"].as_str());
        assert!(lesson.generated_at.is_some());

        let saved = ran.activities();
        let rows: Vec<(&str, &str, i64, Option<&str>, i64)> = saved
            .iter()
            .map(|a| {
                (
                    a.key.as_str(),
                    a.activity_type.as_str(),
                    a.schema_version,
                    a.assessment_key.as_deref(),
                    a.position,
                )
            })
            .collect();
        assert_eq!(
            rows,
            [
                ("primary-colours-of-light", "mcq", 1, None, 0),
                ("red-plus-green", "fill_blank", 1, None, 1),
            ]
        );
        assert_eq!(saved[0].content_json, fixture(D2)["blocks"][ACTIVITY]["activity"]);

        assert_eq!(
            ran.phases(),
            [ProgressPhase::Writing, ProgressPhase::Validating, ProgressPhase::Done]
        );
        assert_eq!(
            serde_json::to_value(&ran.events[0]).expect("serializable"),
            json!({
                "courseId": ran.course_id, "lessonId": ran.lesson_id, "phase": "writing",
                "pct": 10, "message": "Writing the lesson",
            })
        );
        assert_eq!(ran.events.iter().map(|e| e.pct).collect::<Vec<_>>(), [10, 80, 100]);
        assert!(ran.logs().iter().all(|log| log.level == "info"));
    }

    fn words(count: usize) -> String {
        vec!["word"; count].join(" ")
    }

    #[tokio::test]
    async fn a_quick_answer_is_saved_as_one_text_block_without_activities_or_cards() {
        let text = words(60);
        let client = RecordedClient::new([sse_text_response(&text, "end_turn")]);

        let (ran, _) = run_quick(&client).await;

        assert_eq!(ran.course().status, "ready");
        assert_eq!(ran.course().title.as_deref(), Some(QUERY));
        let lesson = ran.lesson();
        assert_eq!(lesson.status, "ready");
        let content = lesson.content_json.expect("content");
        assert_eq!(
            content["blocks"],
            json!([{ "kind": "text", "markdown": text, "narrate": true }])
        );
        assert!(ran.activities().is_empty());
        assert_eq!(count(&ran.db.conn().expect("lock"), "review_cards"), 0);
        assert_eq!(client.requests()[0].role, Role::Writer);
        assert_eq!(ran.phases(), [ProgressPhase::Writing, ProgressPhase::Done]);
        assert!(ran.logs().iter().all(|log| log.level == "info"));
    }

    #[tokio::test]
    async fn a_mermaid_fence_becomes_a_diagram_block_after_the_text() {
        let answer = format!("{}\n\n```mermaid\ngraph TD\n  A --> B\n```\n", words(60));
        let client = RecordedClient::new([sse_text_response(&answer, "end_turn")]);

        let (ran, _) = run_quick(&client).await;

        let content = ran.lesson().content_json.expect("content");
        let kinds: Vec<&str> = content["blocks"]
            .as_array()
            .expect("blocks")
            .iter()
            .filter_map(|block| block["kind"].as_str())
            .collect();
        assert_eq!(kinds, ["text", "diagram"]);
        assert_eq!(content["blocks"][1]["mermaid"], "graph TD\n  A --> B");
        assert!(ran.activities().is_empty());
    }

    #[tokio::test]
    async fn streamed_text_events_hold_the_whole_text_so_far_and_come_before_done() {
        let client = RecordedClient::new([sse_text_chunks(&["Light ", "has ", "three colours."], "end_turn")]);

        let (ran, texts) = run_quick(&client).await;

        let seen: Vec<&str> = texts.iter().map(|text| text.text.as_str()).collect();
        assert_eq!(seen, ["Light ", "Light has ", "Light has three colours."]);
        assert!(texts.iter().all(|text| text.course_id == ran.course_id));
        assert_eq!(
            serde_json::to_value(&texts[0]).expect("serializable"),
            json!({ "courseId": ran.course_id, "text": "Light " })
        );
        assert_eq!(ran.phases().last(), Some(&ProgressPhase::Done));
    }

    #[tokio::test]
    async fn a_refused_quick_answer_fails_the_course_with_one_log_row() {
        let client = RecordedClient::new([REFUSAL]);

        let (ran, texts) = run_quick(&client).await;

        ran.assert_failed("the model refused the request: cyber");
        assert!(texts.is_empty());
    }

    #[tokio::test]
    async fn assessment_items_are_saved_with_their_blocks_key() {
        let client = RecordedClient::new([answer(&fixture(D3))]);

        let ran = run(memory_db(), &client, &Accepting, 3).await;

        let lesson = fixture(D3);
        let mut expected = Vec::new();
        for (index, block) in lesson["blocks"].as_array().expect("blocks").iter().enumerate() {
            if block["kind"] == "activity" {
                expected.push((block["activity"].clone(), None));
            }
            for item in block["activities"].as_array().into_iter().flatten() {
                expected.push((item.clone(), Some(format!("assessment-{index}"))));
            }
        }
        assert!(expected.iter().any(|(_, key)| key.is_some()));
        let saved = ran.activities();
        let positions: Vec<i64> = saved.iter().map(|a| a.position).collect();
        assert_eq!(positions, (0..).take(expected.len()).collect::<Vec<i64>>());
        let saved: Vec<(Value, Option<String>)> =
            saved.into_iter().map(|a| (a.content_json, a.assessment_key)).collect();
        assert_eq!(saved, expected);
    }

    /// The depth-2 fixture with image blocks put at indexes 1 and 3.
    fn with_two_images() -> Value {
        let mut lesson = fixture(D2);
        let blocks = lesson["blocks"].as_array_mut().expect("blocks");
        blocks.retain(|block| block["kind"] != "image");
        for (index, query) in [(1, "a prism"), (3, "a pixel grid")] {
            let request = json!({ "query": query, "alt": query, "purpose": "factual", "allowGenerated": false });
            blocks.insert(index, json!({ "kind": "image", "request": request }));
        }
        lesson
    }

    #[tokio::test]
    async fn each_narrated_text_block_with_something_to_say_gets_a_pending_narration_row() {
        let mut lesson = fixture(D2);
        let blocks = lesson["blocks"].as_array_mut().expect("blocks");
        blocks.retain(|block| block["kind"] != "image");
        let code = json!({ "kind": "text", "markdown": "```\nlet x = 1;\n```", "narrate": true });
        let silent = json!({ "kind": "text", "markdown": "Not read out.", "narrate": false });
        blocks.extend([code, silent]);
        let client = RecordedClient::new([answer(&lesson)]);

        let ran = run(memory_db(), &client, &Accepting, 2).await;

        let media = ran.media();
        let expected: Vec<(i64, String)> = (0..)
            .zip(lesson["blocks"].as_array().expect("blocks"))
            .filter(|(_, block)| block["kind"] == "text" && block["narrate"] == true)
            .map(|(index, block)| (index, speakable(block["markdown"].as_str().expect("markdown"))))
            .filter(|(_, text)| !text.is_empty())
            .collect();
        assert_eq!(expected.len(), 3);
        let rows: Vec<(Option<i64>, &str, &str, &Value)> = media
            .iter()
            .map(|m| (m.block_index, m.kind.as_str(), m.status.as_str(), &m.request_json))
            .collect();
        let requests: Vec<Value> = expected
            .iter()
            .map(|(_, text)| json!({ "text": text, "voice": "en_US-lessac-medium" }))
            .collect();
        let want: Vec<(Option<i64>, &str, &str, &Value)> = expected
            .iter()
            .zip(&requests)
            .map(|((index, _), request)| (Some(*index), "narration", "pending", request))
            .collect();
        assert_eq!(rows, want, "none for the code-only or the silent block");
        assert!(media
            .iter()
            .all(|m| m.lesson_id.as_deref() == Some(ran.lesson_id.as_str())));
    }

    #[tokio::test]
    async fn each_image_block_gets_a_pending_media_row_and_keeps_its_request() {
        let lesson = with_two_images();
        let client = RecordedClient::new([answer(&lesson)]);

        let ran = run(memory_db(), &client, &Accepting, 2).await;

        assert_eq!(ran.lesson().content_json, Some(lesson.clone()));
        let media = ran.media();
        let rows: Vec<(&str, &str, &str, Option<i64>, &Value)> = media
            .iter()
            .filter(|m| m.kind == "image")
            .map(|m| {
                (
                    m.course_id.as_str(),
                    m.kind.as_str(),
                    m.status.as_str(),
                    m.block_index,
                    &m.request_json,
                )
            })
            .collect();
        let course = ran.course_id.as_str();
        assert_eq!(
            rows,
            [
                (course, "image", "pending", Some(1), &lesson["blocks"][1]["request"]),
                (course, "image", "pending", Some(3), &lesson["blocks"][3]["request"]),
            ]
        );
    }

    #[tokio::test]
    async fn a_video_block_gets_a_pending_row_only_while_videos_are_enabled() {
        let request = json!({ "query": "how prisms work", "maxMinutes": 6, "why": "see refraction" });
        let mut lesson = fixture(D2);
        lesson["blocks"]
            .as_array_mut()
            .expect("blocks")
            .push(json!({ "kind": "video", "request": request }));
        let index = i64::try_from(lesson["blocks"].as_array().expect("blocks").len() - 1).expect("index");
        for (enabled, rows) in [(true, 1), (false, 0)] {
            let db = memory_db();
            settings::update(&db.conn().expect("lock"), "media.videoEnabled", &json!(enabled)).expect("stored");
            let client = RecordedClient::new([answer(&lesson)]);

            let ran = run(db, &client, &Accepting, 2).await;

            let videos: Vec<_> = ran.media().into_iter().filter(|m| m.kind == "video").collect();
            assert_eq!(videos.len(), rows, "enabled: {enabled}");
            if enabled {
                assert_eq!(
                    (videos[0].status.as_str(), videos[0].block_index),
                    ("pending", Some(index))
                );
                assert_eq!(videos[0].request_json, request);
            }
        }
    }

    #[tokio::test]
    async fn the_planner_model_from_the_settings_and_the_depths_schema_are_used() {
        for (depth, lesson, schema) in [
            (2, D2, include_str!("../../../schemas/lesson.d2.json")),
            (3, D3, include_str!("../../../schemas/lesson.d3.json")),
        ] {
            let db = memory_db();
            settings::update(&db.conn().expect("lock"), "models.planner", &json!("my-planner")).expect("stored");
            let client = RecordedClient::new([answer(&fixture(lesson))]);

            run(db, &client, &Accepting, depth).await;

            let requests = client.requests();
            assert_eq!(requests.len(), 1);
            assert_eq!(requests[0].role, Role::Planner);
            assert_eq!(requests[0].model, "my-planner");
            assert_eq!(requests[0].schema, Some(fixture(schema)));
            assert_eq!(requests[0].user, QUERY);
        }
    }

    #[tokio::test]
    async fn a_second_schema_failure_drops_the_activity_and_logs_it() {
        let mut invalid = fixture(D2);
        invalid["blocks"][ACTIVITY]["activity"]["difficulty"] = json!(9);
        let client = RecordedClient::new([answer(&invalid), answer(&invalid)]);

        let ran = run(memory_db(), &client, &Accepting, 2).await;

        assert_eq!(client.requests().len(), 2);
        assert_eq!(ran.course().status, "ready");
        let keys: Vec<String> = ran.activities().into_iter().map(|a| a.key).collect();
        assert_eq!(keys, ["red-plus-green"]);
        let logs = ran.logs();
        let messages: Vec<(&str, &str)> = logs
            .iter()
            .map(|log| (log.level.as_str(), log.message.as_str()))
            .collect();
        assert_eq!(
            messages,
            [("warn", "repair call"), ("warn", "dropped an invalid block")]
        );
        assert!(logs.iter().all(|log| log.lesson_id.as_deref() == Some(&ran.lesson_id)));
        assert_eq!(logs[1].detail_json.as_ref().expect("detail")["path"], "/blocks/4");
    }

    #[tokio::test]
    async fn a_lesson_with_no_text_block_left_is_saved_as_failed() {
        let mut invalid = fixture(D2);
        for block in invalid["blocks"].as_array_mut().expect("blocks") {
            if block["kind"] == "text" {
                block["narrate"] = json!("yes");
            }
        }
        let client = RecordedClient::new([answer(&invalid), answer(&invalid)]);

        let ran = run(memory_db(), &client, &Accepting, 2).await;

        ran.assert_failed("no text blocks after repair");
    }

    #[tokio::test]
    async fn a_pipeline_error_fails_the_course_with_one_log_row() {
        let client = RecordedClient::new([REFUSAL]);

        let ran = run(memory_db(), &client, &Accepting, 2).await;

        ran.assert_failed("the model refused the request: cyber");
        assert_eq!(ran.phases(), [ProgressPhase::Writing, ProgressPhase::Failed]);
    }

    #[tokio::test]
    async fn a_validator_that_does_not_answer_fails_the_generation() {
        let client = RecordedClient::new([answer(&fixture(D2))]);
        let silent = IpcValidator::with_send(Box::new(|_| Ok(())), Arc::default(), Duration::from_millis(10));

        let ran = run(memory_db(), &client, &silent, 2).await;

        ran.assert_failed("lesson validation: the lesson validator did not answer");
    }

    #[tokio::test]
    async fn a_lesson_that_cannot_be_saved_leaves_nothing_half_written() {
        let mut lesson = with_two_images();
        let keyed: Vec<usize> = (0..)
            .zip(lesson["blocks"].as_array().expect("blocks"))
            .filter(|(_, block)| block["kind"] == "activity")
            .map(|(index, _)| index)
            .collect();
        let key = lesson["blocks"][keyed[0]]["activity"]["key"].clone();
        lesson["blocks"][keyed[1]]["activity"]["key"] = key; // `activities` has UNIQUE (lesson_id, key)
        let client = RecordedClient::new([answer(&lesson)]);

        let ran = run(memory_db(), &client, &Accepting, 2).await;

        let reason = ran.events.last().expect("an event").message.clone();
        assert!(reason.starts_with("database: "), "{reason}");
        ran.assert_failed(&reason);
        assert_eq!(ran.course().title, None);
        assert!(ran.media().is_empty());
    }

    /// Deletes every course while the lesson is being checked.
    struct Deleting<'a>(&'a Db);

    impl LessonValidator for Deleting<'_> {
        fn validate<'a>(&'a self, _: &'a Value, _: LessonProfile) -> BoxFuture<'a, Result<LessonCheck, GenError>> {
            Box::pin(async {
                let conn = self.0.conn().expect("the lock is free during validation");
                conn.execute("DELETE FROM courses", []).expect("deleted");
                Ok(LessonCheck::default())
            })
        }
    }

    #[tokio::test]
    async fn a_course_deleted_while_generating_is_logged_without_panicking() {
        let db = memory_db();
        let (course_id, lesson_id) = create_generation(&db.conn().expect("lock"), QUERY, 2).expect("created");
        let lesson_id = lesson_id.expect("a lesson");
        let client = RecordedClient::new([answer(&fixture(D2))]);

        run_generation(&db, &client, &Deleting(&db), &|_| {}, &course_id, &lesson_id, QUERY, 2).await;

        let conn = db.conn().expect("lock");
        assert_eq!(count(&conn, "courses") + count(&conn, "activities"), 0);
        let logs = repo_generation_log::list_logs(&conn, &course_id).expect("logs");
        assert!(logs.iter().any(|log| log.level == "error"));
    }

    #[test]
    fn a_new_generation_is_a_planning_course_with_one_pending_lesson() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let longest = "é".repeat(MAX_QUERY_CHARS);

        let (course_id, lesson_id) = create_generation(&conn, &longest, 3).expect("created");

        let course = repo_courses::get_course(&conn, &course_id).expect("course");
        assert_eq!((course.status.as_str(), course.depth), ("planning", 3));
        let lesson = repo_lessons::get_lesson(&conn, &lesson_id.expect("a lesson")).expect("lesson");
        assert_eq!((lesson.module_index, lesson.lesson_index), (0, 0));
        assert_eq!(lesson.title, longest);
        assert_eq!((lesson.status.as_str(), lesson.kind.as_str()), ("pending", "planned"));
    }

    #[test]
    fn a_new_course_of_depth_four_or_five_has_no_lesson_yet() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        for depth in [4, 5] {
            let (course_id, lesson_id) = create_generation(&conn, QUERY, depth).expect("created");

            let course = repo_courses::get_course(&conn, &course_id).expect("course");
            assert_eq!((course.status.as_str(), course.depth), ("planning", i64::from(depth)));
            assert_eq!(lesson_id, None);
        }
        assert_eq!(count(&conn, "lessons"), 0);
    }

    #[test]
    fn other_depths_and_bad_queries_are_errors_and_save_nothing() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let too_long = "q".repeat(MAX_QUERY_CHARS + 1);

        for (query, depth) in [(QUERY, 0), (QUERY, 6), ("", 2), (&too_long, 2)] {
            let result = create_generation(&conn, query, depth);

            assert!(matches!(result, Err(DbError::Invalid(_))), "{depth} {}", query.len());
        }
        assert_eq!(count(&conn, "courses") + count(&conn, "lessons"), 0);
    }
}
