//! Server-sent events from the Messages API: bytes to frames to events to a `MessageResult`.

use serde::Deserialize;
use serde_json::Value;

use super::{AiError, MessageResult, StopReason, Usage};

/// One server-sent event: its `event:` name and its `data:` lines joined with newlines.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SseFrame {
    pub event: String,
    pub data: String,
}

/// Splits a byte stream into frames. Chunks may break anywhere, including inside a character.
#[derive(Default)]
pub struct SseParser {
    line: Vec<u8>,
    frame: SseFrame,
}

impl SseParser {
    /// Returns the frames completed by these bytes; the rest is kept for the next call.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<SseFrame> {
        let mut frames = Vec::new();
        for &byte in bytes {
            if byte != b'\n' {
                self.line.push(byte);
                continue;
            }
            let line = std::mem::take(&mut self.line);
            let line = String::from_utf8_lossy(&line);
            let line = line.strip_suffix('\r').unwrap_or(&line);
            if line.is_empty() {
                let frame = std::mem::take(&mut self.frame);
                if frame != SseFrame::default() {
                    frames.push(frame);
                }
                continue;
            }
            // A line without a colon is a field with an empty value; a leading colon is a comment.
            let (field, value) = line.split_once(':').unwrap_or((line, ""));
            let value = value.strip_prefix(' ').unwrap_or(value);
            match field {
                "event" => value.clone_into(&mut self.frame.event),
                "data" => {
                    if !self.frame.data.is_empty() {
                        self.frame.data.push('\n');
                    }
                    self.frame.data.push_str(value);
                }
                _ => {}
            }
        }
        frames
    }
}

/// The token counts one event reports. Counts are cumulative, so a later value replaces an
/// earlier one and an absent value leaves it alone.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
pub struct UsageUpdate {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cache_read_input_tokens: Option<u64>,
    pub cache_creation_input_tokens: Option<u64>,
}

