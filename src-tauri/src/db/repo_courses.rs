//! The `courses` table.

use std::io::ErrorKind;
use std::path::Path;

use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ulid::Ulid;

use super::repo_lessons::insert_lesson;
use super::{expect_row, new_id, now_iso, parse_json, query_all, query_by_id, DbError};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Course {
    pub id: String,
    pub query: String,
    pub depth: i64,
    pub title: Option<String>,
    pub status: String,
    pub plan_json: Option<Value>,
    pub review_enabled: bool,
    pub created_at: String,
    pub last_opened_at: Option<String>,
}

fn from_row(row: &Row<'_>) -> Result<Course, DbError> {
    Ok(Course {
        id: row.get("id")?,
        query: row.get("query")?,
        depth: row.get("depth")?,
        title: row.get("title")?,
        status: row.get("status")?,
        plan_json: row.get::<_, Option<String>>("plan_json")?.map(parse_json).transpose()?,
        review_enabled: row.get("review_enabled")?,
        created_at: row.get("created_at")?,
        last_opened_at: row.get("last_opened_at")?,
    })
}

/// A new course in status `planning`. Depths 4 and 5 start with spaced review on.
pub fn create_course(conn: &Connection, query: &str, depth: i64) -> Result<Course, DbError> {
    let id = new_id();
    conn.execute(
        "INSERT INTO courses (id, query, depth, status, created_at, review_enabled)
         VALUES (?1, ?2, ?3, 'planning', ?4, ?5)",
        params![id, query, depth, now_iso(conn)?, depth >= 4],
    )?;
    get_course(conn, &id)
}

pub fn get_course(conn: &Connection, id: &str) -> Result<Course, DbError> {
    query_by_id(conn, "SELECT * FROM courses WHERE id = ?1", id, from_row)
}

/// Most recently used first: last opened, or created if never opened. Archived courses are left out.
pub fn list_recent_courses(conn: &Connection, limit: u32) -> Result<Vec<Course>, DbError> {
    query_all(
        conn,
        "SELECT * FROM courses WHERE status != 'archived'
         ORDER BY COALESCE(last_opened_at, created_at) DESC LIMIT ?1",
        [limit],
        from_row,
    )
}

/// Every course, archived ones included, in the same order as `list_recent_courses`.
pub fn list_courses(conn: &Connection) -> Result<Vec<Course>, DbError> {
    query_all(
        conn,
        "SELECT * FROM courses ORDER BY COALESCE(last_opened_at, created_at) DESC",
        [],
        from_row,
    )
}

/// Archives a `ready` course, or makes an archived one `ready` again. Only `ready` courses can be
/// archived, so restoring never has to guess the earlier status.
pub fn set_course_archived(conn: &Connection, id: &str, archived: bool) -> Result<(), DbError> {
    let (from, to, refusal) = if archived {
        ("ready", "archived", "only a ready course can be archived")
    } else {
        ("archived", "ready", "only an archived course can be restored")
    };
    let changed = conn.execute(
        "UPDATE courses SET status = ?3 WHERE id = ?1 AND status = ?2",
        [id, from, to],
    )?;
    if changed == 0 {
        get_course(conn, id)?; // `NotFound` for an unknown id
        return Err(DbError::Invalid(refusal.to_owned()));
    }
    Ok(())
}

pub fn set_course_status(conn: &Connection, id: &str, status: &str) -> Result<(), DbError> {
    let changed = conn.execute("UPDATE courses SET status = ?2 WHERE id = ?1", [id, status])?;
    expect_row(changed, id)
}

pub fn set_course_title_and_plan(
    conn: &Connection,
    id: &str,
    title: &str,
    plan_json: Option<Value>,
) -> Result<(), DbError> {
    let plan = plan_json.as_ref().map(serde_json::to_string).transpose()?;
    let changed = conn.execute(
        "UPDATE courses SET title = ?2, plan_json = ?3 WHERE id = ?1",
        params![id, title, plan],
    )?;
    expect_row(changed, id)
}

