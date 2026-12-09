//! Course plans for depths 4 and 5 (spec: Platform & Stack » Generation pipeline, step 4): one
//! `planner` call, the JSON Schema, then [`check_plan`], with one repair call for what is invalid.

use std::collections::HashSet;

use serde_json::{json, Value};

use super::lesson::{response_json, send, Schema};
use super::repair;
use super::{GenError, Issue, LogEntry, Phase};
use crate::ai::prompts::{level, plan_system};
use crate::ai::{AiClient, AiRequest, MessageResult, Role};

const SCHEMA_D4: &str = include_str!("../../../schemas/course-plan.d4.json");
const SCHEMA_D5: &str = include_str!("../../../schemas/course-plan.d5.json");

const MAX_SUMMARY_WORDS: usize = 80;
const MAX_KEY_LENGTH: usize = 40;

#[derive(Debug, Clone, PartialEq)]
pub enum PlanOutcome {
    Ready { plan: Value, log: Vec<LogEntry> },
    Failed { reason: String, log: Vec<LogEntry> },
}

fn issue(path: impl Into<String>, message: impl Into<String>) -> Issue {
    Issue {
        path: path.into(),
        message: message.into(),
    }
}

fn items(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn outside(count: usize, [min, max]: [u32; 2]) -> bool {
    u32::try_from(count).map_or(true, |count| count < min || count > max)
}

fn bounds([min, max]: [u32; 2]) -> String {
    if min == max {
        min.to_string()
    } else {
        format!("{min} to {max}")
    }
}

/// `[a-z0-9-]{1,40}`.
fn is_key(key: &str) -> bool {
    (1..=MAX_KEY_LENGTH).contains(&key.len())
        && key
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

/// Reports the entries of an `objectiveKeys` array that name no objective.
fn check_references(keys: &Value, path: &str, known: &HashSet<&str>, issues: &mut Vec<Issue>) {
    for (index, key) in items(keys).iter().enumerate() {
        let key = key.as_str().unwrap_or_default();
        if !known.contains(key) {
            issues.push(issue(
                format!("{path}/{index}"),
                format!("The course has no objective \"{key}\"."),
            ));
        }
    }
}

/// What the plan's JSON Schema cannot express: counts, key references and the depth's rules.
///
/// # Panics
///
/// When the manifest has no such depth.
pub fn check_plan(plan: &Value, depth: u8) -> Vec<Issue> {
    let level = level(depth);
    let mut issues = Vec::new();

    let words = plan["summary"].as_str().unwrap_or_default().split_whitespace().count();
    if words > MAX_SUMMARY_WORDS {
        issues.push(issue(
            "/summary",
            format!("The summary must be at most {MAX_SUMMARY_WORDS} words, not {words}."),
        ));
    }

    let objectives = items(&plan["objectives"]);
    if outside(objectives.len(), level.course_objectives) {
        issues.push(issue(
            "/objectives",
            format!(
                "Depth {depth} needs {} course objectives, not {}.",
                bounds(level.course_objectives),
                objectives.len()
            ),
        ));
    }
    let mut known = HashSet::new();
    for (index, objective) in objectives.iter().enumerate() {
        let key = objective["key"].as_str().unwrap_or_default();
        let path = format!("/objectives/{index}/key");
        if !is_key(key) {
            issues.push(issue(
                path.clone(),
                format!("The objective key \"{key}\" does not match [a-z0-9-]{{1,40}}."),
            ));
        }
        if !known.insert(key) {
            issues.push(issue(
                path,
                format!("The objective key \"{key}\" is used more than once."),
            ));
        }
    }

    let modules = items(&plan["modules"]);
    if outside(modules.len(), level.modules) {
        issues.push(issue(
            "/modules",
            format!(
                "Depth {depth} needs {} modules, not {}.",
                bounds(level.modules),
                modules.len()
            ),
        ));
    }
    for (m, module) in modules.iter().enumerate() {
        let lessons = items(&module["lessons"]);
        if outside(lessons.len(), level.lessons_per_module) {
            issues.push(issue(
                format!("/modules/{m}/lessons"),
                format!(
                    "Depth {depth} needs {} lessons in a module, not {}.",
                    bounds(level.lessons_per_module),
                    lessons.len()
                ),
            ));
        }
        for (l, lesson) in lessons.iter().enumerate() {
            let path = format!("/modules/{m}/lessons/{l}");
            check_references(
                &lesson["objectiveKeys"],
                &format!("{path}/objectiveKeys"),
                &known,
                &mut issues,
            );
            for (index, kind) in items(&lesson["plannedActivityTypes"]).iter().enumerate() {
                let kind = kind.as_str().unwrap_or_default();
                if !level.allowed_activity_types.iter().any(|allowed| allowed == kind) {
                    issues.push(issue(
                        format!("{path}/plannedActivityTypes/{index}"),
                        format!("Depth {depth} does not allow \"{kind}\" activities."),
                    ));
                }
            }
            if !lesson["estimatedMinutes"].as_f64().is_some_and(|minutes| minutes > 0.0) {
                issues.push(issue(
                    format!("{path}/estimatedMinutes"),
                    "estimatedMinutes must be more than 0.",
                ));
            }
        }
    }

    let assessment = &plan["finalAssessment"];
    check_references(
        &assessment["objectiveKeys"],
        "/finalAssessment/objectiveKeys",
        &known,
        &mut issues,
    );
    let [min, max] = level.final_assessment_items.map(i64::from);
    let count = assessment["itemCount"].as_i64();
    if !count.is_some_and(|count| (min..=max).contains(&count)) {
        issues.push(issue(
            "/finalAssessment/itemCount",
            format!(
                "Depth {depth} needs {} final assessment items, not {}.",
                bounds(level.final_assessment_items),
                assessment["itemCount"]
            ),
        ));
    }

    if !level.project && plan.get("project").is_some() {
        issues.push(issue("/project", format!("Depth {depth} has no project.")));
    }

    issues
}

/// The plan in a response, or everything wrong with it. [`check_plan`] only sees a plan that fits the
/// JSON Schema.
fn checked(schema: &Schema, response: &MessageResult, depth: u8) -> Result<Value, Vec<Issue>> {
    let plan = response_json(response).map_err(|issue| vec![issue])?;
    let mut errors = schema.errors(&plan);
    if errors.is_empty() {
        errors = check_plan(&plan, depth);
    }
    if errors.is_empty() {
        Ok(plan)
    } else {
        Err(errors)
    }
}

/// Plans a depth-4 or depth-5 course for `query`. It costs one call, or two when the first answer is
/// invalid; a plan that is still invalid then fails, as no part of it can be dropped.
pub async fn generate_plan(
    client: &dyn AiClient,
    model: &str,
    query: &str,
    depth: u8,
    on_phase: &(dyn Fn(Phase) + Send + Sync),
) -> Result<PlanOutcome, GenError> {
    let text = match depth {
        4 => SCHEMA_D4,
        5 => SCHEMA_D5,
        _ => return Err(GenError::Validator(format!("no course plan schema for depth {depth}"))),
    };
    let (schema, checks) = Schema::load(text);
    let request = AiRequest {
        role: Role::Planner,
        model: model.to_owned(),
        effort: Role::Planner.default_effort(),
        system: plan_system(depth),
        user: query.to_owned(),
        images: vec![],
        schema: Some(schema),
    };

    on_phase(Phase::Writing);
    let response = send(client, request.clone(), &|_| {}).await?;
    on_phase(Phase::Validating);
    let mut result = checked(&checks, &response, depth);
    let mut log = Vec::new();
    if let Err(errors) = &result {
        let (repaired, entry) = repair::repair_once(client, &request, &response.text, errors, "course plan").await?;
        log.push(entry);
        result = checked(&checks, &repaired, depth);
    }

    Ok(match result {
        Ok(plan) => PlanOutcome::Ready { plan, log },
        Err(errors) => {
            let reason = "the course plan is still invalid after repair".to_owned();
            log.push(LogEntry {
                level: "error",
                message: reason.clone(),
                detail: json!({ "errors": errors }),
            });
            PlanOutcome::Failed { reason, log }
        }
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use crate::ai::recorded::{sse_text_response, RecordedClient};
    use crate::ai::Effort;

    const D4: &str = include_str!("../../../src/lesson/fixtures/course-plan.d4.json");
    const D5: &str = include_str!("../../../src/lesson/fixtures/course-plan.d5.json");
    const REFUSAL: &str = include_str!("../../tests/fixtures/sse/refusal.sse");
    const QUERY: &str = "How do tides work?";
    const MODEL: &str = "test-model";

    fn fixture(text: &str) -> Value {
        serde_json::from_str(text).expect("fixture is JSON")
    }

    fn answer(plan: &Value) -> String {
        sse_text_response(&plan.to_string(), "end_turn")
    }

    /// The depth-4 fixture with its module twice.
    fn two_modules() -> Value {
        let mut plan = fixture(D4);
        let module = plan["modules"][0].clone();
        plan["modules"].as_array_mut().expect("modules").push(module);
        plan
    }

    fn paths(issues: &[Issue]) -> Vec<&str> {
        issues.iter().map(|issue| issue.path.as_str()).collect()
    }

    fn messages(log: &[LogEntry]) -> Vec<(&str, &str)> {
        log.iter().map(|entry| (entry.level, entry.message.as_str())).collect()
    }

    async fn generate(client: &RecordedClient, depth: u8) -> Result<PlanOutcome, GenError> {
        generate_plan(client, MODEL, QUERY, depth, &|_| {}).await
    }

    #[test]
    fn the_fixtures_pass_the_check() {
        assert_eq!(check_plan(&fixture(D4), 4), []);
        assert_eq!(check_plan(&fixture(D5), 5), []);
    }

    #[test]
    fn a_second_module_is_an_error_at_depth_four() {
        assert_eq!(
            check_plan(&two_modules(), 4),
            [issue("/modules", "Depth 4 needs 1 modules, not 2.")]
        );
    }

    #[test]
    fn counts_outside_the_bounds_are_reported_where_they_are() {
        let mut plan = fixture(D5);
        plan["modules"].as_array_mut().expect("modules").truncate(2);
        plan["modules"][1]["lessons"]
            .as_array_mut()
            .expect("lessons")
            .truncate(2);
        plan["objectives"].as_array_mut().expect("objectives").truncate(3);
        plan["finalAssessment"] = json!({ "objectiveKeys": [], "itemCount": 14 });

        assert_eq!(
            paths(&check_plan(&plan, 5))
                .into_iter()
                .filter(|path| !path.contains("/objectiveKeys/"))
                .collect::<Vec<_>>(),
            [
                "/objectives",
                "/modules",
                "/modules/1/lessons",
                "/finalAssessment/itemCount"
            ]
        );
    }

    #[test]
    fn bad_keys_references_types_minutes_summary_and_project_are_reported() {
        let mut plan = fixture(D4);
        plan["summary"] = json!("word ".repeat(81));
        plan["objectives"][1]["key"] = plan["objectives"][0]["key"].clone();
        plan["objectives"][2]["key"] = json!("Not A Key");
        plan["modules"][0]["lessons"][0]["objectiveKeys"] = json!(["tidal-force", "unknown"]);
        plan["modules"][0]["lessons"][1] = json!({
            "title": "t", "objectiveKeys": [], "plannedActivityTypes": ["mcq", "code_lab"], "estimatedMinutes": 0
        });
        plan["modules"][0]["lessons"][2]["objectiveKeys"] = json!([]);
        plan["finalAssessment"] = json!({ "objectiveKeys": ["missing"], "itemCount": 16 });
        plan["project"] = json!({ "brief": "b" });

        assert_eq!(
            paths(&check_plan(&plan, 4)),
            [
                "/summary",
                "/objectives/1/key",
                "/objectives/2/key",
                "/modules/0/lessons/0/objectiveKeys/1",
                "/modules/0/lessons/1/plannedActivityTypes/1",
                "/modules/0/lessons/1/estimatedMinutes",
                "/finalAssessment/objectiveKeys/0",
                "/finalAssessment/itemCount",
                "/project",
            ]
        );
    }

    #[test]
    fn a_key_is_up_to_forty_lower_case_letters_digits_and_hyphens() {
        assert!(is_key("a-1"));
        assert!(is_key(&"a".repeat(40)));
        for key in ["", "A", "a b", "é", &"a".repeat(41)] {
            assert!(!is_key(key), "{key}");
        }
    }

    #[tokio::test]
    async fn a_valid_depth_five_plan_is_returned_after_one_planner_request() {
        let client = RecordedClient::new([answer(&fixture(D5))]);
        let phases = Mutex::new(Vec::new());
        let on_phase = |phase| phases.lock().expect("lock").push(phase);

        let outcome = generate_plan(&client, MODEL, QUERY, 5, &on_phase)
            .await
            .expect("generated");

        assert_eq!(
            outcome,
            PlanOutcome::Ready {
                plan: fixture(D5),
                log: Vec::new(),
            }
        );
        assert_eq!(
            client.requests(),
            [AiRequest {
                role: Role::Planner,
                model: MODEL.to_owned(),
                effort: Effort::High,
                system: plan_system(5),
                user: QUERY.to_owned(),
                images: vec![],
                schema: Some(fixture(SCHEMA_D5)),
            }]
        );
        assert_eq!(*phases.lock().expect("lock"), [Phase::Writing, Phase::Validating]);
    }

    #[tokio::test]
    async fn an_invalid_plan_gets_one_repair_request_with_the_errors_and_the_json() {
        let invalid = two_modules();
        let client = RecordedClient::new([answer(&invalid), answer(&fixture(D4))]);

        let outcome = generate(&client, 4).await.expect("generated");

        let PlanOutcome::Ready { plan, log } = outcome else {
            panic!("failed: {outcome:?}");
        };
        assert_eq!(plan, fixture(D4));
        assert_eq!(messages(&log), [("warn", "repair call")]);
        let requests = client.requests();
        assert_eq!(requests.len(), 2);
        assert_eq!(requests[0].schema, Some(fixture(SCHEMA_D4)));
        let user = &requests[1].user;
        assert!(user.starts_with(QUERY));
        assert!(user.contains(&invalid.to_string()));
        assert!(user.contains("\n- /modules: Depth 4 needs 1 modules, not 2."), "{user}");
        assert!(user.ends_with("Return the whole corrected course plan as JSON."));
        assert_eq!(
            AiRequest {
                user: QUERY.to_owned(),
                ..requests[1].clone()
            },
            requests[0]
        );
    }

    #[tokio::test]
    async fn a_plan_that_is_still_invalid_fails() {
        let client = RecordedClient::new([answer(&two_modules()), answer(&two_modules())]);

        let outcome = generate(&client, 4).await.expect("generated");

        let PlanOutcome::Failed { reason, log } = outcome else {
            panic!("ready: {outcome:?}");
        };
        assert_eq!(reason, "the course plan is still invalid after repair");
        assert_eq!(messages(&log), [("warn", "repair call"), ("error", reason.as_str())]);
        assert_eq!(log[1].detail["errors"][0]["path"], "/modules");
        assert_eq!(client.requests().len(), 2);
    }

    #[tokio::test]
    async fn a_schema_failure_and_a_cut_off_answer_go_to_repair() {
        let mut off_schema = fixture(D4);
        off_schema["project"] = json!({ "brief": "b" });
        for (first, error) in [
            (answer(&off_schema), "project"),
            (
                sse_text_response(&fixture(D4).to_string(), "max_tokens"),
                "cut off at max_tokens",
            ),
        ] {
            let client = RecordedClient::new([first, answer(&fixture(D4))]);

            let outcome = generate(&client, 4).await.expect("generated");

            assert!(matches!(outcome, PlanOutcome::Ready { .. }), "{error}");
            let requests = client.requests();
            let (_, errors) = requests[1].user.split_once("## Errors").expect("lists errors");
            assert!(errors.contains(error), "{errors}");
        }
    }

    #[tokio::test]
    async fn a_refusal_fails_without_a_repair_call() {
        let client = RecordedClient::new([REFUSAL]);

        let result = generate(&client, 5).await;

        assert!(matches!(result, Err(GenError::Refused(category)) if category == "cyber"));
        assert_eq!(client.requests().len(), 1);
    }

    #[tokio::test]
    async fn other_depths_are_an_error_and_send_nothing() {
        for depth in [0, 1, 2, 3, 6] {
            let client = RecordedClient::default();

            let result = generate(&client, depth).await;

            assert!(matches!(result, Err(GenError::Validator(_))), "{depth}");
            assert!(client.requests().is_empty(), "{depth}");
        }
    }
}
