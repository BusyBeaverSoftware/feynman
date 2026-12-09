//! The `review_cards` and `review_logs` tables. The FSRS state and due dates are computed by the
//! front end (`src/review/scheduler.ts`): this stores what it is given, and selects. A card is
//! new while it has no log row.

use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};

use super::{expect_row, new_id, now_iso, query_all, DbError};

/// The most cards one review session holds (DEC-37).
const MAX_SESSION_CARDS: u32 = 50;
/// The most new cards introduced per local day (DEC-37).
const MAX_NEW_CARDS_PER_DAY: u32 = 20;

/// A card to add: everything but the id, which the store assigns.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewReviewCard {
    pub item_key: String,
    pub front: String,
    pub back: String,
    pub fsrs_json: String,
    /// ISO-8601 UTC text in the shape of `now_iso`, so that comparing the text compares the times.
    pub due_at: String,
}

/// A due card, with where it came from.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewSessionCard {
    pub id: String,
    pub front: String,
    pub back: String,
    pub fsrs_json: String,
    pub due_at: String,
    pub is_new: bool,
    pub course_id: String,
    pub lesson_id: String,
}

fn from_row(row: &Row<'_>) -> Result<ReviewSessionCard, DbError> {
    Ok(ReviewSessionCard {
        id: row.get("id")?,
        front: row.get("front")?,
        back: row.get("back")?,
        fsrs_json: row.get("fsrs_json")?,
        due_at: row.get("due_at")?,
        is_new: row.get("is_new")?,
        course_id: row.get("course_id")?,
        lesson_id: row.get("lesson_id")?,
    })
}

/// Adds an activity's cards and returns how many were new to it. A card whose `item_key` the
/// activity already has is left as it is, schedule included.
pub fn add_review_cards(conn: &Connection, activity_id: &str, cards: &[NewReviewCard]) -> Result<usize, DbError> {
    let transaction = conn.unchecked_transaction()?;
    let mut added = 0;
    for card in cards {
        added += transaction.execute(
            "INSERT OR IGNORE INTO review_cards (id, activity_id, item_key, front, back, fsrs_json, due_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                new_id(),
                activity_id,
                card.item_key,
                card.front,
                card.back,
                card.fsrs_json,
                card.due_at,
            ],
        )?;
    }
    transaction.commit()?;
    Ok(added)
}

/// The due, unsuspended cards of one kind, new or already reviewed.
fn due_cards(conn: &Connection, new: bool, order: &str, limit: u32) -> Result<Vec<ReviewSessionCard>, DbError> {
    let sql = format!(
        "SELECT c.id, c.front, c.back, c.fsrs_json, c.due_at, ?1 AS is_new, l.course_id, a.lesson_id
         FROM review_cards c
         JOIN activities a ON a.id = c.activity_id
         JOIN lessons l ON l.id = a.lesson_id
         WHERE c.suspended = 0 AND c.due_at <= ?2
           AND NOT EXISTS (SELECT 1 FROM review_logs r WHERE r.card_id = c.id) = ?1
         ORDER BY {order} LIMIT ?3"
    );
    query_all(conn, &sql, params![new, now_iso(conn)?, limit], from_row)
}

/// The next session: reviewed cards by due date, then new cards oldest first, as far as today's
/// allowance goes. At most `MAX_SESSION_CARDS` in all.
pub fn list_review_session(conn: &Connection) -> Result<Vec<ReviewSessionCard>, DbError> {
    let introduced_today: u32 = conn.query_row(
        "SELECT COUNT(*) FROM (SELECT card_id FROM review_logs GROUP BY card_id
          HAVING date(MIN(reviewed_at), 'localtime') = date('now', 'localtime'))",
        [],
        |row| row.get(0),
    )?;
    let mut session = due_cards(conn, false, "c.due_at, c.rowid", MAX_SESSION_CARDS)?;
    let new_limit = MAX_NEW_CARDS_PER_DAY
        .saturating_sub(introduced_today)
        .min(MAX_SESSION_CARDS - u32::try_from(session.len()).unwrap_or(MAX_SESSION_CARDS));
    session.extend(due_cards(conn, true, "c.rowid", new_limit)?);
    Ok(session)
}

