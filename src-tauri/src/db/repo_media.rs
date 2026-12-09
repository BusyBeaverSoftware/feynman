//! The `media` table: one row per file a lesson block asks for, linked by
//! `(lesson_id, block_index)`. The lesson's `content_json` keeps the request.

use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::media::store::Stored;

use super::{expect_row, new_id, parse_json, query_all, query_by_id, DbError};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Media {
    pub id: String,
    pub course_id: String,
    pub lesson_id: Option<String>,
    pub block_index: Option<i64>,
    pub kind: String,
    pub status: String,
    pub request_json: Value,
    /// Relative to the app-data directory.
    pub local_path: Option<String>,
    pub remote_url: Option<String>,
    pub source: Option<String>,
    pub license: Option<String>,
    pub attribution: Option<String>,
    pub sha256: Option<String>,
    /// Why a `failed` row failed: `network` or `no_match`.
    pub failure: Option<String>,
    pub mime: Option<String>,
    /// The title of a video, for its offline view.
    pub title: Option<String>,
}

fn from_row(row: &Row<'_>) -> Result<Media, DbError> {
    Ok(Media {
        id: row.get("id")?,
        course_id: row.get("course_id")?,
        lesson_id: row.get("lesson_id")?,
        block_index: row.get("block_index")?,
        kind: row.get("kind")?,
        status: row.get("status")?,
        request_json: parse_json(row.get("request_json")?)?,
        local_path: row.get("local_path")?,
        remote_url: row.get("remote_url")?,
        source: row.get("source")?,
        license: row.get("license")?,
        attribution: row.get("attribution")?,
        sha256: row.get("sha256")?,
        failure: row.get("failure")?,
        mime: row.get("mime")?,
        title: row.get("title")?,
    })
}

/// A new row in status `pending`. Returns its id.
pub fn insert_pending(
    conn: &Connection,
    course_id: &str,
    lesson_id: &str,
    block_index: i64,
    kind: &str,
    request: &Value,
) -> Result<String, DbError> {
    let id = new_id();
    conn.execute(
        "INSERT INTO media (id, course_id, lesson_id, block_index, kind, status, request_json)
         VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6)",
        params![
            id,
            course_id,
            lesson_id,
            block_index,
            kind,
            serde_json::to_string(request)?
        ],
    )?;
    Ok(id)
}

/// A new `ready` row of kind `file`, which belongs to a course and no lesson: a project
/// deliverable. `name` is the file's name as the learner chose it. Returns its id.
pub fn insert_ready_file(
    conn: &Connection,
    course_id: &str,
    name: &str,
    stored: &Stored,
    mime: Option<&str>,
) -> Result<String, DbError> {
    let id = new_id();
    conn.execute(
        "INSERT INTO media (id, course_id, kind, status, request_json, local_path, sha256, mime)
         VALUES (?1, ?2, 'file', 'ready', ?3, ?4, ?5, ?6)",
        params![
            id,
            course_id,
            serde_json::to_string(&serde_json::json!({ "name": name }))?,
            stored.local_path,
            stored.sha256,
            mime
        ],
    )?;
    Ok(id)
}

/// A lesson's media in block order.
pub fn list_for_lesson(conn: &Connection, lesson_id: &str) -> Result<Vec<Media>, DbError> {
    query_all(
        conn,
        "SELECT * FROM media WHERE lesson_id = ?1 ORDER BY block_index, kind",
        [lesson_id],
        from_row,
    )
}

pub fn get(conn: &Connection, id: &str) -> Result<Media, DbError> {
    query_by_id(conn, "SELECT * FROM media WHERE id = ?1", id, from_row)
}

/// Records the stored file and where it came from, and clears any earlier failure.
#[allow(clippy::too_many_arguments)] // the columns of a resolved row
pub fn set_ready(
    conn: &Connection,
    id: &str,
    local_path: &str,
    sha256: &str,
    mime: &str,
    remote_url: Option<&str>,
    source: Option<&str>,
    license: Option<&str>,
    attribution: Option<&str>,
) -> Result<(), DbError> {
    let changed = conn.execute(
        "UPDATE media SET status = 'ready', failure = NULL, local_path = ?2, sha256 = ?3, mime = ?4,
         remote_url = ?5, source = ?6, license = ?7, attribution = ?8 WHERE id = ?1",
        params![id, local_path, sha256, mime, remote_url, source, license, attribution],
    )?;
    expect_row(changed, id)
}

/// Records a row's title, in the same lock as [`set_ready`].
pub fn set_title(conn: &Connection, id: &str, title: &str) -> Result<(), DbError> {
    let changed = conn.execute("UPDATE media SET title = ?2 WHERE id = ?1", params![id, title])?;
    expect_row(changed, id)
}

pub fn set_failed(conn: &Connection, id: &str, failure: Option<&str>) -> Result<(), DbError> {
    let changed = conn.execute(
        "UPDATE media SET status = 'failed', failure = ?2 WHERE id = ?1",
        params![id, failure],
    )?;
    expect_row(changed, id)
}

