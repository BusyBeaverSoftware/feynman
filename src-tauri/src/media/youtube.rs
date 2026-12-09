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
