//! The `suggestion_dismissals` and `remedial_requests` tables (ISSUE-031): which suggestions of a
//! remedial lesson the learner answered "Not now", and what each remedial lesson was asked to repair.

use std::collections::BTreeSet;

use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::repo_lessons::Lesson;
use super::{parse_json, query_all, DbError};

/// The most misconceptions a remedial lesson is told about.
pub const MAX_MISCONCEPTIONS: usize = 6;

/// A dismissed suggestion: the objective, and its mastery when the learner said "Not now". The
/// suggestion returns once the mastery differs.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Dismissal {
    pub objective_key: String,
    pub mastery: f64,
}

/// What a remedial lesson was asked to repair.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemedialRequest {
    pub objective_keys: Vec<String>,
    pub misconceptions: Vec<String>,
}

/// Remembers that the suggestion for an objective was dismissed at this mastery, replacing an
/// earlier dismissal.
pub fn dismiss(conn: &Connection, course_id: &str, objective_key: &str, mastery: f64) -> Result<(), DbError> {
    conn.execute(
        "INSERT INTO suggestion_dismissals (course_id, objective_key, mastery) VALUES (?1, ?2, ?3)
         ON CONFLICT(course_id, objective_key) DO UPDATE SET mastery = excluded.mastery",
        params![course_id, objective_key, mastery],
    )?;
    Ok(())
}

/// The course's dismissed suggestions, by objective key.
pub fn dismissed(conn: &Connection, course_id: &str) -> Result<Vec<Dismissal>, DbError> {
    query_all(
        conn,
        "SELECT objective_key, mastery FROM suggestion_dismissals WHERE course_id = ?1 ORDER BY objective_key",
        [course_id],
        |row: &Row<'_>| {
            Ok(Dismissal {
                objective_key: row.get("objective_key")?,
                mastery: row.get("mastery")?,
            })
        },
    )
}

/// Keys without repeats, in a fixed order, so that the same set always compares equal.
pub fn normalized_keys(keys: &[String]) -> Vec<String> {
    keys.iter().cloned().collect::<BTreeSet<_>>().into_iter().collect()
}

/// Stores what a remedial lesson was asked to repair.
pub fn save_request(conn: &Connection, lesson_id: &str, request: &RemedialRequest) -> Result<(), DbError> {
    conn.execute(
        "INSERT INTO remedial_requests (lesson_id, objective_keys_json, misconceptions_json) VALUES (?1, ?2, ?3)",
        params![
            lesson_id,
            serde_json::to_string(&request.objective_keys)?,
            serde_json::to_string(&request.misconceptions)?
        ],
    )?;
    Ok(())
}

fn strings(text: String) -> Result<Vec<String>, DbError> {
    Ok(serde_json::from_value(parse_json(text)?)?)
}

/// What a remedial lesson was asked to repair; `None` for any other lesson.
pub fn get_request(conn: &Connection, lesson_id: &str) -> Result<Option<RemedialRequest>, DbError> {
    let mut found = query_all(
        conn,
        "SELECT objective_keys_json, misconceptions_json FROM remedial_requests WHERE lesson_id = ?1",
        [lesson_id],
        |row| {
            Ok(RemedialRequest {
                objective_keys: strings(row.get("objective_keys_json")?)?,
                misconceptions: strings(row.get("misconceptions_json")?)?,
            })
        },
    )?;
    Ok(found.pop())
}

/// The remedial lesson for exactly these objectives that sits directly after `after` (in the
/// unbroken run of remedial rows that follows it in its module) and is `pending`, `generating` or
/// `ready`: a second request for the same keys after the same lesson leads to it instead of adding
/// another.
pub fn find_open_remedial(conn: &Connection, after: &Lesson, keys: &[String]) -> Result<Option<Lesson>, DbError> {
    let wanted = normalized_keys(keys);
    let following = query_all(
        conn,
        "SELECT lessons.id, lessons.kind, lessons.status,
                (SELECT objective_keys_json FROM remedial_requests WHERE lesson_id = lessons.id) AS keys_json
         FROM lessons
         WHERE lessons.course_id = ?1 AND lessons.module_index = ?2 AND lessons.lesson_index > ?3
         ORDER BY lessons.lesson_index",
        rusqlite::params![after.course_id, after.module_index, after.lesson_index],
        |row| {
            let stored: Option<String> = row.get("keys_json")?;
            Ok((
                row.get::<_, String>("id")?,
                row.get::<_, String>("kind")?,
                row.get::<_, String>("status")?,
                stored.map(strings).transpose()?,
            ))
        },
    )?;
    let found = following
        .into_iter()
        .take_while(|(_, kind, _, _)| kind == "remedial")
        .find(|(_, _, status, stored)| {
            matches!(status.as_str(), "pending" | "generating" | "ready")
                && stored.as_ref().is_some_and(|stored| normalized_keys(stored) == wanted)
        });
    found
        .map(|(id, ..)| super::repo_lessons::get_lesson(conn, &id))
        .transpose()
}

