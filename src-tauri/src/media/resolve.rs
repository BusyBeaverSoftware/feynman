//! Turns a `pending` image row into a stored file (spec: Platform & Stack » Media pipeline):
//! search, download the thumbnails, let the grader pick one, store it. Only the media row changes:
//! a lesson and its course stay as they are however this ends.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use super::commands::MediaResolver;
use super::http::MediaHttp;
use super::{search, store, verify, Candidate};
use crate::ai::{base64, AiClient, ImageInput, Role};
use crate::db::commands::with_conn;
use crate::db::repo_media::{self, Media};
use crate::db::{Db, DbError};
use crate::settings;

const EVENT: &str = "media://updated";
/// The most the API accepts for one image (DECISIONS.md #24).
const MAX_IMAGE_BYTES: usize = 5 * 1024 * 1024;

/// The payload of `media://updated`: the row, with its id also under `mediaId`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaUpdated {
    pub media_id: String,
    #[serde(flatten)]
    pub media: Media,
}

pub type Emit<'a> = dyn Fn(MediaUpdated) + Send + Sync + 'a;

/// Sends each update to the webview.
pub fn emitter(app: AppHandle) -> impl Fn(MediaUpdated) + Send + Sync {
    move |update| {
        if let Err(error) = app.emit(EVENT, update) {
            eprintln!("feynman: could not emit {EVENT}: {error}");
        }
    }
}

/// Why a row ends up `failed`.
#[derive(Debug)]
enum Failure {
    /// The search worked and nothing in it fits.
    NoMatch,
    /// Something went wrong on the way, so another try may work.
    Error(String),
}

impl Failure {
    fn error(error: impl ToString) -> Self {
        Self::Error(error.to_string())
    }

    /// The value of the `failure` column.
    fn code(&self) -> &'static str {
        match self {
            Self::NoMatch => "no_match",
            Self::Error(_) => "network",
        }
    }

    fn reason(&self) -> &str {
        match self {
            Self::NoMatch => "no image matches",
            Self::Error(reason) => reason,
        }
    }
}

/// A candidate whose thumbnail was downloaded and is an image the API takes.
struct Thumb {
    candidate: Candidate,
    bytes: Vec<u8>,
    mime: &'static str,
    ext: &'static str,
}

