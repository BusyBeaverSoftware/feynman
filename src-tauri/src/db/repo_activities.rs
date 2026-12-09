//! The `activities` table.

use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{new_id, parse_json, query_all, DbError};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub id: String,
    pub lesson_id: String,
    pub key: String,
    #[serde(rename = "type")]
    pub activity_type: String,
    pub schema_version: i64,
    pub content_json: Value,
    pub assessment_key: Option<String>,
    pub position: i64,
}

fn from_row(row: &Row<'_>) -> Result<Activity, DbError> {
    Ok(Activity {
        id: row.get("id")?,
        lesson_id: row.get("lesson_id")?,
        key: row.get("key")?,
        activity_type: row.get("type")?,
        schema_version: row.get("schema_version")?,
        content_json: parse_json(row.get("content_json")?)?,
        assessment_key: row.get("assessment_key")?,
        position: row.get("position")?,
    })
}

#[allow(clippy::too_many_arguments)] // one argument per column
pub fn insert_activity(
    conn: &Connection,
    lesson_id: &str,
    key: &str,
    activity_type: &str,
    schema_version: i64,
    content_json: &Value,
    assessment_key: Option<&str>,
    position: i64,
) -> Result<Activity, DbError> {
    let activity = Activity {
        id: new_id(),
        lesson_id: lesson_id.to_owned(),
        key: key.to_owned(),
        activity_type: activity_type.to_owned(),
        schema_version,
        content_json: content_json.clone(),
        assessment_key: assessment_key.map(str::to_owned),
        position,
    };
    conn.execute(
        "INSERT INTO activities (id, lesson_id, key, type, schema_version, content_json, assessment_key, position)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            activity.id,
            activity.lesson_id,
            activity.key,
            activity.activity_type,
            activity.schema_version,
            serde_json::to_string(&activity.content_json)?,
            activity.assessment_key,
            activity.position,
        ],
    )?;
    Ok(activity)
}

/// A lesson's activities in page order.
pub fn list_activities(conn: &Connection, lesson_id: &str) -> Result<Vec<Activity>, DbError> {
    query_all(
        conn,
        "SELECT * FROM activities WHERE lesson_id = ?1 ORDER BY position",
        [lesson_id],
        from_row,
    )
}

/// The id of the course an activity belongs to.
pub fn course_id_of(conn: &Connection, activity_id: &str) -> Result<String, DbError> {
    conn.query_row(
        "SELECT lessons.course_id FROM activities JOIN lessons ON lessons.id = activities.lesson_id
         WHERE activities.id = ?1",
        [activity_id],
        |row| row.get(0),
    )
    .map_err(|error| match error {
        rusqlite::Error::QueryReturnedNoRows => DbError::NotFound(activity_id.to_owned()),
        other => other.into(),
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::repo_courses::create_course;
    use crate::db::repo_lessons::insert_lesson;
    use crate::db::test_support::memory_db;

    #[test]
    fn activities_are_listed_by_position_as_inserted() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 2).expect("course").id;
        let lesson = insert_lesson(&conn, &course, 0, 0, "L", "planned").expect("lesson").id;
        let content = json!({ "prompt": "?", "options": ["a", "b"] });
        let second = insert_activity(&conn, &lesson, "b", "mcq", 1, &content, Some("final"), 1).expect("b");
        let first = insert_activity(&conn, &lesson, "a", "ordering", 2, &content, None, 0).expect("a");

        assert_eq!(list_activities(&conn, &lesson).expect("listed"), [first, second]);
    }

    #[test]
    fn an_activitys_course_is_found_through_its_lesson() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 2).expect("course").id;
        let lesson = insert_lesson(&conn, &course, 0, 0, "L", "planned").expect("lesson").id;
        let activity = insert_activity(&conn, &lesson, "a", "mcq", 1, &json!({}), None, 0).expect("a");

        assert_eq!(course_id_of(&conn, &activity.id).expect("course"), course);
        assert!(matches!(course_id_of(&conn, "gone"), Err(DbError::NotFound(_))));
    }

    #[test]
    fn the_type_column_serializes_as_type() {
        let activity = Activity {
            id: "i".to_owned(),
            lesson_id: "l".to_owned(),
            key: "k".to_owned(),
            activity_type: "mcq".to_owned(),
            schema_version: 1,
            content_json: json!({}),
            assessment_key: None,
            position: 0,
        };

        assert_eq!(
            serde_json::to_value(activity).expect("serialized"),
            json!({
                "id": "i", "lessonId": "l", "key": "k", "type": "mcq", "schemaVersion": 1,
                "contentJson": {}, "assessmentKey": null, "position": 0,
            })
        );
    }
}
