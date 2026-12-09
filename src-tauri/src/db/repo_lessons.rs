//! The `lessons` table.

use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{expect_row, new_id, now_iso, parse_json, query_all, query_by_id, DbError};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Lesson {
    pub id: String,
    pub course_id: String,
    pub module_index: i64,
    pub lesson_index: i64,
    pub title: String,
    pub status: String,
    pub kind: String,
    pub content_json: Option<Value>,
    pub summary: Option<String>,
    pub generated_at: Option<String>,
}

fn from_row(row: &Row<'_>) -> Result<Lesson, DbError> {
    Ok(Lesson {
        id: row.get("id")?,
        course_id: row.get("course_id")?,
        module_index: row.get("module_index")?,
        lesson_index: row.get("lesson_index")?,
        title: row.get("title")?,
        status: row.get("status")?,
        kind: row.get("kind")?,
        content_json: row
            .get::<_, Option<String>>("content_json")?
            .map(parse_json)
            .transpose()?,
        summary: row.get("summary")?,
        generated_at: row.get("generated_at")?,
    })
}

/// A new lesson in status `pending`.
pub fn insert_lesson(
    conn: &Connection,
    course_id: &str,
    module_index: i64,
    lesson_index: i64,
    title: &str,
    kind: &str,
) -> Result<Lesson, DbError> {
    let id = new_id();
    conn.execute(
        "INSERT INTO lessons (id, course_id, module_index, lesson_index, title, status, kind)
         VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6)",
        params![id, course_id, module_index, lesson_index, title, kind],
    )?;
    get_lesson(conn, &id)
}

pub fn get_lesson(conn: &Connection, id: &str) -> Result<Lesson, DbError> {
    query_by_id(conn, "SELECT * FROM lessons WHERE id = ?1", id, from_row)
}

/// A course's lessons in reading order.
pub fn list_lessons(conn: &Connection, course_id: &str) -> Result<Vec<Lesson>, DbError> {
    query_all(
        conn,
        "SELECT * FROM lessons WHERE course_id = ?1 ORDER BY module_index, lesson_index",
        [course_id],
        from_row,
    )
}

pub fn set_lesson_status(conn: &Connection, id: &str, status: &str) -> Result<(), DbError> {
    let changed = conn.execute("UPDATE lessons SET status = ?2 WHERE id = ?1", [id, status])?;
    expect_row(changed, id)
}

/// Adds `ms` of reading time to a lesson. A negative amount is rejected and changes nothing.
pub fn add_reading_time(conn: &Connection, id: &str, ms: i64) -> Result<(), DbError> {
    if ms < 0 {
        return Err(DbError::Invalid(format!("reading time cannot be negative: {ms}")));
    }
    let changed = conn.execute(
        "UPDATE lessons SET reading_ms = reading_ms + ?2 WHERE id = ?1",
        params![id, ms],
    )?;
    expect_row(changed, id)
}

/// Marks a lesson `generating`, unless it already has content: `false` for a `ready` or `completed`
/// one, and for an unknown id. A row left `generating` by an earlier run is claimed again, so call
/// this only when no task is working on the lesson.
pub fn claim_lesson(conn: &Connection, id: &str) -> Result<bool, DbError> {
    let changed = conn.execute(
        "UPDATE lessons SET status = 'generating' WHERE id = ?1 AND status IN ('pending', 'failed', 'generating')",
        [id],
    )?;
    Ok(changed == 1)
}

/// Moves a lesson that is still `generating` to `to`. Any other lesson is left as it is: `false`.
pub fn reset_if_generating(conn: &Connection, id: &str, to: &str) -> Result<bool, DbError> {
    let changed = conn.execute(
        "UPDATE lessons SET status = ?2 WHERE id = ?1 AND status = 'generating'",
        [id, to],
    )?;
    Ok(changed == 1)
}

