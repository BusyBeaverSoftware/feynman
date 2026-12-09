//! Turns a lesson's `pending` narration rows into `.ogg` files, one at a time, in the background.
//!
//! One worker takes lesson ids from a queue, so only one Piper process runs at once. The database
//! lock is held only between awaits, never across one.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use tokio::sync::mpsc;

use super::commands::MediaResolver;
use super::piper::{locate_piper, PiperEngine, SpeechEngine, TtsError};
use super::{store, tts, voice};
use crate::db::commands::with_conn;
use crate::db::repo_media::{self, Media};
use crate::db::{Db, DbError};

const KIND: &str = "narration";
const EVENT: &str = "media://updated";

/// Makes the engine that speaks with a voice's model.
pub trait EngineFactory: Send + Sync {
    fn engine(&self, voice_onnx: &Path) -> Result<Box<dyn SpeechEngine>, TtsError>;
}

/// Piper from the resource directory. Piper may be missing: the app still starts, and each row
/// fails when it is processed.
pub struct PiperFactory(pub Option<PathBuf>);

impl PiperFactory {
    pub fn locate(resource_dir: Option<&Path>) -> Self {
        Self(resource_dir.and_then(|dir| locate_piper(dir).ok()))
    }
}

impl EngineFactory for PiperFactory {
    fn engine(&self, voice_onnx: &Path) -> Result<Box<dyn SpeechEngine>, TtsError> {
        let dir = self.0.clone().ok_or(TtsError::EngineMissing)?;
        Ok(Box::new(PiperEngine {
            dir,
            voice_onnx: voice_onnx.to_owned(),
        }))
    }
}

/// What a row failed with: `network` for a voice that could not be downloaded, none otherwise.
fn failure_of(error: &TtsError) -> Option<&'static str> {
    matches!(error, TtsError::Network(_) | TtsError::Checksum(_)).then_some("network")
}

/// Everything the worker needs.
pub struct Narrator {
    pub db: Db,
    pub engines: Arc<dyn EngineFactory>,
    /// Where voices are downloaded from: [`voice::VOICES_URL`] outside tests.
    pub voices_url: String,
    /// Told about each row that changed (`media://updated`).
    pub emit: Arc<dyn Fn(&Media) + Send + Sync>,
}

impl Narrator {
    /// The name of the event `emit` reports on.
    pub const EVENT: &'static str = EVENT;

    /// Speaks every `pending` narration row of the lesson, in block order. A row that fails is
    /// marked and the next one is tried.
    pub async fn narrate_lesson(&self, lesson_id: &str) {
        let rows = with_conn(&self.db, |conn| repo_media::list_for_lesson(conn, lesson_id));
        let rows = match rows {
            Ok(rows) => rows,
            Err(error) => return eprintln!("feynman: could not list the media of lesson {lesson_id}: {error}"),
        };
        for row in rows.iter().filter(|row| row.kind == KIND) {
            // Another pass over this lesson may have done the row, or a delete removed it, since the
            // list was read.
            let current = with_conn(&self.db, |conn| repo_media::get(conn, &row.id));
            if !matches!(&current, Ok(media) if media.status == "pending") {
                continue;
            }
            let outcome = self.speak(row).await;
            if let Err(error) = self.record(&row.id, outcome) {
                eprintln!("feynman: could not record the narration {}: {error}", row.id);
            }
        }
    }

    /// Writes the outcome of one row and reports the row.
    fn record(&self, id: &str, outcome: Result<store::Stored, Option<&'static str>>) -> Result<(), String> {
        let media = with_conn(&self.db, |conn| {
            match outcome {
                Ok(stored) => repo_media::set_ready(
                    conn,
                    id,
                    &stored.local_path,
                    &stored.sha256,
                    "audio/ogg",
                    None,
                    Some("piper"),
                    None,
                    None,
                )?,
                Err(failure) => repo_media::set_failed(conn, id, failure)?,
            }
            repo_media::get(conn, id)
        })?;
        (self.emit)(&media);
        Ok(())
    }

