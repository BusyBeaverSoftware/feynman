//! Lessons of depths 2 to 5 (spec: Platform & Stack » Generation pipeline, steps 3 to 5): one call,
//! validation, then [`repair`] for what is invalid.

use jsonschema::error::ValidationErrorKind;
use jsonschema::{ValidationError, Validator};
use serde_json::{json, Value};

use super::repair::{self, BLOCKS};
use super::{GenError, Issue, LessonCheck, LessonValidator, LogEntry, Phase};
use crate::ai::prompts::lesson_system;
use crate::ai::{AiClient, AiRequest, MessageResult, Role, StopReason};

const SCHEMA_D2: &str = include_str!("../../../schemas/lesson.d2.json");
const SCHEMA_D3: &str = include_str!("../../../schemas/lesson.d3.json");
const SCHEMA_D4: &str = include_str!("../../../schemas/lesson.d4.json");
const SCHEMA_D5: &str = include_str!("../../../schemas/lesson.d5.json");

#[derive(Debug, Clone, PartialEq)]
pub enum LessonOutcome {
    Ready {
        lesson: Value,
        warnings: Vec<Issue>,
        log: Vec<LogEntry>,
    },
    Failed {
        reason: String,
        log: Vec<LogEntry>,
    },
}

/// Sends one request, passing the text to `on_text` as it streams in. A refusal is an error: there
/// is nothing to repair.
pub(super) async fn send(
    client: &dyn AiClient,
    request: AiRequest,
    on_text: &(dyn Fn(&str) + Send + Sync),
) -> Result<MessageResult, GenError> {
    let response = client.send(request, on_text).await?;
    if response.stop_reason == StopReason::Refusal {
        let category = response
            .stop_details
            .as_ref()
            .and_then(|details| details["category"].as_str())
            .unwrap_or("unknown");
        return Err(GenError::Refused(category.to_owned()));
    }
    Ok(response)
}

/// Whether this error says the value belongs to a different `anyOf` branch: the lesson schemas
/// tell blocks apart by `kind` and activities by `type`.
fn names_another_branch(error: &ValidationError, base: &str) -> bool {
    let path = error.instance_path().as_str();
    matches!(error.kind(), ValidationErrorKind::Constant { .. })
        && matches!(path.strip_prefix(base), Some("/kind" | "/type"))
}

/// Adds the issues behind one schema error. An `anyOf` failure only says that no branch matched,
/// so when one branch is clearly the intended one, its errors are reported instead.
fn schema_issues(error: &ValidationError, issues: &mut Vec<Issue>) {
    let path = error.instance_path().as_str();
    if let ValidationErrorKind::AnyOf { context } = error.kind() {
        let mut intended = context
            .iter()
            .filter(|branch| !branch.iter().any(|error| names_another_branch(error, path)));
        if let (Some(branch), None) = (intended.next(), intended.next()) {
            for error in branch {
                schema_issues(error, issues);
            }
            return;
        }
    }
    issues.push(Issue {
        path: path.to_owned(),
        // Masked: the invalid value can be a whole block, and the repair call sends the JSON anyway.
        message: error.masked().to_string(),
    });
}

/// A generated JSON Schema, ready to check answers with. Lessons and course plans share it.
pub(super) struct Schema(Validator);

impl Schema {
    /// The schema to send with the request, and its checker.
    pub(super) fn load(text: &str) -> (Value, Self) {
        let schema: Value = serde_json::from_str(text).expect("the generated schema is JSON");
        let validator = jsonschema::validator_for(&schema).expect("the generated schema is a valid JSON Schema");
        (schema, Self(validator))
    }

    pub(super) fn errors(&self, value: &Value) -> Vec<Issue> {
        let mut errors = Vec::new();
        for error in self.0.iter_errors(value) {
            schema_issues(&error, &mut errors);
        }
        errors
    }
}

/// The JSON of a response, or why its text cannot be used at all.
pub(super) fn response_json(response: &MessageResult) -> Result<Value, Issue> {
    let unusable = |message: String| Issue {
        path: String::new(),
        message,
    };
    if response.stop_reason == StopReason::MaxTokens {
        return Err(unusable("the response was cut off at max_tokens".to_owned()));
    }
    serde_json::from_str(&response.text).map_err(|error| unusable(format!("not valid JSON: {error}")))
}