/// The planned lesson that follows this one in reading order.
pub fn next_planned_lesson(conn: &Connection, lesson_id: &str) -> Result<Option<Lesson>, DbError> {
    let mut next = query_all(
        conn,
        "SELECT other.* FROM lessons AS this
         JOIN lessons AS other ON other.course_id = this.course_id
             AND (other.module_index, other.lesson_index) > (this.module_index, this.lesson_index)
         WHERE this.id = ?1 AND other.kind = 'planned'
         ORDER BY other.module_index, other.lesson_index LIMIT 1",
        [lesson_id],
        from_row,
    )?;
    Ok(next.pop())
}

/// The planned lessons before this one that have a stored summary, in reading order.
pub fn earlier_summaries(conn: &Connection, lesson_id: &str) -> Result<Vec<Lesson>, DbError> {
    query_all(
        conn,
        "SELECT other.* FROM lessons AS this
         JOIN lessons AS other ON other.course_id = this.course_id
             AND (other.module_index, other.lesson_index) < (this.module_index, this.lesson_index)
         WHERE this.id = ?1 AND other.kind = 'planned' AND other.summary IS NOT NULL
         ORDER BY other.module_index, other.lesson_index",
        [lesson_id],
        from_row,
    )
}

/// Saves generated content and stamps `generated_at`. The status is set separately.
pub fn set_lesson_content(conn: &Connection, id: &str, content_json: &Value, summary: &str) -> Result<(), DbError> {
    let changed = conn.execute(
        "UPDATE lessons SET content_json = ?2, summary = ?3, generated_at = ?4 WHERE id = ?1",
        params![id, serde_json::to_string(content_json)?, summary, now_iso(conn)?],
    )?;
    expect_row(changed, id)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::repo_courses::create_course;
    use crate::db::test_support::memory_db;

    fn reading_ms(conn: &Connection, id: &str) -> i64 {
        conn.query_row("SELECT reading_ms FROM lessons WHERE id = ?1", [id], |row| row.get(0))
            .expect("reading_ms")
    }

    #[test]
    fn reading_time_accumulates_and_rejects_negative_or_unknown() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 5).expect("course").id;
        let lesson = insert_lesson(&conn, &course, 0, 0, "a", "planned").expect("lesson").id;

        add_reading_time(&conn, &lesson, 1_500).expect("added");
        add_reading_time(&conn, &lesson, 500).expect("added");
        assert_eq!(reading_ms(&conn, &lesson), 2_000);

        assert!(matches!(add_reading_time(&conn, &lesson, -1), Err(DbError::Invalid(_))));
        assert_eq!(reading_ms(&conn, &lesson), 2_000);
        assert!(add_reading_time(&conn, "missing", 5).is_err());
    }

    #[test]
    fn lessons_are_listed_in_module_then_lesson_order() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 5).expect("course").id;
        for (module, lesson, title) in [(1, 0, "c"), (0, 1, "b"), (0, 0, "a")] {
            insert_lesson(&conn, &course, module, lesson, title, "planned").expect("inserted");
        }

        let lessons = list_lessons(&conn, &course).expect("listed");

        let titles: Vec<&str> = lessons.iter().map(|lesson| lesson.title.as_str()).collect();
        assert_eq!(titles, ["a", "b", "c"]);
        assert!(lessons.iter().all(|lesson| lesson.status == "pending"));
    }

    #[test]
    fn setting_content_stamps_generated_at() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 2).expect("course").id;
        let lesson = insert_lesson(&conn, &course, 0, 0, "L", "remedial").expect("inserted");
        assert_eq!(lesson.kind, "remedial");
        assert_eq!(lesson.generated_at, None);
        assert_eq!(lesson.content_json, None);
        let content = json!({ "blocks": [{ "kind": "text" }] });

        set_lesson_content(&conn, &lesson.id, &content, "A summary").expect("content");
        set_lesson_status(&conn, &lesson.id, "ready").expect("status");

        let saved = get_lesson(&conn, &lesson.id).expect("read");
        assert_eq!(saved.content_json, Some(content));
        assert_eq!(saved.summary.as_deref(), Some("A summary"));
        assert_eq!(saved.status, "ready");
        assert!(saved.generated_at.is_some());
    }

    /// A course with planned lessons "a" (0,0), "b" (0,1) and "c" (1,0), inserted out of order, a
    /// remedial lesson between "b" and "c" and a lesson of another course. Returns the planned ids.
    fn course_in_order(conn: &Connection) -> [String; 3] {
        let course = create_course(conn, "q", 5).expect("course").id;
        let insert = |course: &str, module, lesson, title: &str, kind: &str| {
            insert_lesson(conn, course, module, lesson, title, kind)
                .expect("inserted")
                .id
        };
        let c = insert(&course, 1, 0, "c", "planned");
        let a = insert(&course, 0, 0, "a", "planned");
        let b = insert(&course, 0, 1, "b", "planned");
        let remedial = insert(&course, 0, 2, "r", "remedial");
        set_lesson_content(conn, &remedial, &json!({}), "remedial").expect("content");
        let other = create_course(conn, "q", 5).expect("course").id;
        let elsewhere = insert(&other, 0, 0, "x", "planned");
        set_lesson_content(conn, &elsewhere, &json!({}), "elsewhere").expect("content");
        [a, b, c]
    }

    #[test]
    fn only_a_lesson_without_content_can_be_claimed() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let [id, ..] = course_in_order(&conn);

        for (status, claimed) in [
            ("pending", true),
            ("failed", true),
            ("generating", true),
            ("ready", false),
            ("completed", false),
        ] {
            set_lesson_status(&conn, &id, status).expect("status");

            assert_eq!(claim_lesson(&conn, &id).expect("claim"), claimed, "{status}");

            let after = get_lesson(&conn, &id).expect("read").status;
            assert_eq!(after, if claimed { "generating" } else { status });
        }
        assert!(!claim_lesson(&conn, "nope").expect("claim"));
    }

    #[test]
    fn only_a_generating_lesson_is_reset() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let [id, ..] = course_in_order(&conn);

        for (status, after) in [("generating", "failed"), ("ready", "ready"), ("pending", "pending")] {
            set_lesson_status(&conn, &id, status).expect("status");

            let reset = reset_if_generating(&conn, &id, "failed").expect("reset");

            assert_eq!(reset, status == "generating");
            assert_eq!(get_lesson(&conn, &id).expect("read").status, after);
        }
    }

    #[test]
    fn the_next_planned_lesson_follows_module_then_lesson_order() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let [a, b, c] = course_in_order(&conn);

        let next = |id: &str| next_planned_lesson(&conn, id).expect("read").map(|lesson| lesson.id);

        assert_eq!(next(&a), Some(b.clone()));
        assert_eq!(next(&b), Some(c.clone()));
        assert_eq!(next(&c), None);
        assert_eq!(next("nope"), None);
    }

    #[test]
    fn earlier_summaries_are_the_planned_ones_before_the_lesson_in_order() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let [a, b, c] = course_in_order(&conn);
        let summaries = |id: &str| -> Vec<String> {
            let lessons = earlier_summaries(&conn, id).expect("read");
            lessons.into_iter().filter_map(|lesson| lesson.summary).collect()
        };
        assert!(summaries(&c).is_empty());

        set_lesson_content(&conn, &c, &json!({}), "third").expect("content");
        set_lesson_content(&conn, &b, &json!({}), "second").expect("content");
        set_lesson_content(&conn, &a, &json!({}), "first").expect("content");

        assert_eq!(summaries(&c), ["first", "second"]);
        assert_eq!(summaries(&b), ["first"]);
        assert!(summaries(&a).is_empty());
    }

    #[test]
    fn a_missing_lesson_is_not_found() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        for result in [
            get_lesson(&conn, "nope").map(drop),
            set_lesson_status(&conn, "nope", "ready"),
            set_lesson_content(&conn, "nope", &json!({}), "s"),
        ] {
            assert!(matches!(result, Err(DbError::NotFound(_))));
        }
    }

    #[test]
    fn a_lesson_for_a_missing_course_is_rejected() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        let result = insert_lesson(&conn, &new_id(), 0, 0, "L", "planned");

        assert!(matches!(result, Err(DbError::Sqlite(_))));
    }
}
