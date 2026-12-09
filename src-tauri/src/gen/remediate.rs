//! Remedial lessons (ISSUE-031, spec: Scope & Budget » Assessments, mastery and adaptive
//! suggestions): a short lesson written for the objectives a learner is weak at, inserted after the
//! lesson they just did. It is written with the planner role under its own limits, and the lesson
//! after it is not pre-fetched.

use rusqlite::Connection;
use serde_json::Value;

use super::lesson::{self, LessonOutcome};
use super::orchestrator::{save_lesson, ProgressPhase, Run};
use super::{LessonProfile, LessonValidator, Phase};
use crate::ai::prompts::remedial_system;
use crate::ai::{AiClient, AiRequest, Role};
use crate::db::commands::with_conn;
use crate::db::{repo_courses, repo_lessons, repo_suggestions, Db, DbError};
use crate::settings;

/// The longest title of a remedial lesson, in characters.
const MAX_TITLE_CHARS: usize = 80;

/// What the plan says an objective is, or the key itself when there is no plan or no such objective.
fn objective_text(plan: Option<&Value>, key: &str) -> String {
    let objectives = plan.map(|plan| &plan["objectives"]).and_then(Value::as_array);
    let found = objectives
        .into_iter()
        .flatten()
        .find(|objective| objective["key"] == key);
    found
        .and_then(|objective| objective["text"].as_str())
        .unwrap_or(key)
        .to_owned()
}

/// The title of a remedial lesson for these objectives.
pub(super) fn remedial_title(plan: Option<&Value>, keys: &[String]) -> String {
    let first = keys.first().map_or_else(String::new, |key| objective_text(plan, key));
    let more = if keys.len() > 1 {
        format!(" (+{})", keys.len() - 1)
    } else {
        String::new()
    };
    let room = MAX_TITLE_CHARS.saturating_sub(more.chars().count() + "Review: ".len());
    let shown: String = first.chars().take(room).collect();
    format!("Review: {}{more}", shown.trim_end())
}

/// The user message of a remedial lesson: the question, what to repair, what went wrong, and what
/// the course has taught so far.
fn remedial_message(
    query: &str,
    plan: Option<&Value>,
    request: &repo_suggestions::RemedialRequest,
    before: Option<&repo_lessons::Lesson>,
) -> String {
    let mut message = format!("{query}\n\n## Objectives to repair\n\n");
    for key in &request.objective_keys {
        message.push_str(&format!("- {key}: {}\n", objective_text(plan, key)));
    }
    if !request.misconceptions.is_empty() {
        message.push_str("\n## Mistakes the learner made\n\n");
        for misconception in &request.misconceptions {
            message.push_str(&format!("- {misconception}\n"));
        }
    }
    if let Some(plan) = plan {
        message.push_str(&format!("\n## Course plan\n\n{plan}\n"));
    }
    if let Some(before) = before {
        let summary = before.summary.as_deref().unwrap_or_default();
        let summary = summary.split_whitespace().collect::<Vec<_>>().join(" ");
        message.push_str(&format!(
            "\n## The lesson this one follows\n\n\"{}\": {summary}\n",
            before.title
        ));
    }
    message
}

/// The writer's request for a remedial lesson row.
fn remedial_request(conn: &Connection, course_id: &str, lesson_id: &str) -> Result<AiRequest, DbError> {
    let course = repo_courses::get_course(conn, course_id)?;
    let request = repo_suggestions::get_request(conn, lesson_id)?
        .ok_or_else(|| DbError::Invalid("this lesson is not a remedial lesson".to_owned()))?;
    let lesson = repo_lessons::get_lesson(conn, lesson_id)?;
    // Inserted right after it, so the one before it in the module is the lesson it follows.
    let before = repo_lessons::list_lessons(conn, course_id)?
        .into_iter()
        .rfind(|other| other.module_index == lesson.module_index && other.lesson_index < lesson.lesson_index);
    Ok(AiRequest {
        role: Role::Planner,
        model: settings::model_for(conn, Role::Planner)?,
        effort: Role::Planner.default_effort(),
        system: remedial_system(),
        user: remedial_message(&course.query, course.plan_json.as_ref(), &request, before.as_ref()),
        schema: None, // `lesson::generate_lesson` sets the depth-3 schema
        images: vec![],
    })
}