    /// The row's audio, stored. The error is the row's `failure`.
    async fn speak(&self, row: &Media) -> Result<store::Stored, Option<&'static str>> {
        let fail = |what: &str, error: &dyn std::fmt::Display| {
            eprintln!("feynman: narration {} {what}: {error}", row.id);
        };
        let (Some(text), Some(voice_name)) = (row.request_json["text"].as_str(), row.request_json["voice"].as_str())
        else {
            fail("has no text or voice", &row.request_json);
            return Err(None);
        };
        let http = voice::http_client().map_err(|error| {
            fail("could not build the voice client", &error);
            failure_of(&error)
        })?;
        let runtimes = self.db.data_dir().join("runtimes");
        let model = voice::ensure_voice(&http, &self.voices_url, &runtimes, voice_name)
            .await
            .map_err(|error| {
                fail("could not get its voice", &error);
                failure_of(&error)
            })?;
        let engine = self.engines.engine(&model).map_err(|error| {
            fail("has no engine", &error);
            failure_of(&error)
        })?;
        let file = tts::synthesize(&*engine, text).await.map_err(|error| {
            fail("could not be spoken", &error);
            failure_of(&error)
        })?;
        store::store(self.db.data_dir(), &row.course_id, &file, "ogg").map_err(|error: DbError| {
            fail("could not be stored", &error);
            None
        })
    }
}

/// Lesson ids waiting for the worker. Tauri managed state; clones share the worker.
#[derive(Clone)]
pub struct NarrationQueue(mpsc::UnboundedSender<String>);

impl NarrationQueue {
    /// Starts the worker.
    pub fn start(narrator: Narrator) -> Self {
        let (sender, mut receiver) = mpsc::unbounded_channel::<String>();
        tauri::async_runtime::spawn(async move {
            while let Some(lesson_id) = receiver.recv().await {
                narrator.narrate_lesson(&lesson_id).await;
            }
        });
        Self(sender)
    }

    /// Queues the lesson's `pending` narration rows. Returns at once.
    pub fn enqueue_lesson(&self, lesson_id: &str) {
        if self.0.send(lesson_id.to_owned()).is_err() {
            eprintln!("feynman: the narration worker has stopped; lesson {lesson_id} was not queued");
        }
    }

    /// Queues the lessons that were left with `pending` narration, as at startup: narration needs
    /// no network once its voice is downloaded, so these are not failed like image rows.
    pub fn enqueue_pending(&self, db: &Db) -> Result<(), DbError> {
        let lessons = repo_media::lessons_with_pending(&*db.conn()?, KIND)?;
        for lesson_id in lessons {
            self.enqueue_lesson(&lesson_id);
        }
        Ok(())
    }
}

/// Sends a narration row to the queue, a video row to `video` and anything else to `other`.
pub struct KindResolver {
    pub db: Db,
    pub queue: NarrationQueue,
    pub video: Arc<dyn MediaResolver>,
    pub other: Arc<dyn MediaResolver>,
}

