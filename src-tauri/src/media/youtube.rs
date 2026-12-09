//! Finds a short video for a `pending` video row (spec: Platform & Stack » Media pipeline, DEC-18):
//! YouTube Data API `search.list`, then `videos.list` for the durations, the grader's pick, and
//! the stored thumbnail. A video is embedded and never downloaded. Only the media row changes.

use std::sync::Arc;

use super::commands::MediaResolver;
use super::http::MediaHttp;
use super::resolve::{finish, image_type, store_ready, Emit, Failure, Origin, MAX_IMAGE_BYTES};
use super::verify::{self, VideoOption};
use super::{text, MediaError};
use crate::ai::{AiClient, Role};
use crate::db::commands::with_conn;
use crate::db::repo_generation_log;
use crate::db::repo_media::{self, Media};
use crate::db::{Db, DbError};
use crate::secrets::{SecretName, SecretStore};
use crate::settings;

const SEARCH_PATH: &str = "/youtube/v3/search";
const VIDEOS_PATH: &str = "/youtube/v3/videos";
const EMBED_BASE: &str = "https://www.youtube-nocookie.com/embed/";

/// A video that `videos.list` described.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Video {
    pub id: String,
    pub title: String,
    pub description: String,
    pub channel: String,
    pub duration_secs: u64,
    pub thumb_url: String,
}

/// Whether `id` has the shape of a YouTube video id, so it is safe in a URL.
fn is_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

