//! The `validate_lesson` round trip (spec: Platform & Stack » Generation pipeline, step 5): the
//! backend emits `gen://validate`, the webview runs `validateLesson()` and answers with the
//! `validate_lesson_result` command (`src/ipc/gen.ts`).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

use super::{GenError, LessonCheck, LessonProfile, LessonValidator};
use crate::ai::BoxFuture;
use crate::db::new_id;

const EVENT: &str = "gen://validate";
/// PLACEHOLDER: how long the webview has to answer, long enough for a code lab's pre-save check
/// to run its code (DECISIONS.md, #37).
const TIMEOUT: Duration = Duration::from_secs(120);

/// The payload of `gen://validate`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidateRequest {
    pub request_id: String,
    pub depth: u8,
    /// `"remedial"` for a remedial lesson, whose limits are not a depth's; absent otherwise, so a
    /// depth's request keeps its old shape.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile: Option<&'static str>,
    pub lesson: Value,
}

/// The requests still waiting for the webview. Tauri managed state, as an `Arc`.
#[derive(Default)]
pub struct PendingValidations(Mutex<HashMap<String, oneshot::Sender<LessonCheck>>>);

impl PendingValidations {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, oneshot::Sender<LessonCheck>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Hands the webview's answer to the request that is waiting for it.
    pub fn answer(&self, request_id: &str, check: LessonCheck) -> Result<(), String> {
        let unknown = || format!("no validation is waiting for request {request_id}");
        let sender = self.lock().remove(request_id).ok_or_else(unknown)?;
        sender.send(check).map_err(|_| unknown())
    }
}

type SendRequest = Box<dyn Fn(ValidateRequest) -> Result<(), String> + Send + Sync>;

/// A [`LessonValidator`] that asks the webview.
pub struct IpcValidator {
    send: SendRequest,
    pending: Arc<PendingValidations>,
    timeout: Duration,
}

impl IpcValidator {
    pub fn new(app: AppHandle, pending: Arc<PendingValidations>) -> Self {
        let send = move |request| app.emit(EVENT, request).map_err(|error| error.to_string());
        Self::with_send(Box::new(send), pending, TIMEOUT)
    }

    /// With the sending injected, so tests need no Tauri app.
    pub(super) fn with_send(send: SendRequest, pending: Arc<PendingValidations>, timeout: Duration) -> Self {
        Self { send, pending, timeout }
    }
}

impl LessonValidator for IpcValidator {
    fn validate<'a>(
        &'a self,
        lesson: &'a Value,
        profile: LessonProfile,
    ) -> BoxFuture<'a, Result<LessonCheck, GenError>> {
        Box::pin(async move {
            let request_id = new_id();
            let (sender, receiver) = oneshot::channel();
            // Before sending: the answer can arrive at once.
            self.pending.lock().insert(request_id.clone(), sender);
            let sent = (self.send)(ValidateRequest {
                request_id: request_id.clone(),
                depth: profile.depth(),
                profile: matches!(profile, LessonProfile::Remedial).then_some("remedial"),
                lesson: lesson.clone(),
            });
            let result = match sent {
                Ok(()) => match tokio::time::timeout(self.timeout, receiver).await {
                    Ok(Ok(check)) => Ok(check),
                    _ => Err("the lesson validator did not answer".to_owned()),
                },
                Err(error) => Err(format!("the lesson could not be sent to the validator: {error}")),
            };
            self.pending.lock().remove(&request_id);
            result.map_err(GenError::Validator)
        })
    }
}

#[tauri::command]
pub fn validate_lesson_result(
    pending: tauri::State<'_, Arc<PendingValidations>>,
    request_id: String,
    result: LessonCheck,
) -> Result<(), String> {
    pending.answer(&request_id, result)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::gen::Issue;

    fn check() -> LessonCheck {
        LessonCheck {
            errors: vec![Issue {
                path: "/blocks".to_owned(),
                message: "too few".to_owned(),
            }],
            warnings: Vec::new(),
        }
    }

    fn validator(send: SendRequest, pending: &Arc<PendingValidations>, timeout: Duration) -> IpcValidator {
        IpcValidator::with_send(send, Arc::clone(pending), timeout)
    }

    #[tokio::test]
    async fn an_answer_resolves_the_waiting_request() {
        let pending = Arc::new(PendingValidations::default());
        let (requests, mut received) = tokio::sync::mpsc::unbounded_channel();
        let send: SendRequest = Box::new(move |request| requests.send(request).map_err(|error| error.to_string()));
        let validator = validator(send, &pending, Duration::from_secs(10));
        let lesson = json!({ "title": "t" });

        let webview = async {
            let request: ValidateRequest = received.recv().await.expect("a request");
            assert_eq!(
                serde_json::to_value(&request).expect("serializable"),
                json!({ "requestId": request.request_id, "depth": 3, "lesson": { "title": "t" } })
            );
            pending.answer(&request.request_id, check()).expect("waiting");
            request.request_id
        };
        let (result, request_id) = tokio::join!(validator.validate(&lesson, LessonProfile::Depth(3)), webview);

        assert_eq!(result.expect("answered"), check());
        assert!(pending.answer(&request_id, check()).is_err(), "answered twice");
    }

    #[tokio::test]
    async fn a_remedial_request_names_its_profile_beside_the_schema_depth() {
        let pending = Arc::new(PendingValidations::default());
        let (requests, mut received) = tokio::sync::mpsc::unbounded_channel();
        let send: SendRequest = Box::new(move |request| requests.send(request).map_err(|error| error.to_string()));
        let validator = validator(send, &pending, Duration::from_millis(10));

        let _ = validator.validate(&json!({}), LessonProfile::Remedial).await;

        let request = received.recv().await.expect("a request");
        assert_eq!(
            serde_json::to_value(&request).expect("serializable"),
            json!({ "requestId": request.request_id, "depth": 3, "profile": "remedial", "lesson": {} })
        );
    }

    #[tokio::test]
    async fn no_answer_in_time_is_an_error_and_forgets_the_request() {
        let pending = Arc::new(PendingValidations::default());
        let validator = validator(Box::new(|_| Ok(())), &pending, Duration::from_millis(10));

        let result = validator.validate(&json!({}), LessonProfile::Depth(2)).await;

        assert!(matches!(result, Err(GenError::Validator(reason)) if reason == "the lesson validator did not answer"));
        assert!(pending.lock().is_empty());
    }

    #[tokio::test]
    async fn a_request_that_cannot_be_sent_is_an_error_at_once() {
        let pending = Arc::new(PendingValidations::default());
        let send: SendRequest = Box::new(|_| Err("no window".to_owned()));
        let validator = validator(send, &pending, Duration::from_secs(3600));

        let result = validator.validate(&json!({}), LessonProfile::Depth(2)).await;

        assert!(matches!(result, Err(GenError::Validator(reason)) if reason.ends_with("no window")));
        assert!(pending.lock().is_empty());
    }

    #[test]
    fn an_unknown_request_id_is_an_error() {
        let result = PendingValidations::default().answer("nope", LessonCheck::default());

        assert_eq!(result, Err("no validation is waiting for request nope".to_owned()));
    }
}