/// Saves the plan of a course that is still `planning`, all of it or nothing: its title and
/// `plan_json`, status `ready` and one `pending` row per planned lesson. Returns their ids in
/// reading order.
pub fn save_plan(conn: &Connection, course_id: &str, plan: &Value) -> Result<Vec<String>, DbError> {
    let text = |value: &Value| {
        value["title"]
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| DbError::Invalid("the course plan has a part without a title".to_owned()))
    };
    let items = |value: &Value| value.as_array().cloned().unwrap_or_default();

    let transaction = conn.unchecked_transaction()?;
    // A plan that was cancelled must not come back.
    if get_course(&transaction, course_id)?.status != "planning" {
        return Err(DbError::Invalid("the course is not being planned".to_owned()));
    }
    set_course_title_and_plan(&transaction, course_id, &text(plan)?, Some(plan.clone()))?;
    set_course_status(&transaction, course_id, "ready")?;
    let mut ids = Vec::new();
    for (module_index, module) in (0..).zip(items(&plan["modules"])) {
        for (lesson_index, lesson) in (0..).zip(items(&module["lessons"])) {
            let title = text(&lesson)?;
            let row = insert_lesson(&transaction, course_id, module_index, lesson_index, &title, "planned")?;
            ids.push(row.id);
        }
    }
    transaction.commit()?;
    Ok(ids)
}

pub fn touch_course_opened(conn: &Connection, id: &str) -> Result<(), DbError> {
    let changed = conn.execute(
        "UPDATE courses SET last_opened_at = ?2 WHERE id = ?1",
        params![id, now_iso(conn)?],
    )?;
    expect_row(changed, id)
}

pub fn set_course_review_enabled(conn: &Connection, id: &str, enabled: bool) -> Result<(), DbError> {
    let changed = conn.execute(
        "UPDATE courses SET review_enabled = ?2 WHERE id = ?1",
        params![id, enabled],
    )?;
    expect_row(changed, id)
}

/// The canonical form of a course id, for use as a directory name. Anything but a ULID is
/// `Invalid`, so the result never leads out of the directory it is joined to.
pub(crate) fn canonical_course_id(id: &str) -> Result<String, DbError> {
    // The comparison matters: the decoder drops overflow bits, so an out-of-range id would
    // otherwise turn into a different, valid one.
    Ulid::from_string(id)
        .ok()
        .map(|ulid| ulid.to_string())
        .filter(|canonical| canonical.eq_ignore_ascii_case(id))
        .ok_or_else(|| DbError::Invalid("the course id is not a ULID".to_owned()))
}

