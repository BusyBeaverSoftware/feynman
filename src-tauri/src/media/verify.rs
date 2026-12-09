//! The grader's vision pick among candidate images. `src/lesson/media.ts` has the response schema.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::ai::prompts::{image_pick_system, video_pick_system};
use crate::ai::{AiClient, AiError, AiRequest, Effort, ImageInput, Role, StopReason};

const SCHEMA: &str = include_str!("../../../schemas/image-pick-response.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PickResponse {
    best_index: Option<i64>,
}

fn unusable(kind: &str, message: impl Into<String>) -> AiError {
    AiError::Api {
        kind: kind.to_owned(),
        message: message.into(),
    }
}

/// Makes one grader call: which of `thumbs` shows what `alt` asks for? `None` when none does, or
/// the answer is not the index of one of them.
pub async fn pick(
    client: &dyn AiClient,
    model: &str,
    alt: &str,
    query: &str,
    thumbs: Vec<ImageInput>,
) -> Result<Option<usize>, AiError> {
    let count = thumbs.len();
    let user = json!({ "alt": alt, "query": query, "imageCount": count }).to_string();
    ask(client, model, image_pick_system(), user, thumbs, count).await
}

/// A video candidate as the grader sees it.
pub struct VideoOption<'a> {
    pub title: &'a str,
    pub description: &'a str,
    pub minutes: u64,
}

/// The longest description the grader is shown, in characters.
const DESCRIPTION_CHARS: usize = 500;

/// Makes one text-only grader call: which of `videos` best teaches `why`? `None` when none does,
/// or the answer is not the index of one of them.
pub async fn pick_video(
    client: &dyn AiClient,
    model: &str,
    query: &str,
    why: &str,
    videos: &[VideoOption<'_>],
) -> Result<Option<usize>, AiError> {
    let shown: Vec<Value> = videos
        .iter()
        .map(|video| {
            json!({
                "title": video.title,
                "description": video.description.chars().take(DESCRIPTION_CHARS).collect::<String>(),
                "minutes": video.minutes,
            })
        })
        .collect();
    let user = json!({ "query": query, "why": why, "videos": shown }).to_string();
    ask(client, model, video_pick_system(), user, Vec::new(), videos.len()).await
}

/// One low-effort grader call with the pick schema, and the index it answers, if it is one of `count`.
async fn ask(
    client: &dyn AiClient,
    model: &str,
    system: String,
    user: String,
    images: Vec<ImageInput>,
    count: usize,
) -> Result<Option<usize>, AiError> {
    let schema: Value = serde_json::from_str(SCHEMA).map_err(|error| unusable("invalid_schema", error.to_string()))?;
    let request = AiRequest {
        role: Role::Grader,
        model: model.to_owned(),
        effort: Effort::Low,
        system,
        user,
        images,
        schema: Some(schema),
    };
    let result = client.send(request, &|_| {}).await?;
    match result.stop_reason {
        StopReason::Refusal => return Err(unusable("refusal", "the grader refused to pick")),
        StopReason::MaxTokens => return Err(unusable("max_tokens", "the pick was cut off")),
        _ => {}
    }

    let response: PickResponse = serde_json::from_str(&result.text)
        .map_err(|error| unusable("invalid_response", format!("the pick does not fit its schema: {error}")))?;
    Ok(response
        .best_index
        .and_then(|index| usize::try_from(index).ok())
        .filter(|&index| index < count))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::recorded::{sse_text_response, RecordedClient};

    fn thumbs() -> Vec<ImageInput> {
        ["Zm9v", "YmFy"]
            .map(|base64| ImageInput {
                media_type: "image/png".to_owned(),
                base64: base64.to_owned(),
            })
            .to_vec()
    }

    async fn picked(text: &str, stop_reason: &str) -> Result<Option<usize>, AiError> {
        let client = RecordedClient::new([sse_text_response(text, stop_reason)]);
        pick(&client, "grader-model", "A red fox", "red fox", thumbs()).await
    }

    #[tokio::test]
    async fn one_low_effort_grader_call_carries_the_schema_and_the_thumbnails() {
        let client = RecordedClient::new([sse_text_response(r#"{"bestIndex": 1}"#, "end_turn")]);

        let best = pick(&client, "grader-model", "A red fox", "red fox", thumbs()).await;

        assert_eq!(best.expect("picked"), Some(1));
        let sent = client.requests();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].role, Role::Grader);
        assert_eq!(sent[0].effort, Effort::Low);
        assert_eq!(sent[0].model, "grader-model");
        assert_eq!(sent[0].system, image_pick_system());
        assert_eq!(sent[0].images, thumbs());
        assert_eq!(sent[0].schema, Some(serde_json::from_str(SCHEMA).expect("JSON")));
        assert_eq!(
            serde_json::from_str::<Value>(&sent[0].user).expect("JSON"),
            json!({"alt": "A red fox", "query": "red fox", "imageCount": 2})
        );
    }

    #[tokio::test]
    async fn null_or_an_index_outside_the_thumbnails_is_none() {
        for index in ["null", "-1", "2", "99"] {
            let best = picked(&format!(r#"{{"bestIndex": {index}}}"#), "end_turn").await;

            assert_eq!(best.expect("answered"), None, "{index}");
        }
    }

    #[tokio::test]
    async fn a_refusal_a_cut_off_or_a_malformed_answer_is_an_error() {
        for (text, stop_reason) in [
            (r#"{"bestIndex": 0}"#, "refusal"),
            (r#"{"bestIndex": 0}"#, "max_tokens"),
            ("the first one", "end_turn"),
            (r#"{"bestIndex": 0, "why": "x"}"#, "end_turn"),
        ] {
            assert!(picked(text, stop_reason).await.is_err(), "{stop_reason}: {text}");
        }
    }

    #[tokio::test]
    async fn a_video_pick_is_one_text_only_grader_call() {
        let client = RecordedClient::new([sse_text_response(r#"{"bestIndex": 1}"#, "end_turn")]);
        let long = "d".repeat(900);
        let videos = [
            VideoOption {
                title: "One",
                description: "first",
                minutes: 4,
            },
            VideoOption {
                title: "Two",
                description: &long,
                minutes: 6,
            },
        ];

        let best = pick_video(&client, "grader-model", "prisms", "see refraction", &videos).await;

        assert_eq!(best.expect("picked"), Some(1));
        let sent = client.requests();
        assert_eq!(sent.len(), 1);
        assert_eq!((sent[0].role, sent[0].effort), (Role::Grader, Effort::Low));
        assert_eq!(sent[0].system, video_pick_system());
        assert!(sent[0].images.is_empty());
        assert_eq!(sent[0].schema, Some(serde_json::from_str(SCHEMA).expect("JSON")));
        assert_eq!(
            serde_json::from_str::<Value>(&sent[0].user).expect("JSON"),
            json!({"query": "prisms", "why": "see refraction", "videos": [
                {"title": "One", "description": "first", "minutes": 4},
                {"title": "Two", "description": "d".repeat(500), "minutes": 6},
            ]})
        );
    }

    #[tokio::test]
    async fn a_video_pick_outside_the_candidates_is_none() {
        let client = RecordedClient::new([sse_text_response(r#"{"bestIndex": 3}"#, "end_turn")]);
        let videos = [VideoOption {
            title: "One",
            description: "",
            minutes: 1,
        }];

        let best = pick_video(&client, "m", "q", "w", &videos).await;

        assert_eq!(best.expect("answered"), None);
    }
}
