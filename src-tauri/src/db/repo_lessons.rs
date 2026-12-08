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
