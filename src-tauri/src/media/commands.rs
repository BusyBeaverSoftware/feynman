//! The media commands the front end can call, wrapped by `src/ipc/media.ts`.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tauri::ipc::Response;
use tauri_plugin_dialog::DialogExt;

use super::narrate::NarrationQueue;
use super::store;
use crate::db::commands::with_conn;
use crate::db::repo_activities;
use crate::db::repo_media::{self, Media};
use crate::db::{Db, DbError};

/// Finds and stores the file of a `pending` media row. It must return at once: the work belongs
/// in the background.
pub trait MediaResolver: Send + Sync {
    fn resolve(&self, media_id: &str);
}

/// Tauri managed state: what `retry_media` hands a row to.
pub struct Resolver(pub Arc<dyn MediaResolver>);

/// The file of a `ready` row.
fn ready_bytes(db: &Db, media_id: &str) -> Result<Vec<u8>, DbError> {
    // The lock is released before the file is read.
    let media = repo_media::get(&*db.conn()?, media_id)?;
    let local_path = media
        .local_path
        .filter(|_| media.status == "ready")
        .ok_or_else(|| DbError::Invalid(format!("media {media_id} is not ready")))?;
    store::read(db.data_dir(), &media.course_id, &local_path)
}

// PLACEHOLDER: the spec sets no limit (DECISIONS.md, #42c)
const MAX_ATTACHMENT_BYTES: u64 = 100 * 1024 * 1024;
/// The spec's 200 KB, taken as 200 × 1024 bytes: the most that is sent to the grader as text.
const MAX_TEXT_BYTES: usize = 200 * 1024;

/// What the webview learns of an attached file: never its path.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Attached {
    pub media_id: String,
    pub name: String,
}