impl MediaResolver for KindResolver {
    fn resolve(&self, media_id: &str) {
        match with_conn(&self.db, |conn| repo_media::get(conn, media_id)) {
            Ok(media) if media.kind == KIND => {
                if let Some(lesson_id) = media.lesson_id {
                    self.queue.enqueue_lesson(&lesson_id);
                }
            }
            Ok(media) if media.kind == "video" => self.video.resolve(media_id),
            Ok(_) => self.other.resolve(media_id),
            Err(error) => eprintln!("feynman: could not read media {media_id}: {error}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;
    use std::time::Duration;

    use serde_json::json;

    use super::*;
    use crate::ai::BoxFuture;
    use crate::db::repo_media::tests::lesson;
    use crate::db::test_support::TempDir;
    use crate::media::piper::Pcm;

    const VOICE: &str = "en_US-lessac-medium";

    /// Half a second of silence for any text but "boom", which fails.
    struct Fake;

    impl SpeechEngine for Fake {
        fn synth<'a>(&'a self, text: &'a str) -> BoxFuture<'a, Result<Pcm, TtsError>> {
            Box::pin(async move {
                if text == "boom" {
                    return Err(TtsError::Engine("boom".to_owned()));
                }
                Ok(Pcm {
                    rate: 22_050,
                    samples: vec![0; 11_025],
                })
            })
        }
    }

    struct FakeFactory;

    impl EngineFactory for FakeFactory {
        fn engine(&self, _: &Path) -> Result<Box<dyn SpeechEngine>, TtsError> {
            Ok(Box::new(Fake))
        }
    }

    struct Setup {
        dir: TempDir,
        db: Db,
        course: String,
        lesson: String,
        emitted: Arc<Mutex<Vec<Media>>>,
    }

    impl Setup {
        /// A lesson with one narration row per text, and the default voice already downloaded.
        fn new(texts: &[&str]) -> Self {
            let dir = TempDir::new();
            let db = Db::open_in_memory(&dir.0).expect("database");
            let (course, lesson) = lesson(&db.conn().expect("lock"));
            for (index, text) in (0..).zip(texts) {
                let request = json!({ "text": text, "voice": VOICE });
                let conn = db.conn().expect("lock");
                repo_media::insert_pending(&conn, &course, &lesson, index, KIND, &request).expect("row");
            }
            let voices = dir.0.join("runtimes/piper");
            std::fs::create_dir_all(&voices).expect("directory");
            for name in [format!("{VOICE}.onnx"), format!("{VOICE}.onnx.json")] {
                std::fs::write(voices.join(name), b"voice").expect("voice file");
            }
            Self {
                dir,
                db,
                course,
                lesson,
                emitted: Arc::default(),
            }
        }

        fn narrator(&self, voices_url: &str) -> Narrator {
            let emitted = Arc::clone(&self.emitted);
            Narrator {
                db: self.db.clone(),
                engines: Arc::new(FakeFactory),
                voices_url: voices_url.to_owned(),
                emit: Arc::new(move |media| emitted.lock().expect("lock").push(media.clone())),
            }
        }

        fn rows(&self) -> Vec<Media> {
            repo_media::list_for_lesson(&self.db.conn().expect("lock"), &self.lesson).expect("rows")
        }
    }

    #[tokio::test]
    async fn every_pending_row_becomes_a_ready_ogg_file_and_is_reported() {
        let setup = Setup::new(&["one", "two"]);

        setup
            .narrator("http://unused.invalid")
            .narrate_lesson(&setup.lesson)
            .await;

        let rows = setup.rows();
        assert_eq!(rows.len(), 2);
        for row in &rows {
            assert_eq!(row.status, "ready");
            assert_eq!(row.mime.as_deref(), Some("audio/ogg"));
            assert_eq!(row.source.as_deref(), Some("piper"));
            assert_eq!(row.failure, None);
            let path = row.local_path.as_deref().expect("a file");
            assert_eq!(
                path,
                format!("media/{}/{}.ogg", setup.course, row.sha256.as_deref().expect("hash"))
            );
            assert!(std::fs::read(setup.dir.0.join(path))
                .expect("file")
                .starts_with(b"OggS"));
        }
        let emitted = setup.emitted.lock().expect("lock");
        assert_eq!(*emitted, rows, "one update per row, in block order");
    }

    #[tokio::test]
    async fn an_engine_error_fails_that_row_without_a_reason_and_the_next_row_is_still_spoken() {
        let setup = Setup::new(&["boom", "fine"]);

        setup
            .narrator("http://unused.invalid")
            .narrate_lesson(&setup.lesson)
            .await;

        let rows = setup.rows();
        assert_eq!((rows[0].status.as_str(), rows[0].failure.as_deref()), ("failed", None));
        assert_eq!(rows[1].status, "ready");
    }

    #[tokio::test]
    async fn a_voice_that_cannot_be_downloaded_fails_the_row_as_network() {
        let setup = Setup::new(&["one"]);
        std::fs::remove_file(setup.dir.0.join(format!("runtimes/piper/{VOICE}.onnx"))).expect("removed");

        // Nothing listens on port 1.
        setup.narrator("http://127.0.0.1:1").narrate_lesson(&setup.lesson).await;

        let row = &setup.rows()[0];
        assert_eq!(
            (row.status.as_str(), row.failure.as_deref()),
            ("failed", Some("network"))
        );
    }

    #[tokio::test]
    async fn a_missing_engine_fails_the_row_without_a_reason() {
        let setup = Setup::new(&["one"]);
        let narrator = Narrator {
            engines: Arc::new(PiperFactory(None)),
            ..setup.narrator("http://unused.invalid")
        };

        narrator.narrate_lesson(&setup.lesson).await;

        let row = &setup.rows()[0];
        assert_eq!((row.status.as_str(), row.failure.as_deref()), ("failed", None));
    }

    #[tokio::test]
    async fn rows_that_are_not_pending_are_left_alone() {
        let setup = Setup::new(&["one"]);
        let id = setup.rows()[0].id.clone();
        repo_media::set_failed(&setup.db.conn().expect("lock"), &id, None).expect("failed");

        setup
            .narrator("http://unused.invalid")
            .narrate_lesson(&setup.lesson)
            .await;

        assert_eq!(setup.rows()[0].status, "failed");
        assert!(setup.emitted.lock().expect("lock").is_empty());
    }

    async fn all_settled(setup: &Setup) {
        for _ in 0..200 {
            if setup
                .rows()
                .iter()
                .all(|row| row.kind != KIND || row.status != "pending")
            {
                return;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("the queue did not finish");
    }

    #[tokio::test]
    async fn the_queue_speaks_an_enqueued_lesson_and_startup_requeues_pending_ones() {
        let setup = Setup::new(&["one"]);
        let queue = NarrationQueue::start(setup.narrator("http://unused.invalid"));

        queue.enqueue_pending(&setup.db).expect("queued");
        all_settled(&setup).await;
        assert_eq!(setup.rows()[0].status, "ready");

        let id = setup.rows()[0].id.clone();
        repo_media::set_pending(&setup.db.conn().expect("lock"), &id).expect("pending");
        queue.enqueue_lesson(&setup.lesson);
        all_settled(&setup).await;
        assert_eq!(setup.rows()[0].status, "ready");
    }

    /// Records what it is given.
    #[derive(Default)]
    struct Other(Mutex<Vec<String>>);

    impl MediaResolver for Other {
        fn resolve(&self, media_id: &str) {
            self.0.lock().expect("lock").push(media_id.to_owned());
        }
    }

    #[tokio::test]
    async fn a_retry_goes_to_the_resolver_of_the_rows_kind() {
        let setup = Setup::new(&["one"]);
        let narration = setup.rows()[0].id.clone();
        let image = repo_media::insert_pending(
            &setup.db.conn().expect("lock"),
            &setup.course,
            &setup.lesson,
            5,
            "image",
            &json!({}),
        )
        .expect("image");
        let video = repo_media::insert_pending(
            &setup.db.conn().expect("lock"),
            &setup.course,
            &setup.lesson,
            6,
            "video",
            &json!({}),
        )
        .expect("video");
        let other = Arc::new(Other::default());
        let videos = Arc::new(Other::default());
        let resolver = KindResolver {
            db: setup.db.clone(),
            queue: NarrationQueue::start(setup.narrator("http://unused.invalid")),
            video: Arc::clone(&videos) as Arc<dyn MediaResolver>,
            other: Arc::clone(&other) as Arc<dyn MediaResolver>,
        };

        resolver.resolve(&image);
        resolver.resolve(&video);
        resolver.resolve(&narration);
        all_settled(&setup).await;

        assert_eq!(*other.0.lock().expect("lock"), [image]);
        assert_eq!(*videos.0.lock().expect("lock"), [video]);
        let rows = setup.rows();
        assert_eq!(rows[0].status, "ready");
    }
}