impl UsageUpdate {
    fn apply_to(self, usage: &mut Usage) {
        let replace = |total: &mut u64, update: Option<u64>| *total = update.unwrap_or(*total);
        replace(&mut usage.input_tokens, self.input_tokens);
        replace(&mut usage.output_tokens, self.output_tokens);
        replace(&mut usage.cache_read_input_tokens, self.cache_read_input_tokens);
        replace(&mut usage.cache_creation_input_tokens, self.cache_creation_input_tokens);
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum StreamEvent {
    MessageStart {
        model: String,
        usage: UsageUpdate,
    },
    ContentBlockStart {
        /// Set for a `fallback` block: the model that takes over from here.
        fallback_model: Option<String>,
    },
    TextDelta(String),
    ContentBlockStop,
    MessageDelta {
        stop_reason: Option<StopReason>,
        stop_details: Option<Value>,
        usage: UsageUpdate,
    },
    MessageStop,
    Ping,
    /// An event or delta type Feynman does not use, including ones added after this was written.
    Ignored,
}

#[derive(Deserialize)]
struct MessageStartData {
    message: StartedMessage,
}

#[derive(Deserialize)]
struct StartedMessage {
    model: String,
    #[serde(default)]
    usage: UsageUpdate,
}

#[derive(Deserialize)]
struct BlockStartData {
    content_block: Block,
}

#[derive(Deserialize)]
struct Block {
    #[serde(rename = "type")]
    kind: String,
    to: Option<FallbackTarget>,
}

#[derive(Deserialize)]
struct FallbackTarget {
    model: String,
}

#[derive(Deserialize)]
struct BlockDeltaData {
    delta: BlockDelta,
}

#[derive(Deserialize)]
struct BlockDelta {
    #[serde(rename = "type")]
    kind: String,
    text: Option<String>,
}

#[derive(Deserialize)]
struct MessageDeltaData {
    delta: MessageChange,
    #[serde(default)]
    usage: UsageUpdate,
}

#[derive(Deserialize)]
struct MessageChange {
    stop_reason: Option<String>,
    stop_details: Option<Value>,
}

#[derive(Deserialize)]
struct ErrorData {
    error: ApiFailure,
}

#[derive(Deserialize)]
struct ApiFailure {
    #[serde(rename = "type")]
    kind: String,
    message: String,
}

fn data<'a, T: Deserialize<'a>>(frame: &'a SseFrame) -> Result<T, AiError> {
    serde_json::from_str(&frame.data).map_err(|error| AiError::Stream(format!("{}: {error}", frame.event)))
}

fn stop_reason(name: String) -> StopReason {
    match name.as_str() {
        "end_turn" => StopReason::EndTurn,
        "max_tokens" => StopReason::MaxTokens,
        "refusal" => StopReason::Refusal,
        "stop_sequence" => StopReason::StopSequence,
        _ => StopReason::Other(name),
    }
}

/// Maps a frame to an event. An `error` event becomes `AiError::Api`.
pub fn parse_event(frame: &SseFrame) -> Result<StreamEvent, AiError> {
    Ok(match frame.event.as_str() {
        "message_start" => {
            let MessageStartData { message } = data(frame)?;
            StreamEvent::MessageStart {
                model: message.model,
                usage: message.usage,
            }
        }
        "content_block_start" => {
            let BlockStartData { content_block } = data(frame)?;
            StreamEvent::ContentBlockStart {
                fallback_model: content_block
                    .to
                    .filter(|_| content_block.kind == "fallback")
                    .map(|to| to.model),
            }
        }
        "content_block_delta" => {
            let BlockDeltaData { delta } = data(frame)?;
            match delta.text {
                Some(text) if delta.kind == "text_delta" => StreamEvent::TextDelta(text),
                _ => StreamEvent::Ignored,
            }
        }
        "content_block_stop" => StreamEvent::ContentBlockStop,
        "message_delta" => {
            let MessageDeltaData { delta, usage } = data(frame)?;
            StreamEvent::MessageDelta {
                stop_reason: delta.stop_reason.map(stop_reason),
                stop_details: delta.stop_details,
                usage,
            }
        }
        "message_stop" => StreamEvent::MessageStop,
        "ping" => StreamEvent::Ping,
        "error" => {
            let ErrorData { error } = data(frame)?;
            return Err(AiError::Api {
                kind: error.kind,
                message: error.message,
            });
        }
        _ => StreamEvent::Ignored,
    })
}

/// Folds events into the final `MessageResult`.
#[derive(Default)]
pub struct Accumulator {
    model: String,
    text: String,
    stop_reason: Option<StopReason>,
    stop_details: Option<Value>,
    usage: Usage,
    stopped: bool,
}

impl Accumulator {
    /// Parses and applies frames in order, calling `on_text` for each text delta.
    pub fn apply_frames(&mut self, frames: &[SseFrame], on_text: &dyn Fn(&str)) -> Result<(), AiError> {
        for frame in frames {
            self.apply(parse_event(frame)?, on_text);
        }
        Ok(())
    }

    fn apply(&mut self, event: StreamEvent, on_text: &dyn Fn(&str)) {
        match event {
            StreamEvent::MessageStart { model, usage } => {
                self.model = model;
                usage.apply_to(&mut self.usage);
            }
            StreamEvent::ContentBlockStart {
                fallback_model: Some(model),
            } => self.model = model,
            StreamEvent::TextDelta(text) => {
                on_text(&text);
                self.text.push_str(&text);
            }
            StreamEvent::MessageDelta {
                stop_reason,
                stop_details,
                usage,
            } => {
                self.stop_reason = stop_reason.or(self.stop_reason.take());
                self.stop_details = stop_details.or(self.stop_details.take());
                usage.apply_to(&mut self.usage);
            }
            StreamEvent::MessageStop => self.stopped = true,
            StreamEvent::ContentBlockStart { fallback_model: None }
            | StreamEvent::ContentBlockStop
            | StreamEvent::Ping
            | StreamEvent::Ignored => {}
        }
    }

    /// Fails if the stream ended early, so a dropped connection never passes for a whole answer.
    pub fn finish(self) -> Result<MessageResult, AiError> {
        match self.stop_reason {
            Some(stop_reason) if self.stopped => Ok(MessageResult {
                model: self.model,
                text: self.text,
                stop_reason,
                stop_details: self.stop_details,
                usage: self.usage,
            }),
            _ => Err(AiError::Stream("the stream ended before the message did".to_owned())),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use serde_json::json;

    use super::*;

    const NORMAL: &str = include_str!("../../tests/fixtures/sse/normal.sse");
    const REFUSAL: &str = include_str!("../../tests/fixtures/sse/refusal.sse");
    const MAX_TOKENS: &str = include_str!("../../tests/fixtures/sse/max_tokens.sse");

    /// The events of a fixture other than the ignored ones.
    fn events(fixture: &str) -> Vec<StreamEvent> {
        SseParser::default()
            .feed(fixture.as_bytes())
            .iter()
            .map(|frame| parse_event(frame).expect("fixture event parses"))
            .filter(|event| *event != StreamEvent::Ignored)
            .collect()
    }

    /// The result and the text deltas seen when the stream arrives `size` bytes at a time.
    fn run(stream: &str, size: usize) -> (Result<MessageResult, AiError>, Vec<String>) {
        let deltas = RefCell::new(Vec::new());
        let on_text = |text: &str| deltas.borrow_mut().push(text.to_owned());
        let mut parser = SseParser::default();
        let mut message = Accumulator::default();
        let result = stream
            .as_bytes()
            .chunks(size)
            .try_for_each(|chunk| message.apply_frames(&parser.feed(chunk), &on_text))
            .and_then(|()| message.finish());
        (result, deltas.into_inner())
    }

    fn whole(stream: &str) -> MessageResult {
        run(stream, stream.len()).0.expect("complete stream")
    }

    fn start(model: &str, input: u64, cache_read: u64, cache_creation: u64) -> StreamEvent {
        StreamEvent::MessageStart {
            model: model.to_owned(),
            usage: UsageUpdate {
                input_tokens: Some(input),
                output_tokens: Some(1),
                cache_read_input_tokens: Some(cache_read),
                cache_creation_input_tokens: Some(cache_creation),
            },
        }
    }

    fn delta(stop_reason: StopReason, stop_details: Option<Value>, output: u64) -> StreamEvent {
        StreamEvent::MessageDelta {
            stop_reason: Some(stop_reason),
            stop_details,
            usage: UsageUpdate {
                output_tokens: Some(output),
                ..UsageUpdate::default()
            },
        }
    }

    fn block_start() -> StreamEvent {
        StreamEvent::ContentBlockStart { fallback_model: None }
    }

    fn text(value: &str) -> StreamEvent {
        StreamEvent::TextDelta(value.to_owned())
    }

    #[test]
    fn a_normal_stream_parses_to_its_events_and_result() {
        assert_eq!(
            events(NORMAL),
            [
                start("claude-opus-5-5", 25, 1200, 40),
                block_start(),
                StreamEvent::ContentBlockStop,
                block_start(),
                StreamEvent::Ping,
                text("{\"title\": \"Schr"),
                text("ödinger's cat\", \"blocks\": []}"),
                StreamEvent::ContentBlockStop,
                delta(StopReason::EndTurn, None, 57),
                StreamEvent::MessageStop,
            ]
        );

        let result = whole(NORMAL);
        assert_eq!(
            result,
            MessageResult {
                model: "claude-opus-5-5".to_owned(),
                text: "{\"title\": \"Schrödinger's cat\", \"blocks\": []}".to_owned(),
                stop_reason: StopReason::EndTurn,
                stop_details: None,
                usage: Usage {
                    input_tokens: 25,
                    output_tokens: 57,
                    cache_read_input_tokens: 1200,
                    cache_creation_input_tokens: 40,
                },
            }
        );
        serde_json::from_str::<Value>(&result.text).expect("the split JSON object is whole again");
    }

    #[test]
    fn a_refusal_reports_its_stop_details() {
        let details =
            json!({"type": "refusal", "category": "cyber", "explanation": "Declined by a safety classifier."});
        assert_eq!(
            events(REFUSAL),
            [
                start("claude-opus-5-5", 31, 0, 0),
                delta(StopReason::Refusal, Some(details.clone()), 1),
                StreamEvent::MessageStop,
            ]
        );

        let result = whole(REFUSAL);
        assert_eq!(result.text, "");
        assert_eq!(result.stop_reason, StopReason::Refusal);
        assert_eq!(result.stop_details, Some(details));
        assert_eq!(result.usage.input_tokens, 31);
    }

    #[test]
    fn a_max_tokens_stop_keeps_the_truncated_text() {
        assert_eq!(
            events(MAX_TOKENS),
            [
                start("claude-sonnet-5-5", 18, 0, 0),
                block_start(),
                text("{\"title\": \"Entropy\", "),
                text("\"blocks\": [{\"kind\": \"te"),
                StreamEvent::ContentBlockStop,
                delta(StopReason::MaxTokens, None, 64000),
                StreamEvent::MessageStop,
            ]
        );

        let result = whole(MAX_TOKENS);
        assert_eq!(result.text, "{\"title\": \"Entropy\", \"blocks\": [{\"kind\": \"te");
        assert_eq!(result.stop_reason, StopReason::MaxTokens);
        assert_eq!(result.usage.output_tokens, 64000);
    }

    #[test]
    fn the_result_does_not_depend_on_where_chunks_break() {
        for fixture in [NORMAL, REFUSAL, MAX_TOKENS] {
            let (expected, expected_deltas) = run(fixture, fixture.len());
            let expected = expected.expect("complete stream");
            for size in [1, 7] {
                let (result, deltas) = run(fixture, size);
                assert_eq!(result.expect("complete stream"), expected, "{size}-byte chunks");
                assert_eq!(deltas, expected_deltas, "{size}-byte chunks");
            }
        }
    }

    #[test]
    fn frames_join_data_lines_and_skip_comments_and_carriage_returns() {
        let frames = SseParser::default().feed(b": keep-alive\r\n\r\nevent: a\r\ndata: 1\r\ndata:2\r\n\r\n");
        assert_eq!(
            frames,
            [SseFrame {
                event: "a".to_owned(),
                data: "1\n2".to_owned(),
            }]
        );
    }

    #[test]
    fn unknown_events_are_ignored_even_without_json() {
        let frame = SseFrame {
            event: "something_new".to_owned(),
            data: "not json".to_owned(),
        };
        assert_eq!(parse_event(&frame).expect("ignored"), StreamEvent::Ignored);
    }

    #[test]
    fn a_fallback_block_names_the_serving_model() {
        let stream = NORMAL.replace(
            "event: ping\ndata: {\"type\": \"ping\"}",
            "event: content_block_start\ndata: {\"type\": \"content_block_start\", \"index\": 2, \"content_block\": \
             {\"type\": \"fallback\", \"from\": {\"model\": \"claude-opus-5-5\"}, \"to\": {\"model\": \"claude-opus-5\"}}}",
        );
        assert_eq!(whole(&stream).model, "claude-opus-5");
    }

    #[test]
    fn an_unrecognised_stop_reason_is_kept_by_name() {
        let stream = NORMAL.replace("\"end_turn\"", "\"pause_turn\"");
        assert_eq!(whole(&stream).stop_reason, StopReason::Other("pause_turn".to_owned()));
    }

    #[test]
    fn an_error_event_is_an_api_error() {
        let stream = "event: error\ndata: {\"type\": \"error\", \"error\": {\"type\": \"overloaded_error\", \"message\": \"Overloaded\"}}\n\n";
        assert!(matches!(
            run(stream, 7).0,
            Err(AiError::Api { kind, message }) if kind == "overloaded_error" && message == "Overloaded"
        ));
    }

    #[test]
    fn a_cut_off_or_malformed_stream_is_an_error() {
        let cut_off = NORMAL.split("event: message_stop").next().expect("has a prefix");
        for stream in [cut_off, "", "event: message_start\ndata: {\n\n"] {
            assert!(matches!(run(stream, 7).0, Err(AiError::Stream(_))), "{stream}");
        }
    }
}
