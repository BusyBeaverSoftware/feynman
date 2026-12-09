//! The database commands the front end can call, wrapped by `src/ipc/db.ts`. Courses, lessons
//! and activities are created by the backend only, so there are no commands for that.

use rusqlite::Connection;

use super::repo_activities::{self, Activity};
use super::repo_attempts::{self, Attempt, AttemptResult, NewAttempt, PendingAttempt};
use super::repo_courses::{self, Course};
use super::repo_lessons::{self, Lesson};
use super::repo_mastery::{self, ObjectiveMastery};
use super::{Db, DbError};

/// Runs a repository function on the locked connection, with the error as text for the webview.
pub(crate) fn with_conn<T>(db: &Db, run: impl FnOnce(&Connection) -> Result<T, DbError>) -> Result<T, String> {
    db.conn().and_then(|conn| run(&conn)).map_err(|error| error.to_string())
}

// `async` runs these off the main thread, so disk access never stalls the window.

#[tauri::command(async)]
pub fn list_recent_courses(db: tauri::State<'_, Db>, limit: u32) -> Result<Vec<Course>, String> {
    with_conn(&db, |conn| repo_courses::list_recent_courses(conn, limit))
}

#[tauri::command(async)]
pub fn get_course(db: tauri::State<'_, Db>, id: String) -> Result<Course, String> {
    with_conn(&db, |conn| repo_courses::get_course(conn, &id))
}

#[tauri::command(async)]
pub fn touch_course_opened(db: tauri::State<'_, Db>, id: String) -> Result<(), String> {
    with_conn(&db, |conn| repo_courses::touch_course_opened(conn, &id))
}

#[tauri::command(async)]
pub fn delete_course(db: tauri::State<'_, Db>, id: String) -> Result<(), String> {
    with_conn(&db, |conn| repo_courses::delete_course(conn, db.data_dir(), &id))
}

#[tauri::command(async)]
pub fn list_lessons(db: tauri::State<'_, Db>, course_id: String) -> Result<Vec<Lesson>, String> {
    with_conn(&db, |conn| repo_lessons::list_lessons(conn, &course_id))
}

#[tauri::command(async)]
pub fn get_lesson(db: tauri::State<'_, Db>, id: String) -> Result<Lesson, String> {
    with_conn(&db, |conn| repo_lessons::get_lesson(conn, &id))
}

#[tauri::command(async)]
pub fn list_activities(db: tauri::State<'_, Db>, lesson_id: String) -> Result<Vec<Activity>, String> {
    with_conn(&db, |conn| repo_activities::list_activities(conn, &lesson_id))
}

#[tauri::command(async)]
pub fn save_attempt(db: tauri::State<'_, Db>, attempt: NewAttempt) -> Result<Attempt, String> {
    with_conn(&db, |conn| repo_attempts::save_attempt(conn, attempt))
}

#[tauri::command(async)]
pub fn list_attempts(db: tauri::State<'_, Db>, activity_id: String) -> Result<Vec<Attempt>, String> {
    with_conn(&db, |conn| repo_attempts::list_attempts(conn, &activity_id))
}

#[tauri::command(async)]
pub fn list_objective_mastery(db: tauri::State<'_, Db>, course_id: String) -> Result<Vec<ObjectiveMastery>, String> {
    with_conn(&db, |conn| repo_mastery::list_objective_mastery(conn, &course_id))
}

#[tauri::command(async)]
pub fn set_objective_mastery(
    db: tauri::State<'_, Db>,
    course_id: String,
    objective_key: String,
    mastery: f64,
    evidence_count: i64,
) -> Result<(), String> {
    with_conn(&db, |conn| {
        repo_mastery::set_objective_mastery(conn, &course_id, &objective_key, mastery, evidence_count)
    })
}

#[tauri::command(async)]
pub fn update_attempt_result(
    db: tauri::State<'_, Db>,
    activity_id: String,
    attempt_number: i64,
    result: AttemptResult,
) -> Result<Attempt, String> {
    with_conn(&db, |conn| {
        repo_attempts::update_attempt_result(conn, &activity_id, attempt_number, result)
    })
}

#[tauri::command(async)]
pub fn list_pending_attempts(db: tauri::State<'_, Db>) -> Result<Vec<PendingAttempt>, String> {
    with_conn(&db, repo_attempts::list_pending_attempts)
}