/// Deletes a course's rows (by cascade) and its `media/<id>/` directory. Deleting a course
/// that is already gone succeeds, so a failed directory removal can be retried.
pub fn delete_course(conn: &Connection, data_dir: &Path, id: &str) -> Result<(), DbError> {
    // The id becomes part of a path that is removed recursively, so check it before anything.
    let id = canonical_course_id(id)?;

    let transaction = conn.unchecked_transaction()?;
    transaction.execute("DELETE FROM courses WHERE id = ?1", [&id])?;
    transaction.commit()?;

    match std::fs::remove_dir_all(data_dir.join("media").join(&id)) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::repo_activities::insert_activity;
    use crate::db::repo_attempts::{save_attempt, tests::new_attempt};
    use crate::db::repo_lessons::list_lessons;
    use crate::db::test_support::{memory_db, TempDir};

    #[test]
    fn a_created_course_is_planning_and_can_be_read_back() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        let course = create_course(&conn, "Why is the sky blue?", 3).expect("created");

        assert!(Ulid::from_string(&course.id).is_ok());
        assert_eq!(course.query, "Why is the sky blue?");
        assert_eq!(course.depth, 3);
        assert_eq!(course.status, "planning");
        assert_eq!(course.title, None);
        assert_eq!(course.plan_json, None);
        assert!(!course.review_enabled);
        assert_eq!(course.last_opened_at, None);
        assert_eq!(get_course(&conn, &course.id).expect("read"), course);
    }

    #[test]
    fn setters_update_the_course() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let id = create_course(&conn, "q", 4).expect("created").id;
        let plan = json!({ "modules": [{ "lessons": [] }] });

        set_course_status(&conn, &id, "ready").expect("status");
        set_course_title_and_plan(&conn, &id, "Optics", Some(plan.clone())).expect("title");
        touch_course_opened(&conn, &id).expect("touched");

        let course = get_course(&conn, &id).expect("read");
        assert_eq!(course.status, "ready");
        assert_eq!(course.title.as_deref(), Some("Optics"));
        assert_eq!(course.plan_json, Some(plan));
        assert!(course.last_opened_at.is_some());
    }

    #[test]
    fn a_saved_plan_has_one_pending_planned_lesson_per_entry_in_order() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let id = create_course(&conn, "q", 5).expect("created").id;
        let plan: Value =
            serde_json::from_str(include_str!("../../../src/lesson/fixtures/course-plan.d5.json")).expect("fixture");

        let ids = save_plan(&conn, &id, &plan).expect("saved");

        let course = get_course(&conn, &id).expect("read");
        assert_eq!(course.status, "ready");
        assert_eq!(course.title.as_deref(), plan["title"].as_str());
        assert_eq!(course.plan_json, Some(plan.clone()));
        let lessons = list_lessons(&conn, &id).expect("listed");
        assert_eq!(lessons.iter().map(|lesson| lesson.id.clone()).collect::<Vec<_>>(), ids);
        let places: Vec<(i64, i64)> = lessons.iter().map(|l| (l.module_index, l.lesson_index)).collect();
        let expected: Vec<(i64, i64)> = (0..3).flat_map(|m| (0..3).map(move |l| (m, l))).collect();
        assert_eq!(places, expected);
        for lesson in &lessons {
            let module = usize::try_from(lesson.module_index).expect("index");
            let index = usize::try_from(lesson.lesson_index).expect("index");
            let planned = &plan["modules"][module]["lessons"][index];
            assert_eq!(Some(lesson.title.as_str()), planned["title"].as_str());
            assert_eq!((lesson.status.as_str(), lesson.kind.as_str()), ("pending", "planned"));
        }
    }

    #[test]
    fn only_courses_at_depth_four_or_five_start_with_review_on() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        let enabled: Vec<bool> = (1..=5)
            .map(|depth| create_course(&conn, "q", depth).expect("created").review_enabled)
            .collect();

        assert_eq!(enabled, [false, false, false, true, true]);
    }

    #[test]
    fn review_can_be_turned_on_and_off() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let id = create_course(&conn, "q", 2).expect("created").id;

        for enabled in [true, false] {
            set_course_review_enabled(&conn, &id, enabled).expect("set");

            assert_eq!(get_course(&conn, &id).expect("read").review_enabled, enabled);
        }
    }

    #[test]
    fn a_plan_that_cannot_be_saved_leaves_nothing_behind() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let untitled_lesson = json!({ "title": "t", "modules": [{ "lessons": [{ "title": "a" }, {}] }] });
        let id = create_course(&conn, "q", 4).expect("created").id;

        let result = save_plan(&conn, &id, &untitled_lesson);

        assert!(matches!(result, Err(DbError::Invalid(_))));
        let course = get_course(&conn, &id).expect("read");
        assert_eq!((course.status.as_str(), course.title), ("planning", None));
        assert!(list_lessons(&conn, &id).expect("listed").is_empty());

        set_course_status(&conn, &id, "failed").expect("status");
        let result = save_plan(&conn, &id, &json!({ "title": "t", "modules": [] }));
        assert!(matches!(result, Err(DbError::Invalid(_))));
    }

    #[test]
    fn a_missing_course_is_not_found() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let id = new_id();

        for result in [
            get_course(&conn, &id).map(drop),
            set_course_status(&conn, &id, "ready"),
            set_course_title_and_plan(&conn, &id, "t", None),
            touch_course_opened(&conn, &id),
            set_course_archived(&conn, &id, true),
            set_course_archived(&conn, &id, false),
            set_course_review_enabled(&conn, &id, true),
        ] {
            assert!(matches!(result, Err(DbError::NotFound(missing)) if missing == id));
        }
    }

    #[test]
    fn the_schema_rejects_a_depth_outside_one_to_five() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        assert!(matches!(create_course(&conn, "q", 6), Err(DbError::Sqlite(_))));
    }

    /// Three `ready` courses whose recency order is `reopened`, `new`, `old`.
    fn seed_dated(conn: &Connection) {
        for (id, created, opened) in [
            ("old", "2026-01-01T00:00:00.000Z", None),
            ("reopened", "2025-01-01T00:00:00.000Z", Some("2026-03-01T00:00:00.000Z")),
            ("new", "2026-02-01T00:00:00.000Z", None),
        ] {
            conn.execute(
                "INSERT INTO courses (id, query, depth, status, created_at, last_opened_at)
                 VALUES (?1, 'q', 1, 'ready', ?2, ?3)",
                params![id, created, opened],
            )
            .expect("inserted");
        }
    }

    fn ids(courses: Result<Vec<Course>, DbError>) -> Vec<String> {
        courses.expect("listed").into_iter().map(|course| course.id).collect()
    }

    #[test]
    fn recent_courses_are_ordered_by_last_opened_or_created() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        seed_dated(&conn);

        assert_eq!(ids(list_recent_courses(&conn, 10)), ["reopened", "new", "old"]);
        assert_eq!(ids(list_recent_courses(&conn, 2)), ["reopened", "new"]);
    }

    #[test]
    fn an_archived_course_is_left_out_of_the_recent_list_but_not_the_full_one() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        seed_dated(&conn);

        set_course_archived(&conn, "reopened", true).expect("archived");

        // The limit counts only the courses that are shown.
        assert_eq!(ids(list_recent_courses(&conn, 2)), ["new", "old"]);
        assert_eq!(ids(list_courses(&conn)), ["reopened", "new", "old"]);
        assert_eq!(get_course(&conn, "reopened").expect("read").status, "archived");
    }

    #[test]
    fn restoring_an_archived_course_makes_it_ready_again() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        seed_dated(&conn);
        set_course_archived(&conn, "new", true).expect("archived");

        set_course_archived(&conn, "new", false).expect("restored");

        assert_eq!(get_course(&conn, "new").expect("read").status, "ready");
        assert_eq!(ids(list_recent_courses(&conn, 10)), ["reopened", "new", "old"]);
    }

    #[test]
    fn only_a_ready_course_is_archived_and_only_an_archived_one_restored() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let id = create_course(&conn, "q", 2).expect("created").id;

        for (status, archived) in [
            ("planning", true),
            ("failed", true),
            ("planning", false),
            ("failed", false),
        ] {
            set_course_status(&conn, &id, status).expect("status");

            let result = set_course_archived(&conn, &id, archived);

            assert!(matches!(result, Err(DbError::Invalid(_))), "{status} {archived}");
            assert_eq!(get_course(&conn, &id).expect("read").status, status);
        }
    }

    /// A course with a lesson, activity, attempt, media row and media file.
    fn seed(conn: &Connection, data_dir: &Path) -> String {
        let course = create_course(conn, "q", 2).expect("course").id;
        let lesson = insert_lesson(conn, &course, 0, 0, "Lesson", "planned").expect("lesson");
        let activity = insert_activity(conn, &lesson.id, "a1", "mcq", 1, &json!({}), None, 0).expect("activity");
        save_attempt(conn, new_attempt(&activity.id)).expect("attempt");
        conn.execute(
            "INSERT INTO media (id, course_id, kind, status, request_json) VALUES (?1, ?2, 'image', 'ready', '{}')",
            [&new_id(), &course],
        )
        .expect("media row");
        let media = data_dir.join("media").join(&course);
        std::fs::create_dir_all(&media).expect("media dir");
        std::fs::write(media.join("x.png"), b"png").expect("media file");
        course
    }

    /// Row counts of every table `seed` writes to.
    fn counts(conn: &Connection) -> [i64; 5] {
        ["courses", "lessons", "activities", "attempts", "media"].map(|table| {
            conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row.get(0))
                .expect("count")
        })
    }

    #[test]
    fn deleting_a_course_removes_its_rows_and_media_directory_only() {
        let dir = TempDir::new();
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let doomed = seed(&conn, &dir.0);
        let kept = seed(&conn, &dir.0);

        delete_course(&conn, &dir.0, &doomed).expect("deleted");

        assert_eq!(counts(&conn), [1; 5]);
        assert!(get_course(&conn, &kept).is_ok());
        assert!(!dir.0.join("media").join(&doomed).exists());
        assert!(dir.0.join("media").join(&kept).join("x.png").is_file());
    }

    #[test]
    fn deleting_with_an_id_that_is_not_a_ulid_changes_nothing() {
        let dir = TempDir::new();
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = seed(&conn, &dir.0);
        // Same low 128 bits as `course`, so a lenient decoder would read it as `course`.
        let first = course.as_bytes()[0] - b'0';
        let overflowing = format!("{}{}", first + 8, &course[1..]);
        assert_eq!(
            Ulid::from_string(&overflowing).map(|ulid| ulid.to_string()),
            Ok(course.clone())
        );

        for id in ["../etc", "", "not-a-ulid", "..", &overflowing] {
            let result = delete_course(&conn, &dir.0, id);

            assert!(matches!(result, Err(DbError::Invalid(_))), "{id:?}");
        }
        assert_eq!(counts(&conn), [1; 5]);
        assert!(dir.0.join("media").join(&course).join("x.png").is_file());
    }

    #[test]
    fn deleting_an_unknown_course_succeeds() {
        let dir = TempDir::new();
        let db = memory_db();
        let conn = db.conn().expect("lock");

        delete_course(&conn, &dir.0, &new_id()).expect("nothing to delete");
    }
}
