//! The `attempts` table.

use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{new_id, parse_json, query_all, DbError};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Attempt {
    pub id: String,
    pub activity_id: String,
    pub attempt_number: i64,
    pub response_json: Value,
    pub hints_used: i64,
    pub confidence: Option<i64>,
    pub started_at: String,
    pub submitted_at: String,
    pub result_json: Value,
    pub score: Option<f64>,
    pub outcome: String,
}

/// An attempt to save: everything but the id and number, which the store assigns.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewAttempt {
    pub activity_id: String,
    pub response_json: Value,
    pub hints_used: i64,
    pub confidence: Option<i64>,
    pub started_at: String,
    pub submitted_at: String,
    pub result_json: Value,
    pub score: Option<f64>,
    pub outcome: String,
}

/// The graded part of an attempt, written again when the learner overrides it or a pending grade completes.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AttemptResult {
    pub result_json: Value,
    pub score: Option<f64>,
    pub outcome: String,
}

/// An attempt still waiting for its grade, with the content of the activity it answers.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PendingAttempt {
    pub attempt: Attempt,
    pub content_json: Value,
}

fn from_row(row: &Row<'_>) -> Result<Attempt, DbError> {
    Ok(Attempt {
        id: row.get("id")?,
        activity_id: row.get("activity_id")?,
        attempt_number: row.get("attempt_number")?,
        response_json: parse_json(row.get("response_json")?)?,
        hints_used: row.get("hints_used")?,
        confidence: row.get("confidence")?,
        started_at: row.get("started_at")?,
        submitted_at: row.get("submitted_at")?,
        result_json: parse_json(row.get("result_json")?)?,
        score: row.get("score")?,
        outcome: row.get("outcome")?,
    })
}

/// Saves an attempt, numbering it after the activity's earlier ones (from 1).
pub fn save_attempt(conn: &Connection, new: NewAttempt) -> Result<Attempt, DbError> {
    let transaction = conn.unchecked_transaction()?;
    let attempt_number = transaction.query_row(
        "SELECT COUNT(*) + 1 FROM attempts WHERE activity_id = ?1",
        [&new.activity_id],
        |row| row.get(0),
    )?;
    let attempt = Attempt {
        id: new_id(),
        activity_id: new.activity_id,
        attempt_number,
        response_json: new.response_json,
        hints_used: new.hints_used,
        confidence: new.confidence,
        started_at: new.started_at,
        submitted_at: new.submitted_at,
        result_json: new.result_json,
        score: new.score,
        outcome: new.outcome,
    };
    transaction.execute(
        "INSERT INTO attempts (id, activity_id, attempt_number, response_json, hints_used, confidence,
                               started_at, submitted_at, result_json, score, outcome)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            attempt.id,
            attempt.activity_id,
            attempt.attempt_number,
            serde_json::to_string(&attempt.response_json)?,
            attempt.hints_used,
            attempt.confidence,
            attempt.started_at,
            attempt.submitted_at,
            serde_json::to_string(&attempt.result_json)?,
            attempt.score,
            attempt.outcome,
        ],
    )?;
    // A submitted draft is gone: the graded attempt replaces it.
    transaction.execute(
        "DELETE FROM activity_drafts WHERE activity_id = ?1",
        [&attempt.activity_id],
    )?;
    transaction.commit()?;
    Ok(attempt)
}

/// An activity's attempts, first to latest.
pub fn list_attempts(conn: &Connection, activity_id: &str) -> Result<Vec<Attempt>, DbError> {
    query_all(
        conn,
        "SELECT * FROM attempts WHERE activity_id = ?1 ORDER BY attempt_number",
        [activity_id],
        from_row,
    )
}

/// Replaces the result, score and outcome of one attempt and returns the updated row.
pub fn update_attempt_result(
    conn: &Connection,
    activity_id: &str,
    attempt_number: i64,
    result: AttemptResult,
) -> Result<Attempt, DbError> {
    let changed = conn.execute(
        "UPDATE attempts SET result_json = ?1, score = ?2, outcome = ?3
         WHERE activity_id = ?4 AND attempt_number = ?5",
        params![
            serde_json::to_string(&result.result_json)?,
            result.score,
            result.outcome,
            activity_id,
            attempt_number
        ],
    )?;
    if changed == 0 {
        return Err(DbError::NotFound(format!("{activity_id}#{attempt_number}")));
    }
    let mut rows = query_all(
        conn,
        "SELECT * FROM attempts WHERE activity_id = ?1 AND attempt_number = ?2",
        params![activity_id, attempt_number],
        from_row,
    )?;
    rows.pop()
        .ok_or_else(|| DbError::NotFound(format!("{activity_id}#{attempt_number}")))
}

/// Every attempt with outcome `pending`, earliest submitted first, with its activity's content.
pub fn list_pending_attempts(conn: &Connection) -> Result<Vec<PendingAttempt>, DbError> {
    query_all(
        conn,
        "SELECT attempts.*, activities.content_json AS activity_content
         FROM attempts JOIN activities ON activities.id = attempts.activity_id
         WHERE attempts.outcome = 'pending' ORDER BY attempts.submitted_at",
        [],
        |row| {
            Ok(PendingAttempt {
                attempt: from_row(row)?,
                content_json: parse_json(row.get("activity_content")?)?,
            })
        },
    )
}

