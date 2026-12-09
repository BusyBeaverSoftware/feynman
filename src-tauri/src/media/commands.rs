//! The media commands the front end can call, wrapped by `src/ipc/media.ts`.

use std::sync::Arc;

use tauri::ipc::Response;

use super::narrate::NarrationQueue;
use super::store;
use crate::db::commands::with_conn;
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
            emit: Arc::new(move |update| sender.send(update).expect("received")),
        };

        retry(&db, &resolver, &id).expect("retried");

        let update = updates.recv_timeout(Duration::from_secs(10)).expect("an update");
        assert_eq!((update.media_id, update.media.status.as_str()), (id, "ready"));
    }
}
