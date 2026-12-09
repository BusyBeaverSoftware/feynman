//! The `activity_drafts` table: one ungraded draft per activity. A draft is never an attempt.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{now_iso, parse_json, query_all, DbError};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub activity_id: String,
    pub response_json: Value,
    pub saved_at: String,
}

/// Saves the activity's draft, replacing an earlier one.
pub fn save_draft(conn: &Connection, activity_id: &str, response: &Value) -> Result<Draft, DbError> {
    let draft = Draft {
        activity_id: activity_id.to_owned(),
        response_json: response.clone(),
        saved_at: now_iso(conn)?,
    };
    conn.execute(
        "INSERT INTO activity_drafts (activity_id, response_json, saved_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(activity_id) DO UPDATE SET response_json = excluded.response_json, saved_at = excluded.saved_at",
        params![draft.activity_id, serde_json::to_string(response)?, draft.saved_at],
    )?;
    Ok(draft)
}

/// The activity's draft, if it has one.
pub fn get_draft(conn: &Connection, activity_id: &str) -> Result<Option<Draft>, DbError> {
    let mut rows = query_all(
        conn,
        "SELECT * FROM activity_drafts WHERE activity_id = ?1",
        [activity_id],
        |row| {
            Ok(Draft {
                activity_id: row.get("activity_id")?,
                response_json: parse_json(row.get("response_json")?)?,
                saved_at: row.get("saved_at")?,
            })
        },
    )?;
    Ok(rows.pop())
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use serde_json::json;

    use super::*;
    use crate::db::repo_activities::insert_activity;
    use crate::db::repo_attempts::{list_attempts, save_attempt, tests::new_attempt};
    use crate::db::repo_courses::{create_course, delete_course};
    use crate::db::repo_lessons::insert_lesson;
    use crate::db::test_support::memory_db;

    fn activity(conn: &Connection) -> (String, String) {
        let course = create_course(conn, "q", 2).expect("course").id;
        let lesson = insert_lesson(conn, &course, 0, 0, "L", "planned").expect("lesson").id;
        let id = insert_activity(conn, &lesson, "one", "project", 1, &json!({}), None, 0)
            .expect("activity")
            .id;
        (course, id)
    }

    #[test]
    fn saving_twice_keeps_one_row_with_the_second_response() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (_, id) = activity(&conn);

        save_draft(&conn, &id, &json!({ "v": 1 })).expect("first");
        let second = save_draft(&conn, &id, &json!({ "v": 2 })).expect("second");

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM activity_drafts", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 1);
        assert_eq!(get_draft(&conn, &id).expect("read"), Some(second));
    }

    #[test]
    fn an_activity_without_a_draft_has_none() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (_, id) = activity(&conn);

        assert_eq!(get_draft(&conn, &id).expect("read"), None);
    }

    #[test]
    fn a_draft_for_a_missing_activity_is_rejected() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        assert!(matches!(save_draft(&conn, "nope", &json!({})), Err(DbError::Sqlite(_))));
    }

    #[test]
    fn a_draft_is_not_an_attempt_and_saving_an_attempt_deletes_it() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (_, id) = activity(&conn);

        save_draft(&conn, &id, &json!({ "v": 1 })).expect("draft");
        assert!(list_attempts(&conn, &id).expect("attempts").is_empty());

        save_attempt(&conn, new_attempt(&id)).expect("attempt");
        assert_eq!(get_draft(&conn, &id).expect("read"), None);
        assert_eq!(list_attempts(&conn, &id).expect("attempts").len(), 1);
    }

    #[test]
    fn deleting_the_course_removes_its_drafts() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, id) = activity(&conn);
        save_draft(&conn, &id, &json!({})).expect("draft");

        delete_course(&conn, Path::new("/nonexistent"), &course).expect("deleted");

        assert_eq!(get_draft(&conn, &id).expect("read"), None);
    }

    #[test]
    fn a_draft_serializes_to_camel_case() {
        let draft = Draft {
            activity_id: "a".to_owned(),
            response_json: json!({}),
            saved_at: "t".to_owned(),
        };

        assert_eq!(
            serde_json::to_value(draft).expect("json"),
            json!({ "activityId": "a", "responseJson": {}, "savedAt": "t" })
        );
    }
}
