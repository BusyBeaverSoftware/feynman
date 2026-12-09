//! Depth-1 quick answers (spec: Platform & Stack » Generation pipeline): one plain Markdown stream
//! from the writer role, saved as a one-lesson course. There is no schema and so no repair call and
//! no validation round trip; a diagram the model drew in a ```mermaid fence becomes its own block.

use serde_json::{json, Value};

use super::lesson::send;
use super::{GenError, LogEntry};
use crate::ai::prompts::{level, quick_system};
use crate::ai::{AiClient, AiRequest, Effort, Role, StopReason};

/// What a quick answer came to.
#[derive(Debug, Clone, PartialEq)]
pub enum QuickOutcome {
    Ready { lesson: Value, log: Vec<LogEntry> },
    Failed { reason: String, log: Vec<LogEntry> },
}

/// Words of a summary, the most a lesson summary may hold.
const SUMMARY_WORDS: usize = 100;

/// The fence marker a line opens or closes, and what follows it.
fn fence(line: &str) -> Option<&str> {
    line.trim().strip_prefix("```").map(str::trim)
}

/// The Markdown without its first ```mermaid fence, and the diagram that fence held. Fences of other
/// languages are left alone, and so is a `mermaid` line inside one.
pub fn split_mermaid(markdown: &str) -> (String, Option<String>) {
    let mut before = Vec::new();
    let mut after = Vec::new();
    let mut diagram: Option<Vec<&str>> = None;
    let mut closed = false;
    let mut other_fence = false;
    for line in markdown.lines() {
        if closed {
            after.push(line);
        } else if let Some(body) = diagram.as_mut() {
            if fence(line) == Some("") {
                closed = true;
            } else {
                body.push(line);
            }
        } else if other_fence {
            other_fence = fence(line) != Some("");
            before.push(line);
        } else if fence(line) == Some("mermaid") {
            diagram = Some(Vec::new());
        } else {
            other_fence = fence(line).is_some();
            before.push(line);
        }
    }
    let Some(body) = diagram else {
        return (markdown.trim().to_owned(), None);
    };
    let (before, after) = (before.join("\n"), after.join("\n"));
    let parts: Vec<&str> = [before.trim(), after.trim()]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect();
    (parts.join("\n\n"), Some(body.join("\n")))
}

fn words(text: &str) -> usize {
    text.split_whitespace().count()
}

/// The lesson a quick answer is saved as: a text block, then the diagram if there is one.
pub fn quick_lesson(query: &str, markdown: &str) -> Value {
    let (text, diagram) = split_mermaid(markdown);
    let summary: Vec<&str> = text.split_whitespace().take(SUMMARY_WORDS).collect();
    let mut blocks = vec![json!({ "kind": "text", "markdown": text, "narrate": true })];
    if let Some(mermaid) = diagram {
        blocks.push(json!({ "kind": "diagram", "mermaid": mermaid, "caption": "" }));
    }
    json!({
        "title": query.trim(),
        "summary": summary.join(" "),
        "objectives": [],
        "blocks": blocks,
    })
}

fn failed(reason: &str) -> QuickOutcome {
    QuickOutcome::Failed {
        reason: reason.to_owned(),
        log: vec![LogEntry {
            level: "error",
            message: reason.to_owned(),
            detail: Value::Null,
        }],
    }
}