/// Logs a rating and moves the card to its new state, both or neither.
pub fn record_review(
    conn: &Connection,
    card_id: &str,
    rating: &str,
    fsrs_json: &str,
    due_at: &str,
    elapsed_ms: i64,
) -> Result<(), DbError> {
    let transaction = conn.unchecked_transaction()?;
    let changed = transaction.execute(
        "UPDATE review_cards SET fsrs_json = ?2, due_at = ?3 WHERE id = ?1",
        [card_id, fsrs_json, due_at],
    )?;
    expect_row(changed, card_id)?;
    transaction.execute(
        "INSERT INTO review_logs (id, card_id, rating, reviewed_at, elapsed_ms) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![new_id(), card_id, rating, now_iso(&transaction)?, elapsed_ms],
    )?;
    transaction.commit()?;
    Ok(())
}

pub fn set_card_suspended(conn: &Connection, id: &str, suspended: bool) -> Result<(), DbError> {
    let changed = conn.execute(
        "UPDATE review_cards SET suspended = ?2 WHERE id = ?1",
        params![id, suspended],
    )?;
    expect_row(changed, id)
}

/// Every due, unsuspended card, whatever a session would hold.
pub fn count_due_cards(conn: &Connection) -> Result<i64, DbError> {
    Ok(conn.query_row(
        "SELECT COUNT(*) FROM review_cards WHERE suspended = 0 AND due_at <= ?1",
        [now_iso(conn)?],
        |row| row.get(0),
    )?)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::repo_activities::insert_activity;
    use crate::db::repo_courses::create_course;
    use crate::db::repo_lessons::insert_lesson;
    use crate::db::test_support::memory_db;

    const PAST: &str = "2026-01-01T00:00:00.000Z";
    const FUTURE: &str = "9999-01-01T00:00:00.000Z";

    struct Seeded {
        course: String,
        lesson: String,
        activity: String,
    }

    fn seed(conn: &Connection) -> Seeded {
        let course = create_course(conn, "q", 4).expect("course").id;
        let lesson = insert_lesson(conn, &course, 0, 0, "L", "planned").expect("lesson").id;
        let activity = insert_activity(conn, &lesson, "a", "flashcards", 1, &json!({}), None, 0)
            .expect("activity")
            .id;
        Seeded {
            course,
            lesson,
            activity,
        }
    }

    fn card(item_key: &str, due_at: &str) -> NewReviewCard {
        NewReviewCard {
            item_key: item_key.to_owned(),
            front: format!("front of {item_key}"),
            back: format!("back of {item_key}"),
            fsrs_json: "{}".to_owned(),
            due_at: due_at.to_owned(),
        }
    }

    /// Adds one card and returns its id.
    fn add(conn: &Connection, activity: &str, item_key: &str, due_at: &str) -> String {
        add_review_cards(conn, activity, &[card(item_key, due_at)]).expect("added");
        conn.query_row(
            "SELECT id FROM review_cards WHERE activity_id = ?1 AND item_key = ?2",
            [activity, item_key],
            |row| row.get(0),
        )
        .expect("id")
    }

    /// A log row dated `days_ago` days before now.
    fn log(conn: &Connection, card_id: &str, days_ago: u32) {
        conn.execute(
            "INSERT INTO review_logs (id, card_id, rating, reviewed_at, elapsed_ms)
             VALUES (?1, ?2, 'good', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?3), 1)",
            params![new_id(), card_id, format!("-{days_ago} days")],
        )
        .expect("log");
    }

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row.get(0))
            .expect("count")
    }

    /// How many cards of a session are new, and how many are not.
    fn session_counts(conn: &Connection) -> (usize, usize) {
        let session = list_review_session(conn).expect("session");
        let new = session.iter().filter(|card| card.is_new).count();
        (new, session.len() - new)
    }

    #[test]
    fn adding_the_same_cards_again_changes_nothing() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = seed(&conn).activity;
        let cards = [card("one", PAST), card("two", PAST)];

        assert_eq!(add_review_cards(&conn, &activity, &cards).expect("first"), 2);
        let before = list_review_session(&conn).expect("session");
        let again = [card("one", FUTURE), card("two", FUTURE)];
        assert_eq!(add_review_cards(&conn, &activity, &again).expect("second"), 0);

        assert_eq!(count(&conn, "review_cards"), 2);
        assert_eq!(list_review_session(&conn).expect("session"), before);
    }

    #[test]
    fn cards_for_a_missing_activity_are_rejected() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        let result = add_review_cards(&conn, "nope", &[card("one", PAST)]);

        assert!(matches!(result, Err(DbError::Sqlite(_))));
    }

    #[test]
    fn a_session_card_carries_its_content_and_the_way_back_to_its_lesson() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let seeded = seed(&conn);
        let id = add(&conn, &seeded.activity, "one", PAST);

        assert_eq!(
            list_review_session(&conn).expect("session"),
            [ReviewSessionCard {
                id,
                front: "front of one".to_owned(),
                back: "back of one".to_owned(),
                fsrs_json: "{}".to_owned(),
                due_at: PAST.to_owned(),
                is_new: true,
                course_id: seeded.course,
                lesson_id: seeded.lesson,
            }]
        );
    }

    #[test]
    fn reviewed_cards_come_first_by_due_date_then_new_cards_as_added() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = seed(&conn).activity;
        let first_new = add(&conn, &activity, "new-1", "2026-03-01T00:00:00.000Z");
        let later = add(&conn, &activity, "later", "2026-02-01T00:00:00.000Z");
        let second_new = add(&conn, &activity, "new-2", PAST);
        let sooner = add(&conn, &activity, "sooner", PAST);
        log(&conn, &later, 3);
        log(&conn, &sooner, 3);

        let ids: Vec<String> = list_review_session(&conn)
            .expect("session")
            .into_iter()
            .map(|card| card.id)
            .collect();

        assert_eq!(ids, [sooner, later, first_new, second_new]);
    }

    #[test]
    fn suspended_cards_and_cards_not_yet_due_are_left_out_and_not_counted() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = seed(&conn).activity;
        let due_new = add(&conn, &activity, "due-new", PAST);
        let due_reviewed = add(&conn, &activity, "due-reviewed", PAST);
        log(&conn, &due_reviewed, 2);
        add(&conn, &activity, "later-new", FUTURE);
        let later_reviewed = add(&conn, &activity, "later-reviewed", FUTURE);
        log(&conn, &later_reviewed, 2);
        let suspended_new = add(&conn, &activity, "suspended-new", PAST);
        let suspended_reviewed = add(&conn, &activity, "suspended-reviewed", PAST);
        log(&conn, &suspended_reviewed, 2);
        set_card_suspended(&conn, &suspended_new, true).expect("suspended");
        set_card_suspended(&conn, &suspended_reviewed, true).expect("suspended");

        let ids: Vec<String> = list_review_session(&conn)
            .expect("session")
            .into_iter()
            .map(|card| card.id)
            .collect();

        assert_eq!(ids, [due_reviewed, due_new]);
        assert_eq!(count_due_cards(&conn).expect("counted"), 2);
        set_card_suspended(&conn, &suspended_new, false).expect("resumed");
        assert_eq!(count_due_cards(&conn).expect("counted"), 3);
    }

    #[test]
    fn a_session_holds_at_most_fifty_cards_and_the_due_count_is_not_capped() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = seed(&conn).activity;
        for index in 0..45 {
            let id = add(&conn, &activity, &format!("old-{index}"), PAST);
            log(&conn, &id, 2);
        }
        for index in 0..25 {
            add(&conn, &activity, &format!("new-{index}"), PAST);
        }

        assert_eq!(session_counts(&conn), (5, 45));
        assert_eq!(count_due_cards(&conn).expect("counted"), 70);

        for index in 45..60 {
            let id = add(&conn, &activity, &format!("old-{index}"), PAST);
            log(&conn, &id, 2);
        }
        assert_eq!(session_counts(&conn), (0, 50));
    }

    #[test]
    fn new_cards_are_limited_to_twenty_a_day_less_those_first_reviewed_today() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = seed(&conn).activity;
        for index in 0..30 {
            add(&conn, &activity, &format!("new-{index}"), PAST);
        }
        assert_eq!(session_counts(&conn), (20, 0));

        // First reviewed today, and reviewed twice: uses one of the allowance, due or not.
        let today = add(&conn, &activity, "today", FUTURE);
        log(&conn, &today, 0);
        log(&conn, &today, 0);
        // First reviewed earlier and again today: not new today.
        let earlier = add(&conn, &activity, "earlier", FUTURE);
        log(&conn, &earlier, 3);
        log(&conn, &earlier, 0);
        assert_eq!(session_counts(&conn), (19, 0));

        for index in 0..24 {
            let id = add(&conn, &activity, &format!("more-{index}"), FUTURE);
            log(&conn, &id, 0);
        }
        assert_eq!(session_counts(&conn), (0, 0));
    }

    #[test]
    fn recording_a_review_logs_it_and_reschedules_the_card() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = seed(&conn).activity;
        let id = add(&conn, &activity, "one", PAST);

        record_review(&conn, &id, "good", r#"{"reps":1}"#, FUTURE, 1500).expect("recorded");

        let (fsrs_json, due_at): (String, String) = conn
            .query_row("SELECT fsrs_json, due_at FROM review_cards", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .expect("card");
        assert_eq!((fsrs_json.as_str(), due_at.as_str()), (r#"{"reps":1}"#, FUTURE));
        let (card_id, rating, elapsed_ms): (String, String, i64) = conn
            .query_row("SELECT card_id, rating, elapsed_ms FROM review_logs", [], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .expect("one log");
        assert_eq!((card_id, rating.as_str(), elapsed_ms), (id, "good", 1500));
    }

    #[test]
    fn a_review_whose_log_cannot_be_written_leaves_the_card_as_it_was() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let activity = seed(&conn).activity;
        let id = add(&conn, &activity, "one", PAST);
        conn.execute_batch("CREATE TRIGGER no_logs BEFORE INSERT ON review_logs BEGIN SELECT RAISE(ABORT, 'no'); END;")
            .expect("trigger");

        let result = record_review(&conn, &id, "good", r#"{"reps":1}"#, FUTURE, 1500);

        assert!(matches!(result, Err(DbError::Sqlite(_))));
        let card = &list_review_session(&conn).expect("session")[0];
        assert_eq!((card.fsrs_json.as_str(), card.due_at.as_str()), ("{}", PAST));
    }

    #[test]
    fn a_missing_card_is_not_found_and_nothing_is_logged() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        for result in [
            record_review(&conn, "nope", "good", "{}", PAST, 1),
            set_card_suspended(&conn, "nope", true),
        ] {
            assert!(matches!(result, Err(DbError::NotFound(id)) if id == "nope"));
        }
        assert_eq!(count(&conn, "review_logs"), 0);
    }

    #[test]
    fn a_new_card_deserializes_from_camel_case() {
        let parsed: NewReviewCard = serde_json::from_value(json!({
            "itemKey": "one", "front": "front of one", "back": "back of one",
            "fsrsJson": "{}", "dueAt": PAST,
        }))
        .expect("deserialized");

        assert_eq!(parsed, card("one", PAST));
    }
}
