//! Rubric grading of a written answer by the grader role (spec: Scope & Budget » Activity
//! framework: shared base contract). `src/activities/core/aiGrade.ts` is the other side.

use serde::{Deserialize, Serialize};
use serde_json::{Number, Value};

use super::prompts::grader_system;
use super::{Ai, AiClient, AiRequest, Role, StopReason};
use crate::db::commands::with_conn;
use crate::db::Db;
use crate::settings;

const SCHEMA: &str = include_str!("../../../schemas/ai-grade-response.json");
const MAX_MISCONCEPTIONS: usize = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Criterion {
    pub key: String,
    pub criterion: String,
    pub points: Number,
}

/// Sent to the model as the user message, under the same keys.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiGradeRequest {
    pub activity_type: String,
    pub prompt: String,
    pub rubric: Vec<Criterion>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reference_answer: Option<String>,
    pub learner_answer: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Level {
    Met,
    Partial,
    NotMet,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CriterionGrade {
    pub key: String,
    pub level: Level,
    pub comment: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AiGradeResponse {
    pub criteria: Vec<CriterionGrade>,
    pub overall_feedback: String,
    pub misconceptions: Vec<String>,
}

/// What the front end receives: the grade and the model that gave it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GradeReply {
    #[serde(flatten)]
    pub response: AiGradeResponse,
    pub model: String,
}

/// One criterion key each, whatever the order.
fn sorted<'a>(keys: impl Iterator<Item = &'a String>) -> Vec<&'a String> {
    let mut keys: Vec<_> = keys.collect();
    keys.sort();
    keys
}

/// Makes one grader call. A response that does not fit the schema, or does not grade exactly the
/// rubric's criteria, is an error.
pub async fn grade(client: &dyn AiClient, model: String, req: AiGradeRequest) -> Result<GradeReply, String> {
    let schema: Value = serde_json::from_str(SCHEMA).map_err(|error| error.to_string())?;
    let request = AiRequest {
        role: Role::Grader,
        model,
        effort: Role::Grader.default_effort(),
        system: grader_system(),
        user: serde_json::to_string(&req).map_err(|error| error.to_string())?,
        images: vec![],
        schema: Some(schema),
    };
    let result = client.send(request, &|_| {}).await.map_err(|error| error.to_string())?;
    match result.stop_reason {
        StopReason::Refusal => return Err("the grader refused to grade this answer".to_owned()),
        StopReason::MaxTokens => return Err("the grade was cut off at max_tokens".to_owned()),
        _ => {}
    }

    let mut response: AiGradeResponse =
        serde_json::from_str(&result.text).map_err(|error| format!("the grade does not fit its schema: {error}"))?;
    if sorted(response.criteria.iter().map(|grade| &grade.key)) != sorted(req.rubric.iter().map(|item| &item.key)) {
        return Err("the grade's criteria are not the rubric's".to_owned());
    }
    response.misconceptions.truncate(MAX_MISCONCEPTIONS);
    Ok(GradeReply {
        response,
        model: result.model,
    })
}

/// [`grade`] with the grader model from the settings. The database lock is released before the call.
async fn grade_with_settings(client: &dyn AiClient, db: &Db, req: AiGradeRequest) -> Result<GradeReply, String> {
    let model = with_conn(db, |conn| settings::model_for(conn, Role::Grader))?;
    grade(client, model, req).await
}

