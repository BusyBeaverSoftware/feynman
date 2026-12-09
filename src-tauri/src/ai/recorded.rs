//! An `AiClient` that replays recorded streams, so tests never call the live API.

use std::collections::VecDeque;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde_json::json;

use super::stream::{Accumulator, SseParser};
use super::{AiClient, AiError, AiRequest, BoxFuture, MessageResult};

/// The SSE text of a whole response: one text block holding `text`, then `stop_reason`.
pub fn sse_text_response(text: &str, stop_reason: &str) -> String {
    sse_text_chunks(&[text], stop_reason)
}

/// The SSE text of a response whose one text block arrives in `chunks`, one delta each, then
/// `stop_reason`.
pub fn sse_text_chunks(chunks: &[&str], stop_reason: &str) -> String {
    let start = [
        json!({"type": "message_start", "message": {"model": "claude-opus-5-5", "usage": {"input_tokens": 1, "output_tokens": 1}}}),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
    ];
    let deltas = chunks
        .iter()
        .map(|text| json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}));
    let end = [
        json!({"type": "content_block_stop", "index": 0}),
        json!({"type": "message_delta", "delta": {"stop_reason": stop_reason}, "usage": {"output_tokens": 1}}),
        json!({"type": "message_stop"}),
    ];
    start
        .into_iter()
        .chain(deltas)
        .chain(end)
        .map(|data| {
            let event = data["type"].as_str().expect("every event above has a type");
            format!("event: {event}\ndata: {data}\n\n")
        })
        .collect()
}

/// Answers each request with the next queued SSE text and remembers what was asked.
#[derive(Default)]
pub struct RecordedClient {
    responses: Mutex<VecDeque<String>>,
    requests: Mutex<Vec<AiRequest>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl RecordedClient {
    pub fn new<S: Into<String>>(responses: impl IntoIterator<Item = S>) -> Self {
        Self {
            responses: Mutex::new(responses.into_iter().map(Into::into).collect()),
            requests: Mutex::default(),
        }
    }

    /// Every request sent so far, oldest first.
    pub fn requests(&self) -> Vec<AiRequest> {
        lock(&self.requests).clone()
    }
}

impl AiClient for RecordedClient {
    /// Panics when no recorded response is left: the test asked for more calls than it set up.
    fn send<'a>(
        &'a self,
        req: AiRequest,
        on_text: &'a (dyn Fn(&str) + Send + Sync),
    ) -> BoxFuture<'a, Result<MessageResult, AiError>> {
        Box::pin(async move {
            lock(&self.requests).push(req);
            let response = lock(&self.responses)
                .pop_front()
                .expect("RecordedClient: no recorded response left for this request");
            let mut message = Accumulator::default();
            message.apply_frames(&SseParser::default().feed(response.as_bytes()), on_text)?;
            message.finish()
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::ai::{Effort, Role, StopReason};

    const NORMAL: &str = include_str!("../../tests/fixtures/sse/normal.sse");
    const REFUSAL: &str = include_str!("../../tests/fixtures/sse/refusal.sse");

    fn request(user: &str) -> AiRequest {
        AiRequest {
            role: Role::Writer,
            model: Role::Writer.default_model().to_owned(),
            effort: Effort::Low,
            system: "system".to_owned(),
            user: user.to_owned(),
            images: vec![],
            schema: None,
        }
    }

    #[tokio::test]
    async fn replays_responses_in_order_and_records_requests() {
        let recorded = Arc::new(RecordedClient::new([NORMAL, REFUSAL]));
        let client: Arc<dyn AiClient> = recorded.clone();
        let streamed = Mutex::new(String::new());
        let on_text = |text: &str| lock(&streamed).push_str(text);

        let first = client.send(request("one"), &on_text).await.expect("first");
        let second = client.send(request("two"), &on_text).await.expect("second");

        assert_eq!(first.stop_reason, StopReason::EndTurn);
        assert_eq!(second.stop_reason, StopReason::Refusal);
        assert_eq!(*lock(&streamed), first.text);
        assert_eq!(recorded.requests(), [request("one"), request("two")]);
    }

    #[tokio::test]
    async fn a_built_response_replays_its_text_and_stop_reason() {
        let text = "{\"a\": \"line\\nbreak\"}\n\nevent: not an event";
        let client = RecordedClient::new([sse_text_response(text, "max_tokens")]);

        let result = client.send(request("one"), &|_| {}).await.expect("replayed");

        assert_eq!(result.text, text);
        assert_eq!(result.stop_reason, StopReason::MaxTokens);
    }

    #[tokio::test]
    async fn a_chunked_response_calls_on_text_once_per_chunk_in_order() {
        let client = RecordedClient::new([sse_text_chunks(&["one ", "two ", "three"], "end_turn")]);
        let pieces = Mutex::new(Vec::new());

        let result = client
            .send(request("one"), &|piece: &str| lock(&pieces).push(piece.to_owned()))
            .await
            .expect("replayed");

        assert_eq!(*lock(&pieces), ["one ", "two ", "three"]);
        assert_eq!(result.text, "one two three");
        assert_eq!(result.stop_reason, StopReason::EndTurn);
    }

    #[tokio::test]
    #[should_panic(expected = "no recorded response left")]
    async fn panics_when_the_queue_is_empty() {
        let client = RecordedClient::default();
        let _ = client.send(request("one"), &|_| {}).await;
    }
}