/// A checked response. `lesson` is absent when the text cannot be used at all.
struct Checked {
    lesson: Option<Value>,
    check: LessonCheck,
}

struct Checker<'a> {
    schema: Schema,
    validator: &'a dyn LessonValidator,
    depth: u8,
}

impl Checker<'_> {
    /// The JSON Schema first; the validator only sees a lesson that fits it.
    async fn lesson(&self, lesson: &Value) -> Result<LessonCheck, GenError> {
        let errors = self.schema.errors(lesson);
        if errors.is_empty() {
            self.validator.validate(lesson, self.depth).await
        } else {
            Ok(LessonCheck {
                errors,
                warnings: Vec::new(),
            })
        }
    }

    async fn response(&self, response: &MessageResult) -> Result<Checked, GenError> {
        match response_json(response) {
            Ok(lesson) => {
                let check = self.lesson(&lesson).await?;
                Ok(Checked {
                    lesson: Some(lesson),
                    check,
                })
            }
            Err(issue) => Ok(Checked {
                lesson: None,
                check: LessonCheck {
                    errors: vec![issue],
                    warnings: Vec::new(),
                },
            }),
        }
    }
}

fn failed(reason: &str, errors: &[Issue], mut log: Vec<LogEntry>) -> LessonOutcome {
    log.push(LogEntry {
        level: "error",
        message: reason.to_owned(),
        detail: json!({ "errors": errors }),
    });
    LessonOutcome::Failed {
        reason: reason.to_owned(),
        log,
    }
}

fn ready(lesson: Value, warnings: Vec<Issue>, mut log: Vec<LogEntry>) -> LessonOutcome {
    log.extend(warnings.iter().map(|warning| LogEntry {
        level: "info",
        message: warning.message.clone(),
        detail: json!({ "path": warning.path }),
    }));
    LessonOutcome::Ready { lesson, warnings, log }
}

fn has_text_block(lesson: &Value) -> bool {
    lesson["blocks"]
        .as_array()
        .is_some_and(|blocks| blocks.iter().any(|block| block["kind"] == "text"))
}

/// Generates a depth-2 or depth-3 lesson for `query` with the `planner` role.
pub async fn generate_lesson_d23(
    client: &dyn AiClient,
    validator: &dyn LessonValidator,
    model: &str,
    query: &str,
    depth: u8,
    on_phase: &(dyn Fn(Phase) + Send + Sync),
) -> Result<LessonOutcome, GenError> {
    if !matches!(depth, 2 | 3) {
        return Err(GenError::Validator(format!("depth {depth} is not 2 or 3")));
    }
    let request = AiRequest {
        role: Role::Planner,
        model: model.to_owned(),
        effort: Role::Planner.default_effort(),
        system: lesson_system(depth),
        user: query.to_owned(),
        images: vec![],
        schema: None, // `generate_lesson` sets the depth's schema
    };
    generate_lesson(client, validator, request, depth, on_phase).await
}

