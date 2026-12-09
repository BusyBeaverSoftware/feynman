//! The `objective_mastery` table. The values are computed by `src/progress/mastery.ts`; they are
//! only stored here.

use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};

use super::{now_iso, query_all, DbError};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveMastery {
    pub course_id: String,
    pub objective_key: String,
    pub mastery: f64,
    pub evidence_count: i64,
    pub updated_at: String,
}

fn from_row(row: &Row<'_>) -> Result<ObjectiveMastery, DbError> {
    Ok(ObjectiveMastery {
        course_id: row.get("course_id")?,
        objective_key: row.get("objective_key")?,
        mastery: row.get("mastery")?,
        evidence_count: row.get("evidence_count")?,
        updated_at: row.get("updated_at")?,
    })
}

/// The course's objectives that have any evidence, by key.
pub fn list_objective_mastery(conn: &Connection, course_id: &str) -> Result<Vec<ObjectiveMastery>, DbError> {
    query_all(
        conn,
        "SELECT * FROM objective_mastery WHERE course_id = ?1 ORDER BY objective_key",
        [course_id],
        from_row,
    )
}

pub fn set_objective_mastery(
    conn: &Connection,
    course_id: &str,
    objective_key: &str,
    mastery: f64,
    evidence_count: i64,
) -> Result<(), DbError> {
    conn.execute(
        "INSERT INTO objective_mastery (course_id, objective_key, mastery, evidence_count, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(course_id, objective_key) DO UPDATE SET
           mastery = excluded.mastery, evidence_count = excluded.evidence_count, updated_at = excluded.updated_at",
        params![course_id, objective_key, mastery, evidence_count, now_iso(conn)?],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo_courses::create_course;
    use crate::db::test_support::memory_db;

    /// Everything but the time of the update.
    fn values(conn: &Connection, course_id: &str) -> Vec<(String, f64, i64)> {
        list_objective_mastery(conn, course_id)
            .expect("list")
            .into_iter()
            .map(|row| (row.objective_key, row.mastery, row.evidence_count))
            .collect()
    }

    #[test]
    fn mastery_is_absent_until_set_and_can_be_overwritten() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 2).expect("course").id;
        assert_eq!(values(&conn, &course), []);

        set_objective_mastery(&conn, &course, "b", 0.4, 1).expect("set");
        set_objective_mastery(&conn, &course, "a", 0.2, 1).expect("set");
        set_objective_mastery(&conn, &course, "b", 0.44, 2).expect("overwrite");

        assert_eq!(
            values(&conn, &course),
            [("a".to_owned(), 0.2, 1), ("b".to_owned(), 0.44, 2)]
        );
        let row = list_objective_mastery(&conn, &course).expect("list").remove(0);
        assert_eq!(row.course_id, course);
        assert!(!row.updated_at.is_empty());
    }

    #[test]
    fn mastery_is_kept_per_course_and_deleted_with_it() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let first = create_course(&conn, "q", 2).expect("course").id;
        let second = create_course(&conn, "q", 2).expect("course").id;
        set_objective_mastery(&conn, &first, "a", 0.4, 1).expect("set");
        set_objective_mastery(&conn, &second, "a", 0.2, 1).expect("set");

        conn.execute("DELETE FROM courses WHERE id = ?1", [&first])
            .expect("delete");

        assert_eq!(values(&conn, &first), []);
        assert_eq!(values(&conn, &second), [("a".to_owned(), 0.2, 1)]);
    }

    #[test]
    fn a_row_is_serialized_in_camel_case() {
        let row = ObjectiveMastery {
            course_id: "c".to_owned(),
            objective_key: "o".to_owned(),
            mastery: 0.4,
            evidence_count: 1,
            updated_at: "t".to_owned(),
        };

        assert_eq!(
            serde_json::to_value(row).expect("json"),
            serde_json::json!({
                "courseId": "c", "objectiveKey": "o", "mastery": 0.4, "evidenceCount": 1, "updatedAt": "t",
            }),
        );
    }
}