#[tauri::command]
pub async fn grade_with_ai(
    ai: tauri::State<'_, Ai>,
    db: tauri::State<'_, Db>,
    request: AiGradeRequest,
) -> Result<GradeReply, String> {
    grade_with_settings(ai.0.as_ref(), &db, request).await
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::ai::recorded::{sse_text_response, RecordedClient};
    use crate::ai::Effort;
    use crate::db::test_support::memory_db;

    /// The request as the webview sends it.
    fn request_json() -> Value {
        json!({
            "activityType": "free_response",
            "prompt": "Why is the sky blue?",
            "rubric": [
                {"key": "scattering", "criterion": "Names scattering.", "points": 2},
                {"key": "wavelength", "criterion": "Says short waves scatter more.", "points": 1},
            ],
            "referenceAnswer": "Rayleigh scattering.",
            "learnerAnswer": "Air scatters blue light the most.",
        })
    }

    fn request() -> AiGradeRequest {
        serde_json::from_value(request_json()).expect("a valid request")
    }

    fn response_json() -> Value {
        json!({
            "criteria": [
                {"key": "wavelength", "level": "partial", "comment": "Only blue is mentioned."},
                {"key": "scattering", "level": "met", "comment": "Yes."},
            ],
            "overallFeedback": "Good.",
            "misconceptions": [],
        })
    }

    fn client(text: &str, stop_reason: &str) -> RecordedClient {
        RecordedClient::new([sse_text_response(text, stop_reason)])
    }

    async fn graded(response: &Value) -> Result<GradeReply, String> {
        let client = client(&response.to_string(), "end_turn");
        grade(&client, "grader-model".to_owned(), request()).await
    }

    #[tokio::test]
    async fn returns_the_grade_and_the_model_that_gave_it() {
        let reply = graded(&response_json()).await.expect("graded");

        let mut expected = response_json();
        // The model that served the recorded response, not the one requested.
        expected["model"] = json!("claude-opus-5-5");
        assert_eq!(serde_json::to_value(reply).expect("serializable"), expected);
    }

    #[tokio::test]
    async fn the_request_uses_the_grader_role_low_effort_the_set_model_and_the_schema() {
        let db = memory_db();
        settings::update(&db.conn().expect("lock"), "models.grader", &json!("another-model")).expect("stored");
        let client = client(&response_json().to_string(), "end_turn");

        grade_with_settings(&client, &db, request()).await.expect("graded");

        let sent = client.requests();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].role, Role::Grader);
        assert_eq!(sent[0].effort, Effort::Low);
        assert_eq!(sent[0].model, "another-model");
        assert_eq!(sent[0].system, grader_system());
        assert_eq!(
            sent[0].schema,
            Some(serde_json::from_str(include_str!("../../../schemas/ai-grade-response.json")).expect("JSON"))
        );
        assert_eq!(
            serde_json::from_str::<Value>(&sent[0].user).expect("JSON"),
            request_json()
        );
    }

    #[tokio::test]
    async fn an_absent_reference_answer_is_not_sent() {
        let mut without = request();
        without.reference_answer = None;
        let client = client(&response_json().to_string(), "end_turn");

        grade(&client, "grader-model".to_owned(), without)
            .await
            .expect("graded");

        assert!(!client.requests()[0].user.contains("referenceAnswer"));
    }

    #[tokio::test]
    async fn keeps_only_the_first_three_misconceptions() {
        let mut response = response_json();
        response["misconceptions"] = json!(["a", "b", "c", "d"]);

        let reply = graded(&response).await.expect("graded");

        assert_eq!(reply.response.misconceptions, ["a", "b", "c"]);
    }

    #[tokio::test]
    async fn criteria_that_are_not_the_rubric_s_are_an_error() {
        let one = |key: &str| json!({"key": key, "level": "met", "comment": ""});
        for criteria in [
            json!([]),
            json!([one("scattering")]),
            json!([one("scattering"), one("colour")]),
            json!([one("scattering"), one("wavelength"), one("colour")]),
            json!([one("scattering"), one("wavelength"), one("wavelength")]),
        ] {
            let mut response = response_json();
            response["criteria"] = criteria.clone();

            let error = graded(&response).await.expect_err("rejected");

            assert!(error.contains("rubric"), "{criteria}: {error}");
        }
    }

    #[tokio::test]
    async fn a_response_that_does_not_fit_the_schema_is_an_error() {
        let broken: [fn(&mut Value); 4] = [
            |response| response["criteria"][0]["level"] = json!("mostly"),
            |response| response["criteria"][0]["score"] = json!(1),
            |response| response["extra"] = json!(true),
            |response| {
                response.as_object_mut().expect("object").remove("overallFeedback");
            },
        ];
        for change in broken {
            let mut response = response_json();
            change(&mut response);

            let error = graded(&response).await.expect_err("rejected");

            assert!(error.contains("schema"), "{response}: {error}");
        }
    }

    #[tokio::test]
    async fn a_refusal_or_a_cut_off_response_is_an_error_even_if_its_text_parses() {
        for (stop_reason, word) in [("refusal", "refused"), ("max_tokens", "cut off")] {
            let client = client(&response_json().to_string(), stop_reason);

            let error = grade(&client, "grader-model".to_owned(), request())
                .await
                .expect_err("rejected");

            assert!(error.contains(word), "{error}");
        }
    }
}