/// Generates a lesson of depth 2 to 5 from `request`, whose schema is replaced by the depth's. It
/// costs one call, or two when the first answer is invalid.
pub async fn generate_lesson(
    client: &dyn AiClient,
    validator: &dyn LessonValidator,
    mut request: AiRequest,
    depth: u8,
    on_phase: &(dyn Fn(Phase) + Send + Sync),
) -> Result<LessonOutcome, GenError> {
    let text = match depth {
        2 => SCHEMA_D2,
        3 => SCHEMA_D3,
        4 => SCHEMA_D4,
        5 => SCHEMA_D5,
        _ => return Err(GenError::Validator(format!("no lesson schema for depth {depth}"))),
    };
    let (schema, checks) = Schema::load(text);
    request.schema = Some(schema);
    let checker = Checker {
        schema: checks,
        validator,
        depth,
    };

    on_phase(Phase::Writing);
    let response = send(client, request.clone(), &|_| {}).await?;
    on_phase(Phase::Validating);
    let mut checked = checker.response(&response).await?;
    let mut log = Vec::new();
    if !checked.check.errors.is_empty() {
        let (repaired, entry) =
            repair::repair_once(client, &request, &response.text, &checked.check.errors, "lesson").await?;
        log.push(entry);
        checked = checker.response(&repaired).await?;
    }

    let LessonCheck { errors, warnings } = checked.check;
    let Some(mut lesson) = checked.lesson else {
        return Ok(failed("no usable lesson after repair", &errors, log));
    };
    if errors.is_empty() {
        return Ok(ready(lesson, warnings, log));
    }

    let Ok(entries) = repair::drop_invalid(&mut lesson, &errors) else {
        return Ok(failed("the lesson is invalid outside its blocks", &errors, log));
    };
    log.extend(entries);
    let recheck = checker.lesson(&lesson).await?;
    let (counts, remaining): (Vec<Issue>, Vec<Issue>) =
        recheck.errors.into_iter().partition(|issue| issue.path == BLOCKS);
    if !remaining.is_empty() {
        return Ok(failed("still invalid after dropping blocks", &remaining, log));
    }
    // Dropping can push a count out of bounds; the ones already logged are not repeated.
    let new_counts = counts.iter().filter(|issue| !errors.contains(issue));
    log.extend(new_counts.map(repair::count_warning));
    if !has_text_block(&lesson) {
        return Ok(failed("no text blocks after repair", &errors, log));
    }
    Ok(ready(lesson, recheck.warnings, log))
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::Mutex;

    use super::*;
    use crate::ai::prompts::course_lesson_system;
    use crate::ai::recorded::{sse_text_response, RecordedClient};
    use crate::ai::{BoxFuture, Effort};

    const D2: &str = include_str!("../../../src/lesson/fixtures/lesson.d2.json");
    const D3: &str = include_str!("../../../src/lesson/fixtures/lesson.d3.json");
    const D4: &str = include_str!("../../../src/lesson/fixtures/lesson.d4.json");
    const D5: &str = include_str!("../../../src/lesson/fixtures/lesson.d5.json");
    const REFUSAL: &str = include_str!("../../tests/fixtures/sse/refusal.sse");
    const QUERY: &str = "Why do screens mix red, green and blue?";
    const MODEL: &str = "test-model";
    /// The index of the first activity block in the depth-2 fixture.
    const ACTIVITY: usize = 4;

    /// Answers with the queued checks and keeps the lessons it was shown.
    #[derive(Default)]
    struct StubValidator {
        checks: Mutex<VecDeque<LessonCheck>>,
        seen: Mutex<Vec<(Value, u8)>>,
    }

    impl StubValidator {
        fn new(checks: impl IntoIterator<Item = LessonCheck>) -> Self {
            Self {
                checks: Mutex::new(checks.into_iter().collect()),
                seen: Mutex::default(),
            }
        }

        fn calls(&self) -> usize {
            self.seen.lock().expect("lock").len()
        }
    }

    impl LessonValidator for StubValidator {
        fn validate<'a>(&'a self, lesson: &'a Value, depth: u8) -> BoxFuture<'a, Result<LessonCheck, GenError>> {
            Box::pin(async move {
                self.seen.lock().expect("lock").push((lesson.clone(), depth));
                let check = self.checks.lock().expect("lock").pop_front();
                Ok(check.expect("StubValidator: no check left"))
            })
        }
    }

    fn passing() -> LessonCheck {
        LessonCheck::default()
    }

    fn errors(paths: &[&str]) -> LessonCheck {
        let errors = paths.iter().map(|path| Issue {
            path: (*path).to_owned(),
            message: format!("wrong at {path}"),
        });
        LessonCheck {
            errors: errors.collect(),
            warnings: Vec::new(),
        }
    }

    fn fixture(text: &str) -> Value {
        serde_json::from_str(text).expect("fixture is JSON")
    }

    fn answer(lesson: &Value) -> String {
        sse_text_response(&lesson.to_string(), "end_turn")
    }

    /// The depth-2 fixture with a multiple-choice activity the schema rejects.
    fn with_bad_activity() -> Value {
        let mut lesson = fixture(D2);
        lesson["blocks"][ACTIVITY]["activity"]["difficulty"] = json!(9);
        lesson
    }

    async fn generate(
        client: &RecordedClient,
        validator: &StubValidator,
        depth: u8,
    ) -> Result<LessonOutcome, GenError> {
        generate_lesson_d23(client, validator, MODEL, QUERY, depth, &|_| {}).await
    }

    fn expect_ready(outcome: LessonOutcome) -> (Value, Vec<Issue>, Vec<LogEntry>) {
        match outcome {
            LessonOutcome::Ready { lesson, warnings, log } => (lesson, warnings, log),
            LessonOutcome::Failed { reason, log } => panic!("failed: {reason}: {log:?}"),
        }
    }

    fn expect_failed(outcome: LessonOutcome) -> (String, Vec<LogEntry>) {
        match outcome {
            LessonOutcome::Failed { reason, log } => {
                assert_eq!(log.iter().filter(|entry| entry.level == "error").count(), 1);
                (reason, log)
            }
            LessonOutcome::Ready { log, .. } => panic!("ready: {log:?}"),
        }
    }

    fn messages(log: &[LogEntry]) -> Vec<(&str, &str)> {
        log.iter().map(|entry| (entry.level, entry.message.as_str())).collect()
    }

    #[tokio::test]
    async fn a_valid_lesson_is_returned_after_one_planner_request() {
        let client = RecordedClient::new([answer(&fixture(D2))]);
        let validator = StubValidator::new([passing()]);
        let phases = Mutex::new(Vec::new());
        let on_phase = |phase| phases.lock().expect("lock").push(phase);

        let outcome = generate_lesson_d23(&client, &validator, MODEL, QUERY, 2, &on_phase)
            .await
            .expect("generated");

        assert_eq!(
            outcome,
            LessonOutcome::Ready {
                lesson: fixture(D2),
                warnings: Vec::new(),
                log: Vec::new(),
            }
        );
        assert_eq!(
            client.requests(),
            [AiRequest {
                role: Role::Planner,
                model: MODEL.to_owned(),
                effort: Effort::High,
                system: lesson_system(2),
                user: QUERY.to_owned(),
                images: vec![],
                schema: Some(fixture(SCHEMA_D2)),
            }]
        );
        assert_eq!(*validator.seen.lock().expect("lock"), [(fixture(D2), 2)]);
        assert_eq!(*phases.lock().expect("lock"), [Phase::Writing, Phase::Validating]);
    }

    #[tokio::test]
    async fn depth_three_uses_its_own_schema_and_prompt() {
        let client = RecordedClient::new([answer(&fixture(D3))]);
        let validator = StubValidator::new([passing()]);

        let outcome = generate(&client, &validator, 3).await.expect("generated");

        expect_ready(outcome);
        let requests = client.requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].schema, Some(fixture(SCHEMA_D3)));
        assert_eq!(requests[0].system, lesson_system(3));
    }

    #[tokio::test]
    async fn other_depths_are_an_error_and_send_nothing() {
        for depth in [0, 1, 4, 5, 255] {
            let client = RecordedClient::default();
            let result = generate(&client, &StubValidator::default(), depth).await;

            assert!(matches!(result, Err(GenError::Validator(_))), "{depth}");
            assert!(client.requests().is_empty(), "{depth}");
        }
    }

    #[tokio::test]
    async fn a_course_lesson_is_a_writer_request_with_its_depths_schema() {
        for (depth, text, schema) in [(4, D4, SCHEMA_D4), (5, D5, SCHEMA_D5)] {
            let client = RecordedClient::new([answer(&fixture(text))]);
            let validator = StubValidator::new([passing()]);
            let request = AiRequest {
                role: Role::Writer,
                model: MODEL.to_owned(),
                effort: Role::Writer.default_effort(),
                system: course_lesson_system(depth),
                user: QUERY.to_owned(),
                images: vec![],
                schema: None,
            };

            let outcome = generate_lesson(&client, &validator, request.clone(), depth, &|_| {})
                .await
                .expect("generated");

            assert_eq!(expect_ready(outcome).0, fixture(text));
            assert_eq!(
                client.requests(),
                [AiRequest {
                    images: vec![],
                    schema: Some(fixture(schema)),
                    ..request
                }]
            );
            assert_eq!(*validator.seen.lock().expect("lock"), [(fixture(text), depth)]);
        }
    }

    #[tokio::test]
    async fn the_validators_warnings_are_returned_and_logged() {
        let client = RecordedClient::new([answer(&fixture(D2))]);
        let warnings = errors(&["/blocks"]).errors;
        let validator = StubValidator::new([LessonCheck {
            errors: Vec::new(),
            warnings: warnings.clone(),
        }]);

        let (_, returned, log) = expect_ready(generate(&client, &validator, 2).await.expect("generated"));

        assert_eq!(returned, warnings);
        assert_eq!(messages(&log), [("info", "wrong at /blocks")]);
    }

    #[tokio::test]
    async fn a_schema_failure_gets_one_repair_request_with_the_errors_and_the_json() {
        let invalid = with_bad_activity();
        let client = RecordedClient::new([answer(&invalid), answer(&fixture(D2))]);
        // The invalid lesson never reaches the validator.
        let validator = StubValidator::new([passing()]);

        let (lesson, _, log) = expect_ready(generate(&client, &validator, 2).await.expect("generated"));

        assert_eq!(lesson, fixture(D2));
        assert_eq!(validator.calls(), 1);
        assert_eq!(messages(&log), [("warn", "repair call")]);
        let requests = client.requests();
        assert_eq!(requests.len(), 2);
        let user = &requests[1].user;
        assert!(user.starts_with(QUERY));
        assert!(user.contains(&invalid.to_string()));
        assert!(user.contains("\n- /blocks/4/activity/difficulty: "), "{user}");
        assert!(user.ends_with("Return the whole corrected lesson as JSON."));
        assert_eq!(
            AiRequest {
                user: QUERY.to_owned(),
                ..requests[1].clone()
            },
            requests[0]
        );
    }

    #[tokio::test]
    async fn the_validators_errors_also_lead_to_a_repair() {
        let client = RecordedClient::new([answer(&fixture(D2)), answer(&fixture(D2))]);
        let validator = StubValidator::new([errors(&["/blocks/4/activity/options"]), passing()]);

        expect_ready(generate(&client, &validator, 2).await.expect("generated"));

        assert_eq!(client.requests().len(), 2);
        assert!(client.requests()[1]
            .user
            .contains("wrong at /blocks/4/activity/options"));
    }

    #[tokio::test]
    async fn a_still_invalid_activity_block_is_dropped_and_logged() {
        let invalid = with_bad_activity();
        let client = RecordedClient::new([answer(&invalid), answer(&invalid)]);
        let validator = StubValidator::new([passing()]);

        let (lesson, _, log) = expect_ready(generate(&client, &validator, 2).await.expect("generated"));

        let mut expected = fixture(D2);
        expected["blocks"].as_array_mut().expect("blocks").remove(ACTIVITY);
        assert_eq!(lesson, expected);
        assert_eq!(client.requests().len(), 2);
        assert_eq!(
            messages(&log),
            [("warn", "repair call"), ("warn", "dropped an invalid block")]
        );
        assert_eq!(log[1].detail["path"], "/blocks/4");
        assert_eq!(log[1].detail["errors"][0]["path"], "/blocks/4/activity/difficulty");
    }

    #[tokio::test]
    async fn one_assessment_item_the_schema_rejects_is_dropped_alone() {
        let mut invalid = fixture(D3);
        let blocks = invalid["blocks"].as_array().expect("blocks");
        let assessment = blocks
            .iter()
            .position(|block| block["kind"] == "assessment")
            .expect("the depth-3 fixture has an assessment");
        let items = blocks[assessment]["activities"].as_array().expect("items").len();
        invalid["blocks"][assessment]["activities"][1]["difficulty"] = json!(9);
        let client = RecordedClient::new([answer(&invalid), answer(&invalid)]);
        let validator = StubValidator::new([passing()]);

        let (lesson, _, log) = expect_ready(generate(&client, &validator, 3).await.expect("generated"));

        let kept = lesson["blocks"][assessment]["activities"].as_array().expect("items");
        assert_eq!(kept.len(), items - 1);
        assert_eq!(log[1].detail["path"], format!("/blocks/{assessment}/activities/1"));
    }

    #[tokio::test]
    async fn count_errors_keep_the_lesson_and_are_logged_once() {
        let client = RecordedClient::new([answer(&fixture(D2)), answer(&fixture(D2))]);
        let validator = StubValidator::new([errors(&["/blocks"]), errors(&["/blocks"]), errors(&["/blocks"])]);

        let (lesson, _, log) = expect_ready(generate(&client, &validator, 2).await.expect("generated"));

        assert_eq!(lesson, fixture(D2));
        assert_eq!(client.requests().len(), 2);
        assert_eq!(messages(&log), [("warn", "repair call"), ("warn", "wrong at /blocks")]);
    }

    #[tokio::test]
    async fn an_error_that_survives_dropping_fails_without_another_call() {
        let client = RecordedClient::new([answer(&fixture(D2)), answer(&fixture(D2))]);
        let bad = || errors(&["/blocks/4/activity/key"]);
        let validator = StubValidator::new([bad(), bad(), bad()]);

        let (reason, _) = expect_failed(generate(&client, &validator, 2).await.expect("generated"));

        assert_eq!(reason, "still invalid after dropping blocks");
        assert_eq!(client.requests().len(), 2);
        assert_eq!(validator.calls(), 3);
    }

    #[tokio::test]
    async fn an_error_outside_the_blocks_fails() {
        let client = RecordedClient::new([answer(&fixture(D2)), answer(&fixture(D2))]);
        let validator = StubValidator::new([errors(&["/summary"]), errors(&["/summary"])]);

        let (reason, _) = expect_failed(generate(&client, &validator, 2).await.expect("generated"));

        assert_eq!(reason, "the lesson is invalid outside its blocks");
    }

    #[tokio::test]
    async fn a_lesson_with_no_text_block_left_fails() {
        let mut invalid = fixture(D2);
        for block in invalid["blocks"].as_array_mut().expect("blocks") {
            if block["kind"] == "text" {
                block["narrate"] = json!("yes");
            }
        }
        let client = RecordedClient::new([answer(&invalid), answer(&invalid)]);
        let validator = StubValidator::new([passing()]);

        let (reason, log) = expect_failed(generate(&client, &validator, 2).await.expect("generated"));

        assert_eq!(reason, "no text blocks after repair");
        let drops = log.iter().filter(|entry| entry.message == "dropped an invalid block");
        assert_eq!(drops.count(), 3);
    }

    #[tokio::test]
    async fn json_that_does_not_parse_after_repair_fails() {
        let broken = sse_text_response("{\"title\": ", "end_turn");
        let client = RecordedClient::new([broken.clone(), broken]);

        let outcome = generate(&client, &StubValidator::default(), 2)
            .await
            .expect("generated");

        let (reason, log) = expect_failed(outcome);
        assert_eq!(reason, "no usable lesson after repair");
        assert_eq!(log[1].detail["errors"][0]["path"], "");
        assert_eq!(client.requests().len(), 2);
        assert!(client.requests()[1].user.contains("\n- : not valid JSON: "));
    }

    #[tokio::test]
    async fn a_refusal_fails_without_a_repair_call() {
        let client = RecordedClient::new([REFUSAL]);

        let result = generate(&client, &StubValidator::default(), 2).await;

        assert!(matches!(result, Err(GenError::Refused(category)) if category == "cyber"));
        assert_eq!(client.requests().len(), 1);
    }

    #[tokio::test]
    async fn a_refusal_without_details_is_unknown() {
        let client = RecordedClient::new([sse_text_response("", "refusal")]);

        let result = generate(&client, &StubValidator::default(), 2).await;

        assert!(matches!(result, Err(GenError::Refused(category)) if category == "unknown"));
    }

    #[tokio::test]
    async fn max_tokens_goes_to_repair_even_when_the_text_parses() {
        let cut_off = sse_text_response(&fixture(D2).to_string(), "max_tokens");
        let client = RecordedClient::new([cut_off, answer(&fixture(D2))]);
        let validator = StubValidator::new([passing()]);

        expect_ready(generate(&client, &validator, 2).await.expect("generated"));

        assert_eq!(client.requests().len(), 2);
        assert_eq!(validator.calls(), 1);
        assert!(client.requests()[1].user.contains("cut off at max_tokens"));
    }
}