/// What the learner got wrong, in the course's latest attempt at each activity that tests any of
/// these objectives: the misconceptions the grader named, without repeats, in reading order, at
/// most [`MAX_MISCONCEPTIONS`].
pub fn misconceptions_for(conn: &Connection, course_id: &str, keys: &[String]) -> Result<Vec<String>, DbError> {
    let rows = query_all(
        conn,
        "SELECT activities.content_json AS content, attempts.result_json AS result FROM attempts
         JOIN activities ON activities.id = attempts.activity_id
         JOIN lessons ON lessons.id = activities.lesson_id
         WHERE lessons.course_id = ?1
           AND attempts.attempt_number = (SELECT MAX(attempt_number) FROM attempts AS later
                                          WHERE later.activity_id = attempts.activity_id)
         ORDER BY lessons.module_index, lessons.lesson_index, activities.position",
        [course_id],
        |row| Ok((parse_json(row.get("content")?)?, parse_json(row.get("result")?)?)),
    )?;
    let mut found: Vec<String> = Vec::new();
    for (content, result) in rows {
        let tests_one = content["objectiveKeys"].as_array().is_some_and(|tested| {
            tested
                .iter()
                .any(|key| key.as_str().is_some_and(|key| keys.iter().any(|k| k == key)))
        });
        if !tests_one {
            continue;
        }
        let named = result["misconceptions"].as_array().into_iter().flatten();
        for text in named
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
        {
            if !found.iter().any(|seen| seen == text) {
                found.push(text.to_owned());
            }
        }
    }
    found.truncate(MAX_MISCONCEPTIONS);
    Ok(found)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::repo_activities::insert_activity;
    use crate::db::repo_attempts::save_attempt;
    use crate::db::repo_attempts::tests::new_attempt;
    use crate::db::repo_courses::create_course;
    use crate::db::repo_lessons::{insert_lesson, insert_remedial_after, set_lesson_status};
    use crate::db::test_support::memory_db;

    fn keys(keys: &[&str]) -> Vec<String> {
        keys.iter().map(|key| (*key).to_owned()).collect()
    }

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row.get(0))
            .expect("count")
    }

    #[test]
    fn a_dismissal_round_trips_and_is_replaced_by_a_later_one() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 5).expect("course").id;
        let other = create_course(&conn, "q", 5).expect("course").id;
        assert_eq!(dismissed(&conn, &course).expect("read"), []);

        dismiss(&conn, &course, "b", 0.4).expect("dismissed");
        dismiss(&conn, &course, "a", 0.2).expect("dismissed");
        dismiss(&conn, &course, "b", 0.5).expect("again");
        dismiss(&conn, &other, "a", 0.9).expect("dismissed");

        let expected = [("a", 0.2), ("b", 0.5)].map(|(key, mastery)| Dismissal {
            objective_key: key.to_owned(),
            mastery,
        });
        assert_eq!(dismissed(&conn, &course).expect("read"), expected);
        assert_eq!(dismissed(&conn, &other).expect("read").len(), 1);
        assert!(dismiss(&conn, "missing", "a", 0.1).is_err());
        assert_eq!(
            serde_json::to_value(&expected[0]).expect("json"),
            json!({ "objectiveKey": "a", "mastery": 0.2 })
        );
    }

    #[test]
    fn deleting_a_course_deletes_its_dismissals_and_remedial_requests() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 5).expect("course").id;
        let first = insert_lesson(&conn, &course, 0, 0, "a", "planned").expect("lesson").id;
        let remedial = insert_remedial_after(&conn, &first, "r").expect("remedial").id;
        dismiss(&conn, &course, "a", 0.2).expect("dismissed");
        let request = RemedialRequest {
            objective_keys: keys(&["a"]),
            misconceptions: keys(&["m"]),
        };
        save_request(&conn, &remedial, &request).expect("saved");
        assert_eq!(get_request(&conn, &remedial).expect("read"), Some(request));
        assert_eq!(get_request(&conn, &first).expect("read"), None);

        conn.execute("DELETE FROM courses WHERE id = ?1", [&course])
            .expect("delete");

        assert_eq!(count(&conn, "suggestion_dismissals"), 0);
        assert_eq!(count(&conn, "remedial_requests"), 0);
    }

    /// A course with one lesson of three activities, each testing the given objectives.
    fn course_with_activities(conn: &Connection, objectives: [&[&str]; 3]) -> (String, [String; 3]) {
        let course = create_course(conn, "q", 5).expect("course").id;
        let lesson = insert_lesson(conn, &course, 0, 0, "L", "planned").expect("lesson").id;
        let ids = [0, 1, 2].map(|i| {
            let content = json!({ "objectiveKeys": objectives[i] });
            insert_activity(conn, &lesson, &format!("k{i}"), "mcq", 1, &content, None, i as i64)
                .expect("activity")
                .id
        });
        (course, ids)
    }

    fn attempt(conn: &Connection, activity: &str, misconceptions: &[&str]) {
        let mut new = new_attempt(activity);
        new.result_json = json!({ "misconceptions": misconceptions });
        save_attempt(conn, new).expect("attempt");
    }

    #[test]
    fn misconceptions_come_from_the_latest_attempt_of_activities_that_test_a_weak_objective() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, [first, second, third]) = course_with_activities(&conn, [&["a"], &["a", "b"], &["c"]]);
        attempt(&conn, &first, &["old", "kept"]);
        attempt(&conn, &first, &["kept", "new"]); // the latest one counts
        attempt(&conn, &second, &["new", "other", " "]); // repeated text, and a blank one
        attempt(&conn, &third, &["not weak"]);

        let found = misconceptions_for(&conn, &course, &keys(&["a", "b"])).expect("read");

        assert_eq!(found, ["kept", "new", "other"]);
        assert_eq!(
            misconceptions_for(&conn, &course, &keys(&["zzz"])).expect("read"),
            [] as [String; 0]
        );
        assert_eq!(
            misconceptions_for(&conn, "missing", &keys(&["a"])).expect("read"),
            [] as [String; 0]
        );
    }

    #[test]
    fn at_most_six_misconceptions_are_returned() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, [first, second, _]) = course_with_activities(&conn, [&["a"], &["a"], &[]]);
        attempt(&conn, &first, &["1", "2", "3", "4"]);
        attempt(&conn, &second, &["5", "6", "7", "8"]);

        let found = misconceptions_for(&conn, &course, &keys(&["a"])).expect("read");

        assert_eq!(found, ["1", "2", "3", "4", "5", "6"]);
    }

    #[test]
    fn an_open_remedial_lesson_for_the_same_keys_is_found_in_any_order() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 5).expect("course").id;
        let first_lesson = insert_lesson(&conn, &course, 0, 0, "a", "planned").expect("lesson");
        let later = insert_lesson(&conn, &course, 0, 1, "c", "planned").expect("lesson");
        let first = first_lesson.id.clone();
        let remedial = insert_remedial_after(&conn, &first, "r").expect("remedial").id;
        let request = RemedialRequest {
            objective_keys: keys(&["a", "b"]),
            misconceptions: vec![],
        };
        save_request(&conn, &remedial, &request).expect("saved");
        let find = |wanted: &[&str]| {
            find_open_remedial(&conn, &first_lesson, &keys(wanted))
                .expect("read")
                .map(|l| l.id)
        };

        assert_eq!(find(&["b", "a", "a"]), Some(remedial.clone()));
        // Only the lesson it follows leads to it: not the planned lesson after it, not another module.
        let later = crate::db::repo_lessons::get_lesson(&conn, &later.id).expect("lesson");
        assert_eq!(
            find_open_remedial(&conn, &later, &keys(&["a", "b"])).expect("read"),
            None
        );
        assert_eq!(find(&["a"]), None);
        for status in ["generating", "ready"] {
            set_lesson_status(&conn, &remedial, status).expect("status");
            assert_eq!(find(&["a", "b"]), Some(remedial.clone()), "{status}");
        }
        set_lesson_status(&conn, &remedial, "failed").expect("status");
        assert_eq!(find(&["a", "b"]), None);
    }
}
