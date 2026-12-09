//! Generation pipeline (ISSUE-006). `lesson`, `plan` and `repair` touch neither Tauri nor the database;
//! `orchestrator` and `jit` save what they return and `validate_ipc` asks the webview.

pub mod jit;
pub mod lesson;
pub mod orchestrator;
pub mod plan;
pub mod quick;
pub mod remediate;
pub mod repair;
pub mod validate_ipc;

use serde::{Deserialize, Serialize};

use crate::ai::{AiError, BoxFuture};

/// One thing wrong with a lesson or course plan, at a JSON pointer into it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub path: String,
    pub message: String,
}

/// What the front end's `validateLesson()` returns. Errors are repaired; warnings are only logged.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonCheck {
    pub errors: Vec<Issue>,
    pub warnings: Vec<Issue>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Writing,
    Validating,
}

/// A `generation_log` row for the caller to write.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LogEntry {
    /// "info", "warn" or "error".
    pub level: &'static str,
    pub message: String,
    pub detail: serde_json::Value,
}

#[derive(Debug, thiserror::Error)]
pub enum GenError {
    #[error(transparent)]
    Ai(#[from] AiError),
    /// Holds the refusal category.
    #[error("the model refused the request: {0}")]
    Refused(String),
    #[error("lesson validation: {0}")]
    Validator(String),
}

/// The limits a generated lesson is held to: a depth's, or a remedial lesson's own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LessonProfile {
    Depth(u8),
    /// A remedial lesson: the depth-3 schema inside the remedial limits.
    Remedial,
}

impl LessonProfile {
    /// The depth whose schema the lesson is written to.
    pub fn depth(self) -> u8 {
        match self {
            LessonProfile::Depth(depth) => depth,
            LessonProfile::Remedial => 3,
        }
    }
}

/// The checks the JSON Schema cannot express: the front end's `validate_lesson`.
pub trait LessonValidator: Send + Sync {
    fn validate<'a>(
        &'a self,
        lesson: &'a serde_json::Value,
        profile: LessonProfile,
    ) -> BoxFuture<'a, Result<LessonCheck, GenError>>;
}