/// The ids that `search.list` finds for `query`, embeddable and safe-searched.
pub async fn search(http: &MediaHttp, key: &str, query: &str) -> Result<Vec<String>, MediaError> {
    let query = [
        ("part", "snippet"),
        ("type", "video"),
        ("videoEmbeddable", "true"),
        ("safeSearch", "strict"),
        ("maxResults", "5"),
        ("q", query),
        ("key", key),
    ];
    let response = http.get_youtube_json(SEARCH_PATH, &query).await?;
    Ok(response["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| item["id"]["videoId"].as_str())
        .filter(|id| is_video_id(id))
        .map(str::to_owned)
        .collect())
}

/// Seconds in an ISO 8601 duration as YouTube writes it (`PT1H2M3S`, `P1DT1M`, `P0D`); `None` for
/// anything else.
pub fn parse_duration(duration: &str) -> Option<u64> {
    let rest = duration.strip_prefix('P')?;
    let (date, time) = rest.split_once('T').unwrap_or((rest, ""));
    if date.is_empty() && time.is_empty() {
        return None;
    }
    let days = sum_units(date, &[('D', 86_400)])?;
    days.checked_add(sum_units(time, &[('H', 3_600), ('M', 60), ('S', 1)])?)
}

/// The seconds in `part`, which holds some of `units` in order, each as whole digits and a letter.
fn sum_units(mut part: &str, units: &[(char, u64)]) -> Option<u64> {
    let mut total = 0u64;
    for &(unit, factor) in units {
        if let Some((number, after)) = part.split_once(unit) {
            if number.is_empty() || !number.bytes().all(|byte| byte.is_ascii_digit()) {
                return None;
            }
            total = total.checked_add(number.parse::<u64>().ok()?.checked_mul(factor)?)?;
            part = after;
        }
    }
    part.is_empty().then_some(total)
}

/// The details of `ids`, in the order given. A video that is missing, or whose duration is not
/// understood, is left out.
pub async fn details(http: &MediaHttp, key: &str, ids: &[String]) -> Result<Vec<Video>, MediaError> {
    let joined = ids.join(",");
    let query = [
        ("part", "snippet,contentDetails"),
        ("id", joined.as_str()),
        ("key", key),
    ];
    let response = http.get_youtube_json(VIDEOS_PATH, &query).await?;
    let items = response["items"].as_array().map_or(&[][..], Vec::as_slice);
    Ok(ids
        .iter()
        .filter_map(|id| items.iter().find(|item| item["id"] == id.as_str()))
        .filter_map(|item| {
            let snippet = &item["snippet"];
            let thumbnails = &snippet["thumbnails"];
            let thumb_url = ["medium", "default"]
                .iter()
                .find_map(|size| text(&thumbnails[size], "url"))?;
            Some(Video {
                id: item["id"].as_str()?.to_owned(),
                title: text(snippet, "title")?.to_owned(),
                description: text(snippet, "description").unwrap_or_default().to_owned(),
                channel: text(snippet, "channelTitle").unwrap_or_default().to_owned(),
                duration_secs: parse_duration(item["contentDetails"]["duration"].as_str()?)?,
                thumb_url: thumb_url.to_owned(),
            })
        })
        .collect())
}

/// The videos that are not a live stream and last at most `max_minutes`.
pub fn within(videos: Vec<Video>, max_minutes: f64) -> Vec<Video> {
    let limit = max_minutes * 60.0;
    videos
        .into_iter()
        .filter(|video| video.duration_secs > 0 && video.duration_secs as f64 <= limit)
        .collect()
}

/// The picked video and its thumbnail.
struct Found {
    video: Video,
    bytes: Vec<u8>,
    mime: &'static str,
    ext: &'static str,
}

/// The video the grader picks for the row's request, with its thumbnail.
async fn choose(db: &Db, ai: &dyn AiClient, http: &MediaHttp, key: &str, media: &Media) -> Result<Found, Failure> {
    let field = |name: &str| {
        media.request_json[name]
            .as_str()
            .ok_or_else(|| Failure::Error(format!("the video request has no \"{name}\"")))
    };
    let (query, why) = (field("query")?, field("why")?);
    let max_minutes = media.request_json["maxMinutes"]
        .as_f64()
        .ok_or_else(|| Failure::error("the video request has no \"maxMinutes\""))?;

    let ids = search(http, key, query).await.map_err(Failure::error)?;
    if ids.is_empty() {
        return Err(Failure::NoMatch);
    }
    let mut videos = within(details(http, key, &ids).await.map_err(Failure::error)?, max_minutes);
    if videos.is_empty() {
        return Err(Failure::NoMatch);
    }
    let options: Vec<VideoOption<'_>> = videos
        .iter()
        .map(|video| VideoOption {
            title: &video.title,
            description: &video.description,
            minutes: video.duration_secs.div_ceil(60),
        })
        .collect();
    // The lock is released when this returns, before the call.
    let model = with_conn(db, |conn| settings::model_for(conn, Role::Grader)).map_err(Failure::Error)?;
    let best = verify::pick_video(ai, &model, query, why, &options)
        .await
        .map_err(Failure::error)?;
    let video = videos.swap_remove(best.ok_or(Failure::NoMatch)?);

    // The offline view needs a thumbnail, so a video without a usable one fails.
    let download = http
        .get_bytes(&video.thumb_url, MAX_IMAGE_BYTES)
        .await
        .map_err(Failure::error)?
        .ok_or_else(|| Failure::error("the thumbnail is too large"))?;
    let (mime, ext) = image_type(&download.bytes).ok_or_else(|| Failure::error("the thumbnail is not an image"))?;
    Ok(Found {
        video,
        bytes: download.bytes,
        mime,
        ext,
    })
}

fn log(db: &Db, media: &Media, level: &str, message: &str) {
    let written = with_conn(db, |conn| {
        repo_generation_log::insert_log(
            conn,
            Some(&media.course_id),
            media.lesson_id.as_deref(),
            level,
            message,
            Some(serde_json::json!({ "mediaId": media.id })),
        )
    });
    if let Err(error) = written {
        eprintln!("feynman: could not log for media {}: {error}", media.id);
    }
}

/// Resolves one video row and reports how it ended. A row of another kind is left alone. A row
/// that is gone, because its course was deleted, is only printed. Without a YouTube key the row
/// fails as `no_match`, which shows nothing: a missing key silently disables videos.
pub async fn resolve_video(
    db: &Db,
    ai: &dyn AiClient,
    http: &MediaHttp,
    secrets: &dyn SecretStore,
    media_id: &str,
    emit: &Emit<'_>,
) {
    let media = match with_conn(db, |conn| repo_media::get(conn, media_id)) {
        Ok(media) if media.kind == "video" => media,
        Ok(_) => return,
        Err(error) => return eprintln!("feynman: media {media_id} not resolved: {error}"),
    };
    let result = match secrets.get(SecretName::Youtube) {
        Ok(Some(key)) if !key.trim().is_empty() => match choose(db, ai, http, key.trim(), &media).await {
            Ok(found) => save(db, &media, &found).map_err(Failure::error),
            Err(failure) => Err(failure),
        },
        _ => {
            log(db, &media, "info", "video skipped: no YouTube key");
            Err(Failure::NoMatch)
        }
    };
    if let Err(Failure::Error(reason)) = &result {
        log(db, &media, "error", reason);
    }
    finish(db, media_id, &result, emit);
}

/// Stores the thumbnail, then marks the row `ready` with the embed URL and the title.
fn save(db: &Db, media: &Media, found: &Found) -> Result<(), DbError> {
    let Found {
        video,
        bytes,
        mime,
        ext,
    } = found;
    let embed = format!("{EMBED_BASE}{}", video.id);
    let origin = Origin {
        page_url: Some(&embed),
        source: "youtube",
        license: None,
        attribution: Some(&video.channel),
    };
    store_ready(db, &media.id, (bytes, mime, ext), &origin, |conn| {
        repo_media::set_title(conn, &media.id, &video.title)
    })
}

/// Resolves a lesson's `pending` video rows one after another.
pub async fn resolve_lesson_videos(
    db: &Db,
    ai: &dyn AiClient,
    http: &MediaHttp,
    secrets: &dyn SecretStore,
    lesson_id: &str,
    emit: &Emit<'_>,
) {
    let media = match with_conn(db, |conn| repo_media::list_for_lesson(conn, lesson_id)) {
        Ok(media) => media,
        Err(error) => return eprintln!("feynman: videos of lesson {lesson_id} not resolved: {error}"),
    };
    let pending = media
        .iter()
        .filter(|media| media.kind == "video" && media.status == "pending");
    for media in pending {
        resolve_video(db, ai, http, secrets, &media.id, emit).await;
    }
}

/// The app's [`MediaResolver`] for a video row: resolves it in the background.
#[derive(Clone)]
pub struct VideoResolver {
    pub db: Db,
    pub ai: Arc<dyn AiClient>,
    pub http: MediaHttp,
    pub secrets: Arc<dyn SecretStore>,
    pub emit: Arc<Emit<'static>>,
}

impl MediaResolver for VideoResolver {
    fn resolve(&self, media_id: &str) {
        let resolver = self.clone();
        let media_id = media_id.to_owned();
        tauri::async_runtime::spawn(async move {
            let VideoResolver {
                db,
                ai,
                http,
                secrets,
                emit,
            } = resolver;
            resolve_video(&db, &*ai, &http, &*secrets, &media_id, &*emit).await;
        });
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use serde_json::{json, Value};
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;
    use crate::ai::recorded::{sse_text_response, RecordedClient};
    use crate::db::repo_media::tests::lesson;
    use crate::db::test_support::TempDir;
    use crate::db::{repo_courses, repo_lessons};
    use crate::media::resolve::MediaUpdated;
    use crate::secrets::MemoryStore;

    const KEY: &str = "AIza-test-key";
    const JPEG: &[u8] = b"\xff\xd8\xffthumb";
    const A: &str = "aaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbb";

    #[test]
    fn durations_are_read_in_seconds() {
        let cases = [
            ("PT45S", Some(45)),
            ("PT6M", Some(360)),
            ("PT1H", Some(3_600)),
            ("PT1H2M3S", Some(3_723)),
            ("P1DT1M", Some(86_460)),
            ("P0D", Some(0)),
            ("PT0S", Some(0)),
            ("", None),
            ("P", None),
            ("PT", None),
            ("garbage", None),
            ("PT5", None),
            ("PT1M1H", None),
            ("PT-1S", None),
            ("PT1.5S", None),
            ("P1Y", None),
            ("PT99999999999999999999S", None),
        ];
        for (text, expected) in cases {
            assert_eq!(parse_duration(text), expected, "{text}");
        }
    }

    fn video(id: &str, secs: u64) -> Video {
        Video {
            id: id.to_owned(),
            title: id.to_owned(),
            description: String::new(),
            channel: String::new(),
            duration_secs: secs,
            thumb_url: String::new(),
        }
    }

    #[test]
    fn a_video_longer_than_the_limit_or_live_is_dropped() {
        let videos = vec![video("a", 360), video("b", 361), video("c", 0), video("d", 59)];

        let kept = within(videos, 6.0);

        let ids: Vec<&str> = kept.iter().map(|video| video.id.as_str()).collect();
        assert_eq!(ids, ["a", "d"]);
    }

    fn search_body(ids: &[&str]) -> Value {
        json!({"items": ids.iter().map(|id| json!({"id": {"kind": "youtube#video", "videoId": id}})).collect::<Vec<_>>()})
    }

    fn videos_body(server: &MockServer, items: &[(&str, &str)]) -> Value {
        json!({"items": items.iter().map(|(id, duration)| json!({
            "id": id,
            "snippet": {
                "title": format!("Title {id}"),
                "description": "About it",
                "channelTitle": "Some Channel",
                "thumbnails": {
                    "default": {"url": format!("{}/thumb/default/{id}", server.uri())},
                    "medium": {"url": format!("{}/thumb/{id}", server.uri())},
                },
            },
            "contentDetails": {"duration": duration},
        })).collect::<Vec<_>>()})
    }

    async fn mount(server: &MockServer, at: &str, response: ResponseTemplate) {
        Mock::given(method("GET"))
            .and(path(at))
            .respond_with(response)
            .mount(server)
            .await;
    }

    fn http(server: &MockServer) -> MediaHttp {
        MediaHttp::with_base_urls(server.uri(), server.uri()).with_youtube_base(server.uri())
    }

    #[tokio::test]
    async fn the_search_sends_the_documented_request_and_keeps_only_valid_ids() {
        let server = MockServer::start().await;
        let mut mock = Mock::given(method("GET")).and(path(SEARCH_PATH));
        for (name, value) in [
            ("part", "snippet"),
            ("type", "video"),
            ("videoEmbeddable", "true"),
            ("safeSearch", "strict"),
            ("maxResults", "5"),
            ("q", "how prisms work"),
            ("key", KEY),
        ] {
            mock = mock.and(query_param(name, value));
        }
        mock.respond_with(ResponseTemplate::new(200).set_body_json(search_body(&[A, "short", "bad id!!!!!", B])))
            .expect(1)
            .mount(&server)
            .await;

        let ids = search(&http(&server), KEY, "how prisms work").await.expect("found");

        assert_eq!(ids, [A, B]);
    }

    #[tokio::test]
    async fn the_details_request_asks_for_snippets_and_durations_and_keeps_the_search_order() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path(VIDEOS_PATH))
            .and(query_param("part", "snippet,contentDetails"))
            .and(query_param("id", format!("{A},{B}")))
            .and(query_param("key", KEY))
            .respond_with(ResponseTemplate::new(200).set_body_json(videos_body(
                &server,
                &[(B, "PT2M"), (A, "PT1M30S"), ("zzzzzzzzzzz", "bogus")],
            )))
            .expect(1)
            .mount(&server)
            .await;

        let videos = details(&http(&server), KEY, &[A.to_owned(), B.to_owned()])
            .await
            .expect("details");

        assert_eq!(videos.iter().map(|video| video.id.as_str()).collect::<Vec<_>>(), [A, B]);
        assert_eq!(videos[0].duration_secs, 90);
        assert_eq!(videos[0].channel, "Some Channel");
        assert!(
            videos[0].thumb_url.ends_with(&format!("/thumb/{A}")),
            "the medium thumbnail"
        );
    }

    /// A ready course and lesson with one pending video row, and a store holding a YouTube key.
    struct Setup {
        _dir: TempDir,
        db: Db,
        course_id: String,
        lesson_id: String,
        media_id: String,
        secrets: MemoryStore,
    }

    impl Setup {
        fn new(with_key: bool) -> Self {
            let dir = TempDir::new();
            let db = Db::open_in_memory(&dir.0).expect("database");
            let request = json!({"query": "how prisms work", "maxMinutes": 6, "why": "see refraction"});
            let (course_id, lesson_id, media_id) = {
                let conn = db.conn().expect("lock");
                let (course, lesson) = lesson(&conn);
                repo_courses::set_course_status(&conn, &course, "ready").expect("course ready");
                repo_lessons::set_lesson_status(&conn, &lesson, "ready").expect("lesson ready");
                let media = repo_media::insert_pending(&conn, &course, &lesson, 2, "video", &request).expect("row");
                (course, lesson, media)
            };
            let secrets = MemoryStore::default();
            if with_key {
                secrets.set(SecretName::Youtube, KEY).expect("key");
            }
            Self {
                _dir: dir,
                db,
                course_id,
                lesson_id,
                media_id,
                secrets,
            }
        }

        fn media(&self) -> Media {
            repo_media::get(&self.db.conn().expect("lock"), &self.media_id).expect("row")
        }

        async fn resolve(&self, client: &RecordedClient, server: &MockServer) -> Vec<MediaUpdated> {
            let events = Mutex::new(Vec::new());
            let emit = |update| events.lock().expect("lock").push(update);
            resolve_video(&self.db, client, &http(server), &self.secrets, &self.media_id, &emit).await;
            events.into_inner().expect("events")
        }

        fn log(&self) -> Vec<(String, String, Option<String>)> {
            repo_generation_log::list_logs(&self.db.conn().expect("lock"), &self.course_id)
                .expect("log")
                .into_iter()
                .map(|row| (row.level, row.message, row.lesson_id))
                .collect()
        }
    }

    fn pick(best: &Value) -> String {
        sse_text_response(&json!({ "bestIndex": best }).to_string(), "end_turn")
    }

    /// A server that finds `A` (5 minutes) and `B` (7 minutes), both with a JPEG thumbnail.
    async fn serve() -> MockServer {
        let server = MockServer::start().await;
        mount(
            &server,
            SEARCH_PATH,
            ResponseTemplate::new(200).set_body_json(search_body(&[A, B])),
        )
        .await;
        let body = videos_body(&server, &[(A, "PT5M"), (B, "PT7M")]);
        mount(&server, VIDEOS_PATH, ResponseTemplate::new(200).set_body_json(body)).await;
        let jpeg = ResponseTemplate::new(200).set_body_raw(JPEG.to_vec(), "image/jpeg");
        mount(&server, &format!("/thumb/{A}"), jpeg).await;
        server
    }

    #[tokio::test]
    async fn the_picked_video_is_stored_with_its_embed_url_title_channel_and_thumbnail() {
        let server = serve().await;
        let setup = Setup::new(true);
        let client = RecordedClient::new([pick(&json!(0))]);

        let events = setup.resolve(&client, &server).await;

        let media = setup.media();
        assert_eq!(media.status, "ready");
        assert_eq!(
            media.remote_url.as_deref(),
            Some("https://www.youtube-nocookie.com/embed/aaaaaaaaaaa")
        );
        assert_eq!(media.title.as_deref(), Some(format!("Title {A}").as_str()));
        assert_eq!(media.attribution.as_deref(), Some("Some Channel"));
        assert_eq!(
            (media.source.as_deref(), media.mime.as_deref()),
            (Some("youtube"), Some("image/jpeg"))
        );
        let stored = std::fs::read(setup._dir.0.join(media.local_path.expect("path"))).expect("thumbnail file");
        assert_eq!(stored, JPEG);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].media_id, setup.media_id);
        // The grader saw only the video that fits maxMinutes, as text.
        let sent = client.requests();
        assert_eq!(sent.len(), 1);
        assert!(sent[0].images.is_empty());
        let shown: Value = serde_json::from_str(&sent[0].user).expect("JSON");
        assert_eq!(shown["videos"].as_array().expect("videos").len(), 1);
        assert_eq!(shown["videos"][0]["minutes"], 5);
    }

    #[tokio::test]
    async fn quota_exceeded_fails_the_row_logs_it_and_leaves_the_lesson_alone() {
        let server = MockServer::start().await;
        let quota = json!({"error": {"code": 403, "errors": [{"reason": "quotaExceeded"}]}});
        mount(&server, SEARCH_PATH, ResponseTemplate::new(403).set_body_json(quota)).await;
        let setup = Setup::new(true);
        let client = RecordedClient::new(Vec::<String>::new());

        let events = setup.resolve(&client, &server).await;

        let media = setup.media();
        assert_eq!(
            (media.status.as_str(), media.failure.as_deref()),
            ("failed", Some("network"))
        );
        assert_eq!(events.len(), 1);
        let log = setup.log();
        assert_eq!(
            log,
            [(
                "error".to_owned(),
                "youtube quotaExceeded".to_owned(),
                Some(setup.lesson_id.clone())
            )]
        );
        let conn = setup.db.conn().expect("lock");
        assert_eq!(
            repo_lessons::get_lesson(&conn, &setup.lesson_id)
                .expect("lesson")
                .status,
            "ready"
        );
        assert_eq!(
            repo_courses::get_course(&conn, &setup.course_id)
                .expect("course")
                .status,
            "ready"
        );
    }

    #[tokio::test]
    async fn without_a_key_the_row_fails_as_no_match_and_nothing_is_called() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(ResponseTemplate::new(500))
            .expect(0)
            .mount(&server)
            .await;
        let setup = Setup::new(false);
        let client = RecordedClient::new(Vec::<String>::new());

        setup.resolve(&client, &server).await;

        let media = setup.media();
        assert_eq!(
            (media.status.as_str(), media.failure.as_deref()),
            ("failed", Some("no_match"))
        );
        assert_eq!(setup.log()[0].0, "info");
        assert!(client.requests().is_empty());
    }

    #[tokio::test]
    async fn when_every_video_is_too_long_the_row_is_no_match_and_the_grader_is_not_asked() {
        let server = MockServer::start().await;
        mount(
            &server,
            SEARCH_PATH,
            ResponseTemplate::new(200).set_body_json(search_body(&[B])),
        )
        .await;
        let body = videos_body(&server, &[(B, "PT7M")]);
        mount(&server, VIDEOS_PATH, ResponseTemplate::new(200).set_body_json(body)).await;
        let setup = Setup::new(true);
        let client = RecordedClient::new(Vec::<String>::new());

        setup.resolve(&client, &server).await;

        assert_eq!(setup.media().failure.as_deref(), Some("no_match"));
        assert!(client.requests().is_empty());
        assert!(setup.log().is_empty(), "no match is not an error");
    }

    #[tokio::test]
    async fn a_grader_that_picks_none_is_no_match() {
        let server = serve().await;
        let setup = Setup::new(true);

        setup.resolve(&RecordedClient::new([pick(&Value::Null)]), &server).await;

        assert_eq!(setup.media().failure.as_deref(), Some("no_match"));
    }

    #[tokio::test]
    async fn an_unusable_thumbnail_fails_the_row_so_that_it_can_be_retried() {
        let server = serve().await;
        server.reset().await;
        mount(
            &server,
            SEARCH_PATH,
            ResponseTemplate::new(200).set_body_json(search_body(&[A])),
        )
        .await;
        let body = videos_body(&server, &[(A, "PT5M")]);
        mount(&server, VIDEOS_PATH, ResponseTemplate::new(200).set_body_json(body)).await;
        mount(
            &server,
            &format!("/thumb/{A}"),
            ResponseTemplate::new(200).set_body_raw(b"<html>".to_vec(), "text/html"),
        )
        .await;
        let setup = Setup::new(true);

        setup.resolve(&RecordedClient::new([pick(&json!(0))]), &server).await;

        assert_eq!(setup.media().failure.as_deref(), Some("network"));
        assert_eq!(setup.media().status, "failed");
    }

    #[tokio::test]
    async fn a_row_of_another_kind_is_left_alone() {
        let server = MockServer::start().await;
        let setup = Setup::new(true);
        repo_media::set_ready(
            &setup.db.conn().expect("lock"),
            &setup.media_id,
            "p",
            "s",
            "image/png",
            None,
            None,
            None,
            None,
        )
        .expect("ready");
        setup
            .db
            .conn()
            .expect("lock")
            .execute("UPDATE media SET kind = 'image'", [])
            .expect("kind");

        let events = setup.resolve(&RecordedClient::new(Vec::<String>::new()), &server).await;

        assert!(events.is_empty());
    }

    #[tokio::test]
    async fn a_lessons_pending_video_rows_are_resolved() {
        let server = serve().await;
        let setup = Setup::new(true);
        let events = Mutex::new(Vec::new());
        let emit = |update| events.lock().expect("lock").push(update);

        resolve_lesson_videos(
            &setup.db,
            &RecordedClient::new([pick(&json!(0))]),
            &http(&server),
            &setup.secrets,
            &setup.lesson_id,
            &emit,
        )
        .await;

        assert_eq!(setup.media().status, "ready");
        assert_eq!(events.into_inner().expect("events").len(), 1);
    }
}