/// The file name's extension, lower-cased, if it is 1-10 ASCII alphanumerics; else `bin`.
fn extension_of(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .filter(|ext| (1..=10).contains(&ext.len()) && ext.bytes().all(|byte| byte.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "bin".to_owned())
}

/// Copies the file at `path` into the course of `activity_id` and records it as a `file` row.
fn attach_file(db: &Db, activity_id: &str, path: &Path) -> Result<Attached, DbError> {
    // The lock is released before the file is read.
    let course_id = repo_activities::course_id_of(&*db.conn()?, activity_id)?;
    if std::fs::metadata(path)?.len() > MAX_ATTACHMENT_BYTES {
        return Err(DbError::Invalid(format!(
            "the file is larger than the limit of {} MB",
            MAX_ATTACHMENT_BYTES / (1024 * 1024)
        )));
    }
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .ok_or_else(|| DbError::Invalid("the path has no file name".to_owned()))?;
    let bytes = std::fs::read(path)?;
    let stored = store::store(db.data_dir(), &course_id, &bytes, &extension_of(path))?;
    let media_id = repo_media::insert_ready_file(&*db.conn()?, &course_id, &name, &stored, None)?;
    Ok(Attached { media_id, name })
}

/// The text of a file: `None` above 200 KB or when it is not UTF-8.
fn text_if_readable(bytes: Vec<u8>) -> Option<String> {
    if bytes.len() > MAX_TEXT_BYTES {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn retry(db: &Db, resolver: &dyn MediaResolver, media_id: &str) -> Result<(), String> {
    // The lock is released before the resolver runs, which will want it.
    with_conn(db, |conn| repo_media::set_pending(conn, media_id))?;
    resolver.resolve(media_id);
    Ok(())
}

// `async` runs these off the main thread, so disk access never stalls the window.

#[tauri::command(async)]
pub fn list_lesson_media(db: tauri::State<'_, Db>, lesson_id: String) -> Result<Vec<Media>, String> {
    with_conn(&db, |conn| repo_media::list_for_lesson(conn, &lesson_id))
}

/// The bytes themselves, which reach the webview as an `ArrayBuffer` (DEC-42).
#[tauri::command(async)]
pub fn read_media(db: tauri::State<'_, Db>, media_id: String) -> Result<Response, String> {
    ready_bytes(&db, &media_id)
        .map(Response::new)
        .map_err(|error| error.to_string())
}

/// The text of a ready media row, for the grader: `None` if it is too large or not UTF-8.
#[tauri::command(async)]
pub fn read_media_text(db: tauri::State<'_, Db>, media_id: String) -> Result<Option<String>, String> {
    ready_bytes(&db, &media_id)
        .map(text_if_readable)
        .map_err(|error| error.to_string())
}

/// Asks the learner for a file (a dialog opened here, so no path crosses IPC) and attaches it to
/// the activity's course. `None` when the dialog is cancelled.
#[tauri::command(async)]
pub async fn attach_project_file(
    app: tauri::AppHandle,
    db: tauri::State<'_, Db>,
    activity_id: String,
) -> Result<Option<Attached>, String> {
    // The callback must not block: it hands the pick to this task.
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_file(move |picked| {
        let _ = sender.send(picked);
    });
    let Some(picked) = receiver
        .await
        .map_err(|_| "the file dialog closed unexpectedly".to_owned())?
    else {
        return Ok(None);
    };
    let path: PathBuf = picked.into_path().map_err(|error| error.to_string())?;
    attach_file(&db, &activity_id, &path)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn retry_media(
    db: tauri::State<'_, Db>,
    resolver: tauri::State<'_, Resolver>,
    media_id: String,
) -> Result<(), String> {
    retry(&db, &*resolver.0, &media_id)
}

/// Queues a lesson's `pending` narration rows, which stay `pending` with `tts.autoNarrate` off
/// until this is called. Returns at once.
#[tauri::command(async)]
pub fn narrate_lesson(queue: tauri::State<'_, NarrationQueue>, lesson_id: String) {
    queue.enqueue_lesson(&lesson_id);
}

#[cfg(test)]
mod tests {
    use std::sync::{mpsc, Mutex};
    use std::time::Duration;

    use serde_json::json;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer};

    use super::*;
    use crate::ai::recorded::RecordedClient;
    use crate::db::repo_media::tests::lesson;
    use crate::db::test_support::TempDir;
    use crate::media::imagegen::FakeGenerator;
    use crate::media::resolve::{self, ImageResolver};

    /// A database in `dir` with one pending image row: the course id and the row id.
    fn pending(dir: &TempDir) -> (Db, String, String) {
        let db = Db::open_in_memory(&dir.0).expect("database");
        let (course, id) = {
            let conn = db.conn().expect("lock");
            let (course, lesson) = lesson(&conn);
            let id = repo_media::insert_pending(&conn, &course, &lesson, 0, "image", &json!({})).expect("row");
            (course, id)
        };
        (db, course, id)
    }

    fn set_ready(db: &Db, id: &str, local_path: &str) {
        let conn = db.conn().expect("lock");
        repo_media::set_ready(&conn, id, local_path, "s", "image/png", None, None, None, None).expect("ready");
    }

    #[test]
    fn the_bytes_of_a_ready_row_are_returned() {
        let dir = TempDir::new();
        let (db, course, id) = pending(&dir);
        let stored = store::store(&dir.0, &course, b"png", "png").expect("stored");
        set_ready(&db, &id, &stored.local_path);

        assert_eq!(ready_bytes(&db, &id).expect("bytes"), b"png");
    }

    /// A course with one activity, and a file of `bytes` named `name` beside it, not under `media/`.
    fn project(dir: &TempDir, name: &str, bytes: &[u8]) -> (Db, String, String, PathBuf) {
        let db = Db::open_in_memory(&dir.0).expect("database");
        let (course, activity) = {
            let conn = db.conn().expect("lock");
            let (course, lesson) = lesson(&conn);
            let activity = repo_activities::insert_activity(&conn, &lesson, "p", "project", 1, &json!({}), None, 0)
                .expect("activity")
                .id;
            (course, activity)
        };
        let source = dir.0.join("source");
        std::fs::create_dir_all(&source).expect("source directory");
        let path = source.join(name);
        std::fs::write(&path, bytes).expect("source file");
        (db, course, activity, path)
    }

    #[test]
    fn an_attached_file_is_stored_and_recorded_as_a_ready_file_row() {
        let dir = TempDir::new();
        let (db, course, activity, path) = project(&dir, "Notes.TXT", b"hello");

        let attached = attach_file(&db, &activity, &path).expect("attached");

        assert_eq!(attached.name, "Notes.TXT");
        let media = repo_media::get(&db.conn().expect("lock"), &attached.media_id).expect("row");
        assert_eq!((media.kind.as_str(), media.status.as_str()), ("file", "ready"));
        assert_eq!((media.course_id.as_str(), media.lesson_id), (course.as_str(), None));
        assert_eq!(media.request_json, json!({"name": "Notes.TXT"}));
        let local_path = media.local_path.expect("path");
        assert!(local_path.starts_with(&format!("media/{course}/")) && local_path.ends_with(".txt"));
        assert_eq!(ready_bytes(&db, &attached.media_id).expect("bytes"), b"hello");
        assert_eq!(
            serde_json::to_value(&attached).expect("json"),
            json!({"mediaId": attached.media_id, "name": "Notes.TXT"})
        );
    }

    #[test]
    fn a_file_over_the_limit_is_refused_and_nothing_is_written() {
        let dir = TempDir::new();
        let (db, _, activity, path) = project(&dir, "big.bin", b"");
        let file = std::fs::OpenOptions::new().write(true).open(&path).expect("open");
        file.set_len(MAX_ATTACHMENT_BYTES + 1).expect("sparse file");

        let error = attach_file(&db, &activity, &path).expect_err("refused");

        assert!(error.to_string().contains("100 MB"), "{error}");
        assert!(!dir.0.join("media").exists());
        let count: i64 = db
            .conn()
            .expect("lock")
            .query_row("SELECT COUNT(*) FROM media", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 0);
    }

    #[test]
    fn odd_extensions_become_bin() {
        for (name, ext) in [
            ("a.PNG", "png"),
            ("noext", "bin"),
            ("a.tar.gz", "gz"),
            ("a.", "bin"),
            ("a.waytoolongext", "bin"),
            ("a.t-x", "bin"),
            ("a.é", "bin"),
        ] {
            assert_eq!(extension_of(Path::new(name)), ext, "{name}");
        }
    }

    #[test]
    fn a_missing_activity_or_file_is_an_error() {
        let dir = TempDir::new();
        let (db, _, activity, path) = project(&dir, "a.txt", b"x");

        assert!(matches!(attach_file(&db, "gone", &path), Err(DbError::NotFound(_))));
        assert!(attach_file(&db, &activity, &dir.0.join("missing.txt")).is_err());
    }

    #[test]
    fn text_is_readable_up_to_200_kb_of_utf8() {
        assert_eq!(
            text_if_readable(vec![b'a'; 204_800]).map(|text| text.len()),
            Some(204_800)
        );
        assert_eq!(text_if_readable(vec![b'a'; 204_801]), None);
        assert_eq!(text_if_readable(vec![0xff, 0xfe]), None);
        assert_eq!(text_if_readable("héllo".as_bytes().to_vec()).as_deref(), Some("héllo"));
    }

    #[test]
    fn a_row_that_is_not_ready_is_refused() {
        let dir = TempDir::new();
        let (db, course, id) = pending(&dir);
        let stored = store::store(&dir.0, &course, b"png", "png").expect("stored");
        let refused = || matches!(ready_bytes(&db, &id), Err(DbError::Invalid(_)));

        assert!(refused(), "pending without a file");
        set_ready(&db, &id, &stored.local_path);
        repo_media::set_failed(&db.conn().expect("lock"), &id, None).expect("failed");
        assert!(refused(), "failed with a file");
        repo_media::set_pending(&db.conn().expect("lock"), &id).expect("pending");
        assert!(refused(), "pending with a file");
    }

    #[test]
    fn a_ready_row_pointing_outside_its_course_is_refused() {
        let dir = TempDir::new();
        let (db, course, id) = pending(&dir);
        store::store(&dir.0, &course, b"png", "png").expect("the course directory");
        std::fs::write(dir.0.join("secret.txt"), b"secret").expect("written");
        set_ready(&db, &id, &format!("media/{course}/../../secret.txt"));

        assert!(matches!(ready_bytes(&db, &id), Err(DbError::Invalid(_))));
    }

    /// Records each row it is given, with the status the row had by then.
    struct Recording<'a>(&'a Db, Mutex<Vec<(String, String)>>);

    impl MediaResolver for Recording<'_> {
        fn resolve(&self, media_id: &str) {
            let conn = self.0.conn().expect("the lock is free");
            let status = repo_media::get(&conn, media_id).expect("row").status;
            self.1.lock().expect("lock").push((media_id.to_owned(), status));
        }
    }

    #[test]
    fn a_retry_makes_the_row_pending_and_then_calls_the_resolver() {
        let dir = TempDir::new();
        let (db, _, id) = pending(&dir);
        repo_media::set_failed(&db.conn().expect("lock"), &id, Some("network")).expect("failed");
        let resolver = Recording(&db, Mutex::default());

        retry(&db, &resolver, &id).expect("retried");
        assert!(retry(&db, &resolver, "gone").is_err());

        assert_eq!(*resolver.1.lock().expect("lock"), [(id, "pending".to_owned())]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_retry_of_an_image_row_resolves_it_again() {
        let server = MockServer::start().await;
        for (at, response) in [
            ("/w/api.php", resolve::tests::commons(&server, 1)),
            ("/v1/images/", resolve::tests::image(b"{}", "application/json")),
            ("/thumb/0", resolve::tests::image(resolve::tests::PNG, "image/png")),
        ] {
            Mock::given(method("GET"))
                .and(path(at))
                .respond_with(response)
                .mount(&server)
                .await;
        }
        let dir = TempDir::new();
        let (db, course, _) = pending(&dir);
        let request = json!({"query": "red fox", "alt": "A red fox"});
        let id = {
            let conn = db.conn().expect("lock");
            let (_, lesson) = lesson(&conn);
            let id = repo_media::insert_pending(&conn, &course, &lesson, 0, "image", &request).expect("row");
            repo_media::set_failed(&conn, &id, Some("no_match")).expect("failed");
            id
        };
        let (sender, updates) = mpsc::channel();
        let resolver = ImageResolver {
            db: db.clone(),
            ai: Arc::new(RecordedClient::new([resolve::tests::answer(&json!(0))])),
            http: resolve::tests::http(&server),
            imagegen: Arc::new(FakeGenerator::unconfigured()),
            emit: Arc::new(move |update| sender.send(update).expect("received")),
        };

        retry(&db, &resolver, &id).expect("retried");

        let update = updates.recv_timeout(Duration::from_secs(10)).expect("an update");
        assert_eq!((update.media_id, update.media.status.as_str()), (id, "ready"));
    }
}