#[cfg(test)]
pub(crate) mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::repo_activities::insert_activity;
    use crate::db::repo_courses::create_course;
    use crate::db::repo_lessons::insert_lesson;
    use crate::db::test_support::memory_db;

    pub fn new_attempt(activity_id: &str) -> NewAttempt {
        NewAttempt {
            activity_id: activity_id.to_owned(),
            response_json: json!({ "choice": "a" }),
            hints_used: 1,
            confidence: Some(3),
            started_at: "2026-01-01T00:00:00.000Z".to_owned(),
            submitted_at: "2026-01-01T00:00:05.000Z".to_owned(),
            result_json: json!({ "correct": true }),
            score: Some(0.5),
            outcome: "partial".to_owned(),
        }
    }

    #[test]
    fn attempts_are_numbered_per_activity_and_read_back_in_order() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 2).expect("course").id;
        let lesson = insert_lesson(&conn, &course, 0, 0, "L", "planned").expect("lesson").id;
        let activity = |key: &str| {
            insert_activity(&conn, &lesson, key, "mcq", 1, &json!({}), None, 0)
                .expect("activity")
                .id
        };
        let (one, other) = (activity("one"), activity("other"));

        let first = save_attempt(&conn, new_attempt(&one)).expect("first");
        let second = save_attempt(
            &conn,
            NewAttempt {
                confidence: None,
                score: None,
                ..new_attempt(&one)
            },
        )
        .expect("second");
        let elsewhere = save_attempt(&conn, new_attempt(&other)).expect("other");

        assert_eq!(first.attempt_number, 1);
        assert_eq!(second.attempt_number, 2);
        assert_eq!(elsewhere.attempt_number, 1);
        assert_eq!(list_attempts(&conn, &one).expect("listed"), [first, second]);
    }

    #[test]
    fn an_attempt_for_a_missing_activity_is_rejected() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        let result = save_attempt(&conn, new_attempt("nope"));

        assert!(matches!(result, Err(DbError::Sqlite(_))));
    }

    #[test]
    fn a_new_attempt_deserializes_from_camel_case() {
        let parsed: NewAttempt = serde_json::from_value(json!({
            "activityId": "a", "responseJson": { "choice": "a" }, "hintsUsed": 1, "confidence": 3,
            "startedAt": "2026-01-01T00:00:00.000Z", "submittedAt": "2026-01-01T00:00:05.000Z",
            "resultJson": { "correct": true }, "score": 0.5, "outcome": "partial",
        }))
        .expect("deserialized");

        assert_eq!(parsed, new_attempt("a"));
    }

    fn activity_with(conn: &Connection, content: &Value) -> String {
        let course = create_course(conn, "q", 2).expect("course").id;
        let lesson = insert_lesson(conn, &course, 0, 0, "L", "planned").expect("lesson").id;
        insert_activity(conn, &lesson, "one", "mcq", 1, content, None, 0)
            .expect("activity")
            .id
    }

    #[test]
    fn updating_a_result_changes_its_three_fields_and_returns_the_row() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = activity_with(&conn, &json!({}));
        save_attempt(&conn, new_attempt(&activity)).expect("first");
        let second = save_attempt(&conn, new_attempt(&activity)).expect("second");

        let updated = update_attempt_result(
            &conn,
            &activity,
            1,
            AttemptResult {
                result_json: json!({ "grader": "self" }),
                score: None,
                outcome: "correct".to_owned(),
            },
        )
        .expect("updated");

        assert_eq!(updated.attempt_number, 1);
        assert_eq!(updated.result_json, json!({ "grader": "self" }));
        assert_eq!(updated.score, None);
        assert_eq!(updated.outcome, "correct");
        assert_eq!(updated.response_json, json!({ "choice": "a" }));
        let listed = list_attempts(&conn, &activity).expect("listed");
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0], updated);
        assert_eq!(listed[1], second);
    }

    #[test]
    fn updating_a_missing_attempt_is_not_found() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = activity_with(&conn, &json!({}));

        let result = update_attempt_result(
            &conn,
            &activity,
            1,
            AttemptResult {
                result_json: json!({}),
                score: None,
                outcome: "correct".to_owned(),
            },
        );

        assert!(matches!(result, Err(DbError::NotFound(_))));
    }

    #[test]
    fn only_pending_attempts_are_listed_with_their_activity_content() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = activity_with(&conn, &json!({ "type": "teach_back" }));
        save_attempt(&conn, new_attempt(&activity)).expect("graded");
        let pending = save_attempt(
            &conn,
            NewAttempt {
                outcome: "pending".to_owned(),
                ..new_attempt(&activity)
            },
        )
        .expect("pending");

        let listed = list_pending_attempts(&conn).expect("listed");

        assert_eq!(
            listed,
            [PendingAttempt {
                attempt: pending,
                content_json: json!({ "type": "teach_back" })
            }]
        );
    }
}
