//! The Progress screen's numbers (ISSUE-032a), read through the `progress_*` views of
//! `migrations/003_progress_views.sql`. Nothing here writes.

use std::collections::HashMap;

use rusqlite::{params, Connection, Row};
use serde::Serialize;
use serde_json::Value;

use super::{parse_json, query_all, DbError};

/// The days the reviews chart covers, today included.
const REVIEW_DAYS: i64 = 30;

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AssessmentScore {
    pub lesson_title: String,
    pub assessment_key: String,
    pub score: f64,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveProgress {
    pub key: String,
    /// The objective's own wording, or its key when no plan or lesson has one.
    pub text: String,
    pub mastery: f64,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CourseProgress {
    pub id: String,
    pub title: String,
    pub depth: i64,
    pub lessons_total: i64,
    pub lessons_completed: i64,
    pub assessments: Vec<AssessmentScore>,
    pub objectives: Vec<ObjectiveProgress>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DayCount {
    /// A local date, `YYYY-MM-DD`.
    pub day: String,
    pub count: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderSpend {
    pub provider: String,
    pub month_to_date_usd: f64,
    pub all_time_usd: f64,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub courses: Vec<CourseProgress>,
    pub due_today: i64,
    pub due_next_7_days: i64,
    /// Always `REVIEW_DAYS` entries, oldest first, today last.
    pub reviews_per_day: Vec<DayCount>,
    pub study_ms: i64,
    pub spend: Vec<ProviderSpend>,
}

pub fn get_progress(conn: &Connection) -> Result<Progress, DbError> {
    let (due_today, due_next_7_days) = (count_due(conn, 0)?, count_due(conn, 7)?);
    Ok(Progress {
        courses: courses(conn)?,
        due_today,
        due_next_7_days,
        reviews_per_day: reviews_per_day(conn)?,
        study_ms: study_ms(conn)?,
        spend: spend(conn)?,
    })
}

/// Unsuspended cards due by the end of the local day `extra_days` after today, overdue ones
/// included. The bound is local midnight, converted to UTC and written like `now_iso`, so it
/// compares as text with `due_at`. "Next 7 days" is therefore cumulative: it holds today's cards.
fn count_due(conn: &Connection, extra_days: i64) -> Result<i64, DbError> {
    Ok(conn.query_row(
        "SELECT COUNT(*) FROM review_cards WHERE suspended = 0 AND due_at <= strftime('%Y-%m-%dT%H:%M:%fZ',
           datetime('now', 'localtime', 'start of day', '+' || (?1 + 1) || ' days', 'utc'))",
        [extra_days],
        |row| row.get(0),
    )?)
}

fn courses(conn: &Connection) -> Result<Vec<CourseProgress>, DbError> {
    let mut courses = query_all(
        conn,
        "SELECT id, title, depth, lessons_total, lessons_completed FROM progress_course_lessons
         ORDER BY created_at DESC, id",
        [],
        |row| {
            Ok(CourseProgress {
                id: row.get("id")?,
                title: row.get("title")?,
                depth: row.get("depth")?,
                lessons_total: row.get("lessons_total")?,
                lessons_completed: row.get("lessons_completed")?,
                assessments: Vec::new(),
                objectives: Vec::new(),
            })
        },
    )?;
    for course in &mut courses {
        course.assessments = query_all(
            conn,
            "SELECT lesson_title, assessment_key, score FROM progress_assessment_scores
             WHERE course_id = ?1 ORDER BY module_index, lesson_index, assessment_key",
            [&course.id],
            |row: &Row<'_>| {
                Ok(AssessmentScore {
                    lesson_title: row.get("lesson_title")?,
                    assessment_key: row.get("assessment_key")?,
                    score: row.get("score")?,
                })
            },
        )?;
        course.objectives = objectives(conn, &course.id)?;
    }
    Ok(courses)
}

/// The `{key, text}` pairs of an `objectives` array.
fn read_texts(json: &Value, into: &mut HashMap<String, String>) {
    for objective in json["objectives"].as_array().into_iter().flatten() {
        if let (Some(key), Some(text)) = (objective["key"].as_str(), objective["text"].as_str()) {
            into.entry(key.to_owned()).or_insert_with(|| text.to_owned());
        }
    }
}

/// The course's objectives with mastery. `objective_mastery` holds only keys, so the wording comes
/// from the course plan (depth 4–5) or from the lessons' own objectives (depth 2–3).
fn objectives(conn: &Connection, course_id: &str) -> Result<Vec<ObjectiveProgress>, DbError> {
    let rows = query_all(
        conn,
        "SELECT objective_key, mastery FROM objective_mastery WHERE course_id = ?1 ORDER BY objective_key",
        [course_id],
        |row| Ok((row.get::<_, String>("objective_key")?, row.get::<_, f64>("mastery")?)),
    )?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let mut texts = HashMap::new();
    let plan: Option<String> = conn.query_row("SELECT plan_json FROM courses WHERE id = ?1", [course_id], |row| {
        row.get(0)
    })?;
    if let Some(plan) = plan {
        read_texts(&parse_json(plan)?, &mut texts);
    }
    for content in query_all(
        conn,
        "SELECT content_json FROM lessons WHERE course_id = ?1 AND content_json IS NOT NULL
         ORDER BY module_index, lesson_index",
        [course_id],
        |row| Ok(row.get::<_, String>(0)?),
    )? {
        read_texts(&parse_json(content)?, &mut texts);
    }
    Ok(rows
        .into_iter()
        .map(|(key, mastery)| ObjectiveProgress {
            text: texts.remove(&key).unwrap_or_else(|| key.clone()),
            key,
            mastery,
        })
        .collect())
}

/// `REVIEW_DAYS` local days ending today, with 0 for the days that have no row in the view.
fn reviews_per_day(conn: &Connection) -> Result<Vec<DayCount>, DbError> {
    let counts: HashMap<String, i64> = query_all(conn, "SELECT day, count FROM progress_reviews_per_day", [], |row| {
        Ok((row.get::<_, String>("day")?, row.get::<_, i64>("count")?))
    })?
    .into_iter()
    .collect();
    (0..REVIEW_DAYS)
        .rev()
        .map(|ago| {
            let day: String = conn.query_row(
                "SELECT date('now', 'localtime', '-' || ?1 || ' days')",
                params![ago],
                |row| row.get(0),
            )?;
            Ok(DayCount {
                count: counts.get(&day).copied().unwrap_or(0),
                day,
            })
        })
        .collect()
}

fn study_ms(conn: &Connection) -> Result<i64, DbError> {
    let ms: f64 = conn.query_row("SELECT study_ms FROM progress_study_ms", [], |row| row.get(0))?;
    // julianday carries about 40 µs of rounding error.
    #[allow(clippy::cast_possible_truncation)]
    Ok(ms.round() as i64)
}

fn spend(conn: &Connection) -> Result<Vec<ProviderSpend>, DbError> {
    query_all(
        conn,
        "SELECT provider, month_to_date_usd, all_time_usd FROM progress_spend_by_provider ORDER BY provider",
        [],
        |row| {
            Ok(ProviderSpend {
                provider: row.get("provider")?,
                month_to_date_usd: row.get("month_to_date_usd")?,
                all_time_usd: row.get("all_time_usd")?,
            })
        },
    )
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::new_id;
    use crate::db::repo_activities::insert_activity;
    use crate::db::repo_courses::create_course;
    use crate::db::repo_lessons::insert_lesson;
    use crate::db::repo_mastery::set_objective_mastery;
    use crate::db::test_support::memory_db;

    /// A lesson with one activity per `(key, points)` in assessment `final`; returns the activity ids.
    fn assessment(conn: &Connection, course: &str, items: &[(&str, Option<i64>)]) -> (String, Vec<String>) {
        let lesson = insert_lesson(conn, course, 0, 0, "Lesson", "planned")
            .expect("lesson")
            .id;
        let ids = items
            .iter()
            .enumerate()
            .map(|(position, (key, points))| {
                let content = points.map_or_else(|| json!({}), |points| json!({ "points": points }));
                insert_activity(conn, &lesson, key, "mcq", 1, &content, Some("final"), position as i64)
                    .expect("activity")
                    .id
            })
            .collect();
        (lesson, ids)
    }

    fn attempt(conn: &Connection, activity: &str, number: i64, score: Option<f64>, started: &str, submitted: &str) {
        conn.execute(
            "INSERT INTO attempts (id, activity_id, attempt_number, response_json, hints_used, started_at,
                                   submitted_at, result_json, score, outcome)
             VALUES (?1, ?2, ?3, '{}', 0, ?4, ?5, '{}', ?6, 'correct')",
            params![new_id(), activity, number, started, submitted, score],
        )
        .expect("attempt");
    }

    fn scored(conn: &Connection, activity: &str, number: i64, score: Option<f64>) {
        attempt(
            conn,
            activity,
            number,
            score,
            "2026-01-01T00:00:00.000Z",
            "2026-01-01T00:00:01.000Z",
        );
    }

    #[test]
    fn an_empty_database_gives_empty_sections() {
        let db = memory_db();
        let progress = get_progress(&db.conn().expect("lock")).expect("progress");
        assert!(progress.courses.is_empty() && progress.spend.is_empty());
        assert_eq!(
            (progress.due_today, progress.due_next_7_days, progress.study_ms),
            (0, 0, 0)
        );
        assert_eq!(progress.reviews_per_day.len(), 30);
    }

    #[test]
    fn counts_completed_lessons_and_leaves_archived_courses_out() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 3).expect("course").id;
        let archived = create_course(&conn, "old", 3).expect("course").id;
        for index in 0..3 {
            insert_lesson(&conn, &course, 0, index, "L", "planned").expect("lesson");
        }
        conn.execute("UPDATE lessons SET status = 'completed' WHERE lesson_index < 2", [])
            .expect("completed");
        conn.execute("UPDATE courses SET status = 'archived' WHERE id = ?1", [&archived])
            .expect("archived");

        let courses = get_progress(&conn).expect("progress").courses;
        assert_eq!(courses.len(), 1);
        assert_eq!((courses[0].lessons_completed, courses[0].lessons_total), (2, 3));
        assert_eq!(courses[0].title, "q");
    }

    #[test]
    fn an_assessment_score_weights_the_latest_attempts_by_points() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 3).expect("course").id;
        let (_, ids) = assessment(&conn, &course, &[("a", Some(1)), ("b", Some(3))]);
        scored(&conn, &ids[0], 1, Some(0.0)); // superseded by the second attempt
        scored(&conn, &ids[0], 2, Some(1.0));
        scored(&conn, &ids[1], 1, Some(0.5));

        let assessments = get_progress(&conn).expect("progress").courses.remove(0).assessments;
        assert_eq!(assessments.len(), 1);
        assert_eq!(assessments[0].assessment_key, "final");
        assert!((assessments[0].score - 0.625).abs() < 1e-9, "{}", assessments[0].score);
    }

    #[test]
    fn a_null_score_counts_as_zero_and_a_partly_taken_assessment_has_no_score() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 3).expect("course").id;
        let (_, ids) = assessment(&conn, &course, &[("a", Some(1)), ("b", Some(1))]);
        scored(&conn, &ids[0], 1, Some(1.0));
        assert!(get_progress(&conn).expect("progress").courses[0].assessments.is_empty());

        scored(&conn, &ids[1], 1, None);
        let assessments = get_progress(&conn).expect("progress").courses.remove(0).assessments;
        assert!((assessments[0].score - 0.5).abs() < 1e-9);
    }

    #[test]
    fn an_assessment_without_points_has_no_score() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 3).expect("course").id;
        let (_, ids) = assessment(&conn, &course, &[("a", None)]);
        scored(&conn, &ids[0], 1, Some(1.0));
        assert!(get_progress(&conn).expect("progress").courses[0].assessments.is_empty());
    }

    #[test]
    fn reviews_per_day_has_thirty_entries_with_zeros() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 3).expect("course").id;
        let (_, ids) = assessment(&conn, &course, &[("a", Some(1))]);
        conn.execute(
            "INSERT INTO review_cards (id, activity_id, item_key, front, back, fsrs_json, due_at)
             VALUES ('card', ?1, 'k', 'f', 'b', '{}', '2026-01-01T00:00:00.000Z')",
            [&ids[0]],
        )
        .expect("card");
        let log = |at: &str| {
            conn.execute(
                "INSERT INTO review_logs (id, card_id, rating, reviewed_at, elapsed_ms)
                 VALUES (?1, 'card', 'good', strftime('%Y-%m-%dT%H:%M:%fZ','now', ?2), 1)",
                params![new_id(), at],
            )
            .expect("log");
        };
        log("-0 seconds");
        log("-1 seconds");
        log("-40 days");

        let days = get_progress(&conn).expect("progress").reviews_per_day;
        assert_eq!(days.len(), 30);
        assert_eq!(days.iter().map(|d| d.count).sum::<i64>(), 2); // the old one is outside
        assert!(days.windows(2).all(|pair| pair[0].day < pair[1].day));
        assert!(days.iter().filter(|d| d.count == 0).count() >= 28);
    }

    #[test]
    fn due_counts_skip_suspended_cards_and_split_today_from_the_week() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 3).expect("course").id;
        let (_, ids) = assessment(&conn, &course, &[("a", Some(1))]);
        let add = |key: &str, offset: &str, suspended: i64| {
            conn.execute(
                "INSERT INTO review_cards (id, activity_id, item_key, front, back, fsrs_json, due_at, suspended)
                 VALUES (?1, ?2, ?3, 'f', 'b', '{}', strftime('%Y-%m-%dT%H:%M:%fZ','now', ?4), ?5)",
                params![new_id(), ids[0], key, offset, suspended],
            )
            .expect("card");
        };
        add("overdue", "-3 days", 0);
        add("suspended", "-3 days", 1);
        add("in-three-days", "+3 days", 0);
        add("in-a-month", "+30 days", 0);

        let progress = get_progress(&conn).expect("progress");
        assert_eq!(progress.due_today, 1);
        assert_eq!(progress.due_next_7_days, 2);
    }

    #[test]
    fn study_time_sums_attempt_durations_and_clamps_negative_ones() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let course = create_course(&conn, "q", 3).expect("course").id;
        let (_, ids) = assessment(&conn, &course, &[("a", Some(1))]);
        attempt(
            &conn,
            &ids[0],
            1,
            None,
            "2026-01-01T00:00:00.000Z",
            "2026-01-01T00:00:05.000Z",
        );
        attempt(
            &conn,
            &ids[0],
            2,
            None,
            "2026-01-01T01:00:00.000Z",
            "2026-01-01T01:01:00.500Z",
        );
        attempt(
            &conn,
            &ids[0],
            3,
            None,
            "2026-01-01T02:00:10.000Z",
            "2026-01-01T02:00:00.000Z",
        );

        assert_eq!(get_progress(&conn).expect("progress").study_ms, 65_500);
    }

    #[test]
    fn study_time_adds_reading_time_of_every_lesson() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let first = create_course(&conn, "a", 3).expect("course").id;
        let second = create_course(&conn, "b", 3).expect("course").id;
        let one = insert_lesson(&conn, &first, 5, 0, "L", "planned").expect("lesson").id;
        let two = insert_lesson(&conn, &second, 0, 0, "L", "planned").expect("lesson").id;
        let (_, ids) = assessment(&conn, &first, &[("a", Some(1))]);
        attempt(
            &conn,
            &ids[0],
            1,
            None,
            "2026-01-01T00:00:00.000Z",
            "2026-01-01T00:00:05.000Z",
        );
        crate::db::repo_lessons::add_reading_time(&conn, &one, 1_000).expect("read");
        crate::db::repo_lessons::add_reading_time(&conn, &two, 2_500).expect("read");

        assert_eq!(get_progress(&conn).expect("progress").study_ms, 8_500);
    }

    #[test]
    fn spend_is_summed_by_provider_with_last_month_in_all_time_only() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let add = |provider: &str, start: &str, shift: &str, usd: f64| {
            conn.execute(
                "INSERT INTO cost_events (id, at, provider, model, purpose, usd)
                 VALUES (?1, strftime('%Y-%m-%dT%H:%M:%fZ','now', ?2, ?3), ?4, 'm', 'p', ?5)",
                params![new_id(), start, shift, provider, usd],
            )
            .expect("event");
        };
        add("anthropic", "+0 seconds", "+0 seconds", 0.5);
        add("anthropic", "+0 seconds", "+0 seconds", 0.25);
        add("anthropic", "start of month", "-1 day", 2.0);
        add("openai", "+0 seconds", "+0 seconds", 1.0);

        let spend = get_progress(&conn).expect("progress").spend;
        let by = |provider: &str| spend.iter().find(|s| s.provider == provider).expect("provider").clone();
        for (provider, month, all) in [("anthropic", 0.75, 2.75), ("openai", 1.0, 1.0)] {
            let row = by(provider);
            assert!((row.month_to_date_usd - month).abs() < 1e-9, "{provider}");
            assert!((row.all_time_usd - all).abs() < 1e-9, "{provider}");
            let sum: f64 = conn
                .query_row(
                    "SELECT TOTAL(usd) FROM cost_events WHERE provider = ?1",
                    [provider],
                    |r| r.get(0),
                )
                .expect("sum");
            assert!((sum - row.all_time_usd).abs() < 1e-9);
        }
    }

    #[test]
    fn objective_text_comes_from_the_plan_or_the_lessons_with_the_key_as_fallback() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let deep = create_course(&conn, "deep", 5).expect("course").id;
        conn.execute(
            "UPDATE courses SET plan_json = ?2 WHERE id = ?1",
            params![
                deep,
                json!({ "objectives": [{ "key": "plan-key", "text": "From the plan" }] }).to_string()
            ],
        )
        .expect("plan");
        set_objective_mastery(&conn, &deep, "plan-key", 0.8, 2).expect("mastery");
        set_objective_mastery(&conn, &deep, "unknown", 0.1, 1).expect("mastery");

        let shallow = create_course(&conn, "shallow", 3).expect("course").id;
        let lesson = insert_lesson(&conn, &shallow, 0, 0, "L", "planned").expect("lesson").id;
        conn.execute(
            "UPDATE lessons SET content_json = ?2 WHERE id = ?1",
            params![
                lesson,
                json!({ "objectives": [{ "key": "lesson-key", "text": "From the lesson" }] }).to_string()
            ],
        )
        .expect("content");
        set_objective_mastery(&conn, &shallow, "lesson-key", 0.5, 1).expect("mastery");

        let courses = get_progress(&conn).expect("progress").courses;
        let of = |id: &str| courses.iter().find(|c| c.id == id).expect("course").objectives.clone();
        let deep = of(&deep);
        assert_eq!(deep[0].text, "From the plan");
        assert_eq!((deep[1].key.as_str(), deep[1].text.as_str()), ("unknown", "unknown"));
        assert_eq!(of(&shallow)[0].text, "From the lesson");
    }
}