/// Answers `query` at depth 1 with the writer role at low effort. `on_text` gets each piece of the
/// answer as it streams in. A refusal is an error, as at depths 2 and 3.
pub async fn generate_quick_answer(
    client: &dyn AiClient,
    model: &str,
    query: &str,
    on_text: &(dyn Fn(&str) + Send + Sync),
) -> Result<QuickOutcome, GenError> {
    let request = AiRequest {
        role: Role::Writer,
        model: model.to_owned(),
        effort: Effort::Low,
        system: quick_system(),
        user: query.to_owned(),
        images: vec![],
        schema: None,
    };
    let response = send(client, request, on_text).await?;
    if response.stop_reason == StopReason::MaxTokens {
        return Ok(failed("the answer was cut off"));
    }
    if response.text.trim().is_empty() {
        return Ok(failed("the answer was empty"));
    }
    let lesson = quick_lesson(query, &response.text);
    let [min, max] = level(1).word_range;
    let count = u32::try_from(words(&response.text)).unwrap_or(u32::MAX);
    let mut log = Vec::new();
    if !(min..=max).contains(&count) {
        log.push(LogEntry {
            level: "info",
            message: format!("the answer has {count} words, outside {min} to {max}"),
            detail: json!({ "words": count }),
        });
    }
    Ok(QuickOutcome::Ready { lesson, log })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::recorded::{sse_text_chunks, sse_text_response, RecordedClient};

    const REFUSAL: &str = include_str!("../../tests/fixtures/sse/refusal.sse");
    const DIAGRAM: &str = "graph TD\n  A --> B";

    fn split(text: &str) -> (String, Option<String>) {
        split_mermaid(text)
    }

    #[test]
    fn a_fence_at_the_start_the_middle_or_the_end_is_taken_out() {
        let fenced = "```mermaid\ngraph TD\n  A --> B\n```";
        assert_eq!(
            split(&format!("{fenced}\n\nAfter.")),
            ("After.".to_owned(), Some(DIAGRAM.to_owned()))
        );
        assert_eq!(
            split(&format!("Before.\n\n{fenced}\n\nAfter.")),
            ("Before.\n\nAfter.".to_owned(), Some(DIAGRAM.to_owned()))
        );
        assert_eq!(
            split(&format!("Before.\n\n{fenced}\n")),
            ("Before.".to_owned(), Some(DIAGRAM.to_owned()))
        );
    }

    #[test]
    fn text_without_a_mermaid_fence_comes_back_trimmed() {
        assert_eq!(split("\nJust text.\n\n"), ("Just text.".to_owned(), None));
    }

    #[test]
    fn only_the_first_of_two_mermaid_fences_is_taken() {
        let (text, diagram) = split("A.\n```mermaid\none\n```\nB.\n```mermaid\ntwo\n```\nC.");
        assert_eq!(diagram.as_deref(), Some("one"));
        assert_eq!(text, "A.\n\nB.\n```mermaid\ntwo\n```\nC.");
    }

    #[test]
    fn a_fence_of_another_language_is_left_alone() {
        let markdown = "Code:\n\n```js\nlet a = 1;\n```\n\nDone.";
        assert_eq!(split(markdown), (markdown.to_owned(), None));
        let (text, diagram) = split("```js\n```mermaid\n```\n\n```mermaid\nreal\n```");
        assert_eq!(diagram.as_deref(), Some("real"));
        assert_eq!(text, "```js\n```mermaid\n```");
    }

    #[test]
    fn the_lesson_has_the_text_block_then_the_diagram() {
        let lesson = quick_lesson("  How? ", "Because.\n\n```mermaid\ngraph TD\n  A --> B\n```\n");
        assert_eq!(
            lesson,
            json!({
                "title": "How?",
                "summary": "Because.",
                "objectives": [],
                "blocks": [
                    { "kind": "text", "markdown": "Because.", "narrate": true },
                    { "kind": "diagram", "mermaid": DIAGRAM, "caption": "" },
                ],
            })
        );
        assert_eq!(
            quick_lesson("Q", "Plain.")["blocks"].as_array().expect("blocks").len(),
            1
        );
    }

    #[test]
    fn the_summary_is_the_first_hundred_words() {
        let text = vec!["word"; 150].join(" ");
        assert_eq!(quick_lesson("Q", &text)["summary"], vec!["word"; 100].join(" "));
    }

    fn answer_of(words: usize) -> String {
        vec!["word"; words].join(" ")
    }

    #[tokio::test]
    async fn the_request_is_a_schemaless_low_effort_writer_call() {
        let client = RecordedClient::new([sse_text_response(&answer_of(60), "end_turn")]);

        generate_quick_answer(&client, "my-writer", "Why?", &|_| {})
            .await
            .expect("answered");

        let requests = client.requests();
        assert_eq!(requests.len(), 1);
        let request = &requests[0];
        assert_eq!((request.role, request.effort), (Role::Writer, Effort::Low));
        assert_eq!((request.model.as_str(), request.user.as_str()), ("my-writer", "Why?"));
        assert_eq!(request.system, quick_system());
        assert_eq!(request.schema, None);
    }

    #[tokio::test]
    async fn text_streams_through_on_text_piece_by_piece() {
        let client = RecordedClient::new([sse_text_chunks(&[&answer_of(30), " ", &answer_of(30)], "end_turn")]);
        let pieces = std::sync::Mutex::new(0);

        let outcome = generate_quick_answer(&client, "m", "Why?", &|_| *pieces.lock().expect("lock") += 1)
            .await
            .expect("answered");

        assert_eq!(*pieces.lock().expect("lock"), 3);
        assert!(matches!(outcome, QuickOutcome::Ready { ref log, .. } if log.is_empty()));
    }

    #[tokio::test]
    async fn a_refusal_is_an_error() {
        let client = RecordedClient::new([REFUSAL]);

        let result = generate_quick_answer(&client, "m", "Why?", &|_| {}).await;

        assert!(matches!(result, Err(GenError::Refused(_))));
    }

    #[tokio::test]
    async fn an_answer_cut_off_at_max_tokens_fails() {
        let client = RecordedClient::new([sse_text_response(&answer_of(60), "max_tokens")]);

        let outcome = generate_quick_answer(&client, "m", "Why?", &|_| {})
            .await
            .expect("answered");

        let QuickOutcome::Failed { reason, log } = outcome else {
            panic!("expected a failure");
        };
        assert_eq!(reason, "the answer was cut off");
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].level, "error");
    }

    #[tokio::test]
    async fn a_short_answer_is_ready_with_an_info_entry() {
        let client = RecordedClient::new([sse_text_response("Too short.", "end_turn")]);

        let outcome = generate_quick_answer(&client, "m", "Why?", &|_| {})
            .await
            .expect("answered");

        let QuickOutcome::Ready { lesson, log } = outcome else {
            panic!("expected a lesson");
        };
        assert_eq!(lesson["blocks"][0]["markdown"], "Too short.");
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].level, "info");
        assert_eq!(client.requests().len(), 1, "no repair call");
    }
}