/// Generates and saves one remedial lesson, logging what happened. The error is the reason to report.
async fn write_remedial_lesson(
    run: &Run<'_>,
    client: &dyn AiClient,
    validator: &dyn LessonValidator,
    lesson_id: &str,
) -> Result<(), String> {
    let logged = |reason: String| {
        run.log_error(&reason);
        reason
    };
    let request = with_conn(run.db, |conn| remedial_request(conn, run.course_id, lesson_id)).map_err(logged)?;
    let on_phase = |phase| match phase {
        Phase::Writing => run.progress(ProgressPhase::Writing, 10, "Writing the lesson"),
        Phase::Validating => run.progress(ProgressPhase::Validating, 80, "Checking the lesson"),
    };
    let outcome = lesson::generate_lesson(client, validator, request, LessonProfile::Remedial, false, &on_phase)
        .await
        .map_err(|error| logged(error.to_string()))?;
    match outcome {
        LessonOutcome::Ready { lesson, log, .. } => {
            run.log(&log); // the warnings are already in it
            with_conn(run.db, |conn| save_lesson(conn, run.course_id, lesson_id, &lesson)).map_err(logged)
        }
        LessonOutcome::Failed { reason, log } => {
            run.log(&log);
            Err(reason)
        }
    }
}

/// Generates one remedial lesson. `Ok(true)` when it ended `ready`; `Ok(false)` when it ended
/// `failed`, which leaves the course and its other lessons as they were.
///
/// # Errors
///
/// When a failed lesson cannot be marked `failed`, as after its course was deleted.
pub async fn run_remedial_lesson(
    db: &Db,
    client: &dyn AiClient,
    validator: &dyn LessonValidator,
    emit: &(dyn Fn(super::orchestrator::Progress) + Send + Sync),
    course_id: &str,
    lesson_id: &str,
) -> Result<bool, String> {
    let run = Run {
        db,
        emit,
        course_id,
        lesson_id: Some(lesson_id),
    };
    match write_remedial_lesson(&run, client, validator, lesson_id).await {
        Ok(()) => {
            run.progress(ProgressPhase::Done, 100, "The lesson is ready");
            Ok(true)
        }
        Err(reason) => {
            let marked = with_conn(db, |conn| repo_lessons::set_lesson_status(conn, lesson_id, "failed"));
            run.progress(ProgressPhase::Failed, 100, &reason);
            marked.map(|()| false)
        }
    }
}

/// Checks a request for a remedial lesson and inserts its row after `after_lesson_id`, or finds the
/// open one for the same objectives. `true` when the row is new. The caller holds the connection's
/// lock, so no second request can slip between the check and the insert.
///
/// # Errors
///
/// For no objectives, or a lesson that is unknown or of another course.
pub(super) fn add_remedial_lesson(
    conn: &Connection,
    course_id: &str,
    after_lesson_id: &str,
    objective_keys: &[String],
) -> Result<(repo_lessons::Lesson, bool), DbError> {
    let keys = repo_suggestions::normalized_keys(objective_keys);
    if keys.is_empty() || keys.iter().any(String::is_empty) {
        return Err(DbError::Invalid("a remedial lesson needs objectives".to_owned()));
    }
    let after = repo_lessons::get_lesson(conn, after_lesson_id)?;
    if after.course_id != course_id {
        return Err(DbError::Invalid("the lesson belongs to another course".to_owned()));
    }
    if let Some(open) = repo_suggestions::find_open_remedial(conn, course_id, &keys)? {
        return Ok((open, false));
    }
    let course = repo_courses::get_course(conn, course_id)?;
    let misconceptions = repo_suggestions::misconceptions_for(conn, course_id, &keys)?;
    let title = remedial_title(course.plan_json.as_ref(), &keys);
    let lesson = repo_lessons::insert_remedial_after(conn, after_lesson_id, &title)?;
    let request = repo_suggestions::RemedialRequest {
        objective_keys: keys,
        misconceptions,
    };
    if let Err(error) = repo_suggestions::save_request(conn, &lesson.id, &request) {
        // `insert_remedial_after` has its own transaction, so a row without its request is removed here.
        conn.execute("DELETE FROM lessons WHERE id = ?1", [&lesson.id])?;
        return Err(error);
    }
    Ok((lesson, true))
}