/// The MIME type and file extension that the first bytes of a file say it has.
fn image_type(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    match bytes {
        [0xff, 0xd8, 0xff, ..] => Some(("image/jpeg", "jpg")),
        [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', ..] => Some(("image/png", "png")),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some(("image/gif", "gif")),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some(("image/webp", "webp")),
        _ => None,
    }
}

/// Downloads each candidate's thumbnail once, keeping those that are usable images. When none is
/// and every download failed outright, that is an error rather than a lack of matches.
async fn thumbnails(http: &MediaHttp, candidates: Vec<Candidate>) -> Result<Vec<Thumb>, Failure> {
    let count = candidates.len();
    let mut thumbs = Vec::new();
    let mut errors = Vec::new();
    for candidate in candidates {
        let download = match http.get_bytes(&candidate.thumb_url, MAX_IMAGE_BYTES).await {
            Ok(Some(download)) => download,
            Ok(None) => continue,
            Err(error) => {
                errors.push(error);
                continue;
            }
        };
        let declared = download.content_type.split(';').next().unwrap_or_default().trim();
        // The header and the bytes must agree on one of the four types.
        let Some((mime, ext)) = image_type(&download.bytes).filter(|(mime, _)| declared.eq_ignore_ascii_case(mime))
        else {
            continue;
        };
        thumbs.push(Thumb {
            candidate,
            bytes: download.bytes,
            mime,
            ext,
        });
    }
    match errors.pop() {
        Some(error) if errors.len() + 1 == count => Err(Failure::error(error)),
        _ if thumbs.is_empty() => Err(Failure::NoMatch),
        _ => Ok(thumbs),
    }
}

/// The thumbnail that the grader picks for the row's request.
async fn choose(db: &Db, ai: &dyn AiClient, http: &MediaHttp, media: &Media) -> Result<Thumb, Failure> {
    let field = |name: &str| {
        media.request_json[name]
            .as_str()
            .ok_or_else(|| Failure::Error(format!("the image request has no \"{name}\"")))
    };
    let (query, alt) = (field("query")?, field("alt")?);
    let candidates = search::candidates(http, query).await.map_err(Failure::error)?;
    let mut thumbs = thumbnails(http, candidates).await?;
    let images = thumbs
        .iter()
        .map(|thumb| ImageInput {
            media_type: thumb.mime.to_owned(),
            base64: base64::encode(&thumb.bytes),
        })
        .collect();
    // The lock is released when this returns, before the call.
    let model = with_conn(db, |conn| settings::model_for(conn, Role::Grader)).map_err(Failure::Error)?;
    let best = verify::pick(ai, &model, alt, query, images)
        .await
        .map_err(Failure::error)?;
    best.map(|index| thumbs.swap_remove(index)).ok_or(Failure::NoMatch)
}

/// Stores the thumbnail and marks the row `ready`.
fn save(db: &Db, media_id: &str, thumb: &Thumb) -> Result<(), DbError> {
    // Locked from the check to the update, so the course cannot be deleted in between and leave a
    // file behind.
    let conn = db.conn()?;
    let media = repo_media::get(&conn, media_id)?;
    let stored = store::store(db.data_dir(), &media.course_id, &thumb.bytes, thumb.ext)?;
    repo_media::set_ready(
        &conn,
        media_id,
        &stored.local_path,
        &stored.sha256,
        thumb.mime,
        Some(&thumb.candidate.page_url),
        Some(thumb.candidate.source),
        Some(&thumb.candidate.license),
        Some(&thumb.candidate.attribution),
    )
}

/// Resolves one image row and reports how it ended. A row of another kind is left alone. A row
/// that is gone, because its course was deleted, is only printed.
pub async fn resolve_image(db: &Db, ai: &dyn AiClient, http: &MediaHttp, media_id: &str, emit: &Emit<'_>) {
    let media = match with_conn(db, |conn| repo_media::get(conn, media_id)) {
        Ok(media) if media.kind == "image" => media,
        Ok(_) => return,
        Err(error) => return eprintln!("feynman: media {media_id} not resolved: {error}"),
    };
    let result = match choose(db, ai, http, &media).await {
        Ok(thumb) => save(db, media_id, &thumb).map_err(Failure::error),
        Err(failure) => Err(failure),
    };
    let updated = with_conn(db, |conn| {
        if let Err(failure) = &result {
            eprintln!("feynman: media {media_id} failed: {}", failure.reason());
            repo_media::set_failed(conn, media_id, Some(failure.code()))?;
        }
        repo_media::get(conn, media_id)
    });
    match updated {
        Ok(media) => emit(MediaUpdated {
            media_id: media.id.clone(),
            media,
        }),
        Err(error) => eprintln!("feynman: media {media_id} not updated: {error}"),
    }
}

/// Resolves a lesson's `pending` image rows one after another.
pub async fn resolve_lesson_images(db: &Db, ai: &dyn AiClient, http: &MediaHttp, lesson_id: &str, emit: &Emit<'_>) {
    let media = match with_conn(db, |conn| repo_media::list_for_lesson(conn, lesson_id)) {
        Ok(media) => media,
        Err(error) => return eprintln!("feynman: media of lesson {lesson_id} not resolved: {error}"),
    };
    let pending = media
        .iter()
        .filter(|media| media.kind == "image" && media.status == "pending");
    for media in pending {
        resolve_image(db, ai, http, &media.id, emit).await;
    }
}

/// The app's [`MediaResolver`]: resolves an image row in the background.
#[derive(Clone)]
pub struct ImageResolver {
    pub db: Db,
    pub ai: Arc<dyn AiClient>,
    pub http: MediaHttp,
    pub emit: Arc<Emit<'static>>,
}

impl MediaResolver for ImageResolver {
    fn resolve(&self, media_id: &str) {
        let resolver = self.clone();
        let media_id = media_id.to_owned();
        tauri::async_runtime::spawn(async move {
            let ImageResolver { db, ai, http, emit } = resolver;
            resolve_image(&db, &*ai, &http, &media_id, &*emit).await;
        });
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::Mutex;

    use serde_json::{json, Value};
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, Request, ResponseTemplate};

    use super::*;
    use crate::ai::recorded::{sse_text_response, RecordedClient};
    use crate::db::repo_media::tests::lesson;
    use crate::db::test_support::TempDir;
    use crate::db::{repo_courses, repo_lessons};

    pub(crate) const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfirst";
    const JPEG: &[u8] = b"\xff\xd8\xffsecond";

    pub(crate) fn answer(best: &Value) -> String {
        sse_text_response(&json!({ "bestIndex": best }).to_string(), "end_turn")
    }

    pub(crate) fn image(bytes: &[u8], content_type: &str) -> ResponseTemplate {
        ResponseTemplate::new(200).set_body_raw(bytes.to_vec(), content_type)
    }

    pub(crate) fn http(server: &MockServer) -> MediaHttp {
        MediaHttp::with_base_urls(server.uri(), server.uri())
    }

    async fn mount(server: &MockServer, at: &str, response: ResponseTemplate) {
        Mock::given(method("GET"))
            .and(path(at))
            .respond_with(response)
            .mount(server)
            .await;
    }

    /// A Commons search response listing the images `/thumb/0` to `/thumb/<count - 1>`.
    pub(crate) fn commons(server: &MockServer, count: usize) -> ResponseTemplate {
        let pages: Vec<Value> = (0..count)
            .map(|n| {
                json!({"index": n + 1, "title": format!("File:{n}.png"), "imageinfo": [{
                    "mime": "image/png",
                    "thumburl": format!("{}/thumb/{n}", server.uri()),
                    "descriptionurl": format!("https://commons.wikimedia.org/wiki/File:{n}.png"),
                    "extmetadata": {
                        "LicenseShortName": {"value": format!("CC BY {n}.0")},
                        "Artist": {"value": format!("Author {n}")},
                    },
                }]})
            })
            .collect();
        ResponseTemplate::new(200).set_body_json(json!({"query": {"pages": pages}}))
    }

    /// Commons finds one image per thumbnail response; Openverse finds nothing.
    async fn serve(thumbs: Vec<ResponseTemplate>) -> MockServer {
        let server = MockServer::start().await;
        mount(&server, "/w/api.php", commons(&server, thumbs.len())).await;
        let nothing = ResponseTemplate::new(200).set_body_json(json!({"results": []}));
        mount(&server, "/v1/images/", nothing).await;
        for (n, thumb) in thumbs.into_iter().enumerate() {
            Mock::given(method("GET"))
                .and(path(format!("/thumb/{n}")))
                .respond_with(thumb)
                .expect(1)
                .mount(&server)
                .await;
        }
        server
    }

    fn request() -> Value {
        json!({"query": "red fox", "alt": "A red fox", "purpose": "factual", "allowGenerated": false})
    }

    /// A ready course and lesson with one pending image row.
    struct Setup {
        dir: TempDir,
        db: Db,
        course_id: String,
        lesson_id: String,
        media_id: String,
    }

    impl Setup {
        fn new() -> Self {
            let dir = TempDir::new();
            let db = Db::open_in_memory(&dir.0).expect("database");
            let (course_id, lesson_id, media_id) = {
                let conn = db.conn().expect("lock");
                let (course, lesson) = lesson(&conn);
                repo_courses::set_course_status(&conn, &course, "ready").expect("course ready");
                repo_lessons::set_lesson_status(&conn, &lesson, "ready").expect("lesson ready");
                let media = repo_media::insert_pending(&conn, &course, &lesson, 1, "image", &request()).expect("row");
                (course, lesson, media)
            };
            Self {
                dir,
                db,
                course_id,
                lesson_id,
                media_id,
            }
        }

        fn media(&self) -> Media {
            repo_media::get(&self.db.conn().expect("lock"), &self.media_id).expect("row")
        }

        /// Resolves the row and returns the events.
        async fn resolve(&self, client: &RecordedClient, server: &MockServer) -> Vec<MediaUpdated> {
            let events = Mutex::new(Vec::new());
            let emit = |update| events.lock().expect("lock").push(update);
            resolve_image(&self.db, client, &http(server), &self.media_id, &emit).await;
            events.into_inner().expect("events")
        }

        fn assert_failed(&self, failure: &str) {
            let media = self.media();
            assert_eq!(
                (media.status.as_str(), media.failure.as_deref()),
                ("failed", Some(failure))
            );
            assert_eq!(media.local_path, None);
            assert!(!self.dir.0.join("media").exists(), "nothing is stored");
            let conn = self.db.conn().expect("lock");
            let course = repo_courses::get_course(&conn, &self.course_id).expect("course");
            let lesson = repo_lessons::get_lesson(&conn, &self.lesson_id).expect("lesson");
            assert_eq!((course.status.as_str(), lesson.status.as_str()), ("ready", "ready"));
        }
    }

    #[tokio::test]
    async fn the_picked_thumbnail_is_stored_with_its_licence_and_reported() {
        let server = serve(vec![image(PNG, "image/png"), image(JPEG, "image/jpeg")]).await;
        let client = RecordedClient::new([answer(&json!(0))]);
        let setup = Setup::new();

        let events = setup.resolve(&client, &server).await;

        let media = setup.media();
        let sha256 = media.sha256.clone().expect("hash");
        let local_path = format!("media/{}/{sha256}.png", setup.course_id);
        assert_eq!(media.status, "ready");
        assert_eq!(media.local_path.as_deref(), Some(local_path.as_str()));
        assert_eq!(std::fs::read(setup.dir.0.join(&local_path)).expect("file"), PNG);
        assert_eq!(media.mime.as_deref(), Some("image/png"));
        assert_eq!(media.license.as_deref(), Some("CC BY 0.0"));
        assert_eq!(media.attribution.as_deref(), Some("Author 0, via Wikimedia Commons"));
        assert_eq!(media.source.as_deref(), Some("wikimedia"));
        assert_eq!(
            media.remote_url.as_deref(),
            Some("https://commons.wikimedia.org/wiki/File:0.png")
        );
        let sent = &client.requests()[0].images;
        let sent: Vec<(&str, &str)> = sent
            .iter()
            .map(|i| (i.media_type.as_str(), i.base64.as_str()))
            .collect();
        assert_eq!(
            sent,
            [
                ("image/png", base64::encode(PNG).as_str()),
                ("image/jpeg", base64::encode(JPEG).as_str()),
            ]
        );

        assert_eq!(events.len(), 1);
        let payload = serde_json::to_value(&events[0]).expect("serializable");
        for (field, value) in [
            ("mediaId", &setup.media_id),
            ("id", &setup.media_id),
            ("courseId", &setup.course_id),
            ("lessonId", &setup.lesson_id),
        ] {
            assert_eq!(payload[field], json!(value), "{field}");
        }
        assert_eq!(payload["status"], "ready");
    }

    #[tokio::test]
    async fn no_pick_is_no_match() {
        let server = serve(vec![image(PNG, "image/png")]).await;
        let client = RecordedClient::new([answer(&Value::Null)]);
        let setup = Setup::new();

        let events = setup.resolve(&client, &server).await;

        setup.assert_failed("no_match");
        assert_eq!(events[0].media.status, "failed");
    }

    #[tokio::test]
    async fn a_search_with_no_results_is_no_match_without_a_grader_call() {
        let server = serve(Vec::new()).await;
        let client = RecordedClient::default();
        let setup = Setup::new();

        setup.resolve(&client, &server).await;

        setup.assert_failed("no_match");
    }

    #[tokio::test]
    async fn both_sources_failing_is_a_network_failure_that_leaves_the_lesson_ready() {
        let server = MockServer::start().await;
        mount(&server, "/w/api.php", ResponseTemplate::new(500)).await;
        mount(&server, "/v1/images/", ResponseTemplate::new(500)).await;
        let client = RecordedClient::default();
        let setup = Setup::new();

        let events = setup.resolve(&client, &server).await;

        setup.assert_failed("network");
        assert_eq!(events.len(), 1);
    }

    #[tokio::test]
    async fn unusable_thumbnails_are_dropped_and_the_pick_counts_only_the_rest() {
        let mut too_big = PNG.to_vec();
        too_big.resize(MAX_IMAGE_BYTES + 1, 0);
        let server = serve(vec![
            ResponseTemplate::new(404),
            image(b"<svg/>", "image/svg+xml"),
            // The header and the bytes disagree, either way round.
            image(b"<html>", "image/png"),
            image(JPEG, "image/jpeg; charset=binary"),
        ])
        .await;
        let client = RecordedClient::new([answer(&json!(0))]);
        let setup = Setup::new();

        setup.resolve(&client, &server).await;

        assert_eq!(client.requests()[0].images.len(), 1);
        let media = setup.media();
        assert_eq!(media.mime.as_deref(), Some("image/jpeg"));
        assert_eq!(media.license.as_deref(), Some("CC BY 3.0"));

        for unusable in [image(&too_big, "image/png"), image(PNG, "text/html")] {
            let server = serve(vec![unusable, ResponseTemplate::new(500)]).await;
            let setup = Setup::new();

            setup.resolve(&RecordedClient::default(), &server).await;

            setup.assert_failed("no_match");
        }
    }

    #[tokio::test]
    async fn an_image_of_exactly_the_limit_is_kept() {
        let mut largest = PNG.to_vec();
        largest.resize(MAX_IMAGE_BYTES, 0);
        let server = serve(vec![image(&largest, "image/png")]).await;
        let setup = Setup::new();

        setup.resolve(&RecordedClient::new([answer(&json!(0))]), &server).await;

        assert_eq!(setup.media().status, "ready");
    }

    #[tokio::test]
    async fn every_download_failing_is_a_network_failure() {
        let server = serve(vec![ResponseTemplate::new(500), ResponseTemplate::new(404)]).await;
        let setup = Setup::new();

        setup.resolve(&RecordedClient::default(), &server).await;

        setup.assert_failed("network");
    }

    #[tokio::test]
    async fn a_grader_error_is_a_failure_that_can_be_retried() {
        let server = serve(vec![image(PNG, "image/png")]).await;
        let client = RecordedClient::new([sse_text_response("", "refusal")]);
        let setup = Setup::new();

        setup.resolve(&client, &server).await;

        setup.assert_failed("network");
    }

    #[tokio::test]
    async fn a_course_deleted_while_resolving_gets_no_file_and_no_event() {
        let setup = Setup::new();
        let (db, course_id) = (setup.db.clone(), setup.course_id.clone());
        let server = MockServer::start().await;
        mount(&server, "/w/api.php", commons(&server, 1)).await;
        mount(&server, "/v1/images/", ResponseTemplate::new(500)).await;
        Mock::given(method("GET"))
            .and(path("/thumb/0"))
            .respond_with(move |_: &Request| {
                let conn = db.conn().expect("the lock is free during a download");
                repo_courses::delete_course(&conn, db.data_dir(), &course_id).expect("deleted");
                image(PNG, "image/png")
            })
            .mount(&server)
            .await;

        let events = setup.resolve(&RecordedClient::new([answer(&json!(0))]), &server).await;

        assert!(events.is_empty());
        assert!(!setup.dir.0.join("media").join(&setup.course_id).exists());
    }

    #[tokio::test]
    async fn only_a_lessons_pending_images_are_resolved() {
        let server = serve(Vec::new()).await;
        let setup = Setup::new();
        let insert = |block, kind| {
            let conn = setup.db.conn().expect("lock");
            repo_media::insert_pending(&conn, &setup.course_id, &setup.lesson_id, block, kind, &request()).expect("row")
        };
        let narration = insert(0, "narration");
        let failed = insert(2, "image");
        repo_media::set_failed(&setup.db.conn().expect("lock"), &failed, Some("network")).expect("failed");
        let second = insert(3, "image");
        let events = Mutex::new(Vec::new());
        let emit = |update: MediaUpdated| events.lock().expect("lock").push(update.media_id);

        let client = RecordedClient::default();
        resolve_lesson_images(&setup.db, &client, &http(&server), &setup.lesson_id, &emit).await;
        resolve_image(&setup.db, &client, &http(&server), &narration, &emit).await;

        assert_eq!(*events.lock().expect("lock"), [setup.media_id.clone(), second]);
    }
}