/// Back to `pending`, for a retry.
pub fn set_pending(conn: &Connection, id: &str) -> Result<(), DbError> {
    let changed = conn.execute(
        "UPDATE media SET status = 'pending', failure = NULL WHERE id = ?1",
        [id],
    )?;
    expect_row(changed, id)
}

/// Fails every `pending` row of this kind as `network`, so it can be retried. For startup, when
/// nothing can still be working on one.
pub fn fail_stale_pending(conn: &Connection, kind: &str) -> Result<(), DbError> {
    conn.execute(
        "UPDATE media SET status = 'failed', failure = 'network' WHERE status = 'pending' AND kind = ?1",
        [kind],
    )?;
    Ok(())
}

/// The lessons that have a `pending` row of this kind, oldest first.
pub fn lessons_with_pending(conn: &Connection, kind: &str) -> Result<Vec<String>, DbError> {
    query_all(
        conn,
        "SELECT lesson_id FROM media WHERE status = 'pending' AND kind = ?1 AND lesson_id IS NOT NULL
         GROUP BY lesson_id ORDER BY MIN(rowid)",
        [kind],
        |row| Ok(row.get(0)?),
    )
}

#[cfg(test)]
pub(crate) mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::repo_courses::{create_course, delete_course};
    use crate::db::repo_lessons::insert_lesson;
    use crate::db::test_support::{memory_db, TempDir};

    /// A course with one lesson: their ids.
    pub(crate) fn lesson(conn: &Connection) -> (String, String) {
        let course = create_course(conn, "q", 2).expect("course").id;
        let lesson = insert_lesson(conn, &course, 0, 0, "Lesson", "planned")
            .expect("lesson")
            .id;
        (course, lesson)
    }

    #[test]
    fn a_pending_row_is_linked_to_its_block_and_keeps_the_request() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, lesson) = lesson(&conn);
        let request = json!({ "query": "a prism", "alt": "A prism" });

        let id = insert_pending(&conn, &course, &lesson, 3, "image", &request).expect("inserted");

        assert_eq!(
            get(&conn, &id).expect("read"),
            Media {
                id,
                course_id: course,
                lesson_id: Some(lesson),
                block_index: Some(3),
                kind: "image".to_owned(),
                status: "pending".to_owned(),
                request_json: request,
                local_path: None,
                remote_url: None,
                source: None,
                license: None,
                attribution: None,
                sha256: None,
                failure: None,
                mime: None,
                title: None,
            }
        );
    }

    #[test]
    fn a_row_serializes_in_camel_case() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, lesson) = lesson(&conn);
        let id = insert_pending(&conn, &course, &lesson, 0, "image", &json!({})).expect("inserted");

        assert_eq!(
            serde_json::to_value(get(&conn, &id).expect("read")).expect("serializable"),
            json!({
                "id": id, "courseId": course, "lessonId": lesson, "blockIndex": 0, "kind": "image",
                "status": "pending", "requestJson": {}, "localPath": null, "remoteUrl": null,
                "source": null, "license": null, "attribution": null, "sha256": null,
                "failure": null, "mime": null, "title": null,
            })
        );
    }

    #[test]
    fn a_title_is_stored_beside_the_ready_row() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, lesson) = lesson(&conn);
        let id = insert_pending(&conn, &course, &lesson, 0, "video", &json!({})).expect("inserted");

        set_ready(
            &conn,
            &id,
            "p",
            "s",
            "image/jpeg",
            Some("https://e"),
            Some("youtube"),
            None,
            Some("Chan"),
        )
        .expect("ready");
        set_title(&conn, &id, "How a prism works").expect("title");

        let row = get(&conn, &id).expect("read");
        assert_eq!(row.title.as_deref(), Some("How a prism works"));
        assert_eq!(row.status, "ready");
        assert!(set_title(&conn, "missing", "x").is_err());
    }

    #[test]
    fn a_lessons_media_are_listed_in_block_order() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, mine) = lesson(&conn);
        let (other_course, other) = lesson(&conn);
        for block in [5, 1] {
            insert_pending(&conn, &course, &mine, block, "image", &json!({})).expect("inserted");
        }
        insert_pending(&conn, &other_course, &other, 0, "image", &json!({})).expect("inserted");

        let listed = list_for_lesson(&conn, &mine).expect("listed");

        let blocks: Vec<Option<i64>> = listed.iter().map(|media| media.block_index).collect();
        assert_eq!(blocks, [Some(1), Some(5)]);
    }

    #[test]
    fn a_block_has_at_most_one_row_of_each_kind() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, lesson) = lesson(&conn);
        let insert = |kind| insert_pending(&conn, &course, &lesson, 0, kind, &json!({}));

        insert("image").expect("first image");
        insert("narration").expect("another kind");

        assert!(matches!(insert("image"), Err(DbError::Sqlite(_))));
    }

    #[test]
    fn the_setters_move_a_row_between_statuses() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, lesson) = lesson(&conn);
        let id = insert_pending(&conn, &course, &lesson, 0, "image", &json!({})).expect("inserted");
        let read = || get(&conn, &id).expect("read");
        let state = || (read().status, read().failure);

        set_failed(&conn, &id, Some("no_match")).expect("failed");
        assert_eq!(state(), ("failed".to_owned(), Some("no_match".to_owned())));

        set_pending(&conn, &id).expect("pending");
        assert_eq!(state(), ("pending".to_owned(), None));

        set_failed(&conn, &id, None).expect("failed without a reason");
        assert_eq!(state(), ("failed".to_owned(), None));

        set_failed(&conn, &id, Some("network")).expect("failed");
        set_ready(
            &conn,
            &id,
            "media/c/abc.png",
            "abc",
            "image/png",
            Some("https://example.org/a.png"),
            Some("wikimedia"),
            Some("CC BY 4.0"),
            Some("A. Author"),
        )
        .expect("ready");
        let media = read();
        assert_eq!(state(), ("ready".to_owned(), None));
        assert_eq!(media.local_path.as_deref(), Some("media/c/abc.png"));
        assert_eq!(media.sha256.as_deref(), Some("abc"));
        assert_eq!(media.mime.as_deref(), Some("image/png"));
        assert_eq!(media.remote_url.as_deref(), Some("https://example.org/a.png"));
        assert_eq!(media.source.as_deref(), Some("wikimedia"));
        assert_eq!(media.license.as_deref(), Some("CC BY 4.0"));
        assert_eq!(media.attribution.as_deref(), Some("A. Author"));
    }

    #[test]
    fn an_unknown_failure_reason_is_rejected_and_a_missing_row_is_not_found() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, lesson) = lesson(&conn);
        let id = insert_pending(&conn, &course, &lesson, 0, "image", &json!({})).expect("inserted");

        assert!(matches!(set_failed(&conn, &id, Some("bored")), Err(DbError::Sqlite(_))));
        for result in [
            get(&conn, "gone").map(drop),
            set_pending(&conn, "gone"),
            set_failed(&conn, "gone", None),
            set_ready(&conn, "gone", "p", "s", "m", None, None, None, None),
        ] {
            assert!(matches!(result, Err(DbError::NotFound(missing)) if missing == "gone"));
        }
    }

    #[test]
    fn only_pending_rows_of_the_kind_become_stale() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, lesson) = lesson(&conn);
        let insert = |block, kind| insert_pending(&conn, &course, &lesson, block, kind, &json!({})).expect("inserted");
        let pending = insert(0, "image");
        let no_match = insert(1, "image");
        set_failed(&conn, &no_match, Some("no_match")).expect("failed");
        let ready = insert(2, "image");
        set_ready(&conn, &ready, "p", "s", "m", None, None, None, None).expect("ready");
        let narration = insert(0, "narration");

        fail_stale_pending(&conn, "image").expect("swept");

        let state = |id: &str| {
            let media = get(&conn, id).expect("read");
            (media.status, media.failure)
        };
        let is = |status: &str, failure: Option<&str>| (status.to_owned(), failure.map(str::to_owned));
        assert_eq!(state(&pending), is("failed", Some("network")));
        assert_eq!(state(&no_match), is("failed", Some("no_match")));
        assert_eq!(state(&ready), is("ready", None));
        assert_eq!(state(&narration), is("pending", None));
    }

    #[test]
    fn deleting_a_lesson_or_its_course_removes_its_media_rows() {
        let dir = TempDir::new();
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (first_course, first) = lesson(&conn);
        let (second_course, second) = lesson(&conn);
        let a = insert_pending(&conn, &first_course, &first, 0, "image", &json!({})).expect("a");
        let b = insert_pending(&conn, &second_course, &second, 0, "image", &json!({})).expect("b");

        conn.execute("DELETE FROM lessons WHERE id = ?1", [&first])
            .expect("deleted");

        assert!(matches!(get(&conn, &a), Err(DbError::NotFound(_))));
        assert!(get(&conn, &b).is_ok());

        delete_course(&conn, &dir.0, &second_course).expect("deleted");

        assert!(matches!(get(&conn, &b), Err(DbError::NotFound(_))));
    }

    #[test]
    fn the_lessons_with_a_pending_row_of_a_kind_are_listed_once() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        let (course, first) = lesson(&conn);
        let (other_course, second) = lesson(&conn);
        for block in [0, 1] {
            insert_pending(&conn, &course, &first, block, "narration", &json!({})).expect("inserted");
        }
        insert_pending(&conn, &course, &first, 2, "image", &json!({})).expect("inserted");
        let done = insert_pending(&conn, &other_course, &second, 0, "narration", &json!({})).expect("inserted");
        set_failed(&conn, &done, None).expect("failed");

        assert_eq!(lessons_with_pending(&conn, "narration").expect("listed"), [first]);
        assert!(lessons_with_pending(&conn, "audio").expect("listed").is_empty());
    }
}
