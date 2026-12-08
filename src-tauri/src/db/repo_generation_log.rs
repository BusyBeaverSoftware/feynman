//! The `generation_log` table. It has no foreign keys, so a row outlives its course.

use rusqlite::{params, Connection, Row};
use serde_json::Value;

use super::{new_id, now_iso, parse_json, query_all, DbError};

#[derive(Debug, Clone, PartialEq)]
pub struct Log {
    pub id: String,
    pub course_id: Option<String>,
    pub lesson_id: Option<String>,
    pub at: String,
    pub level: String,
    pub message: String,
    pub detail_json: Option<Value>,
}

fn from_row(row: &Row<'_>) -> Result<Log, DbError> {
    Ok(Log {
        id: row.get("id")?,
        course_id: row.get("course_id")?,
        lesson_id: row.get("lesson_id")?,
        at: row.get("at")?,
        level: row.get("level")?,
        message: row.get("message")?,
        detail_json: row
            .get::<_, Option<String>>("detail_json")?
            .map(parse_json)
            .transpose()?,
    })
}

pub fn insert_log(
    conn: &Connection,
    course_id: Option<&str>,
    lesson_id: Option<&str>,
    level: &str,
    message: &str,
    detail_json: Option<Value>,
) -> Result<(), DbError> {
    let detail = detail_json.as_ref().map(serde_json::to_string).transpose()?;
    conn.execute(
        "INSERT INTO generation_log (id, course_id, lesson_id, at, level, message, detail_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![new_id(), course_id, lesson_id, now_iso(conn)?, level, message, detail],
    )?;
    Ok(())
}

/// A course's rows, oldest first.
pub fn list_logs(conn: &Connection, course_id: &str) -> Result<Vec<Log>, DbError> {
    // By rowid: ids made in the same millisecond do not sort in insertion order.
    query_all(
        conn,
        "SELECT * FROM generation_log WHERE course_id = ?1 ORDER BY rowid",
        [course_id],
        from_row,
    )
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::test_support::memory_db;

    #[test]
    fn a_courses_rows_are_listed_in_insertion_order() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let detail = json!({ "path": "/blocks" });

        insert_log(&conn, Some("c"), Some("l"), "warn", "first", Some(detail.clone())).expect("first");
        insert_log(&conn, Some("other"), None, "info", "elsewhere", None).expect("other");
        insert_log(&conn, None, None, "info", "no course", None).expect("none");
        insert_log(&conn, Some("c"), None, "error", "second", None).expect("second");

        let logs = list_logs(&conn, "c").expect("listed");

        let messages: Vec<&str> = logs.iter().map(|log| log.message.as_str()).collect();
        assert_eq!(messages, ["first", "second"]);
        assert_eq!(logs[0].lesson_id.as_deref(), Some("l"));
        assert_eq!(logs[0].level, "warn");
        assert_eq!(logs[0].detail_json, Some(detail));
        assert_eq!(logs[1].lesson_id, None);
        assert_eq!(logs[1].detail_json, None);
        assert!(!logs[0].at.is_empty());
    }
}
