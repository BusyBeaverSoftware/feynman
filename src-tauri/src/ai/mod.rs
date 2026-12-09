//! Claude API client (ISSUE-005). Backend only: every call goes through [`AiClient`], so tests use
//! [`recorded::RecordedClient`] and never reach the live API.

pub mod base64;
pub mod client;
pub mod grade;
pub mod pricing;
pub mod prompts;
pub mod recorded;
pub mod stream;

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde::Serialize;

use crate::secrets::SecretError;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// What a call is for. Defaults and request rules per role live in `client.rs`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Planner,
    Writer,
    Grader,
}

/// `output_config.effort`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Effort {
    Low,
    Medium,
    High,
}

/// An image sent with the user message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageInput {
    /// For example `image/png`.
    pub media_type: String,
    /// The file's bytes, encoded.
    pub base64: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct AiRequest {
    pub role: Role,
    pub model: String,
    pub effort: Effort,
    /// Byte-stable per role and depth: it is the cached prefix.
    pub system: String,
    pub user: String,
    /// Shown to the model before `user`; usually empty.
    pub images: Vec<ImageInput>,
    /// JSON Schema for structured output; `None` for plain text.
    pub schema: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StopReason {
    EndTurn,
    MaxTokens,
    Refusal,
    StopSequence,
    Other(String),
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_input_tokens: u64,
    pub cache_creation_input_tokens: u64,
}

/// A finished response. Check `stop_reason` before using `text`: it is partial or empty after a
/// refusal and truncated after `max_tokens`.
#[derive(Debug, Clone, PartialEq)]
pub struct MessageResult {
    /// The model that served the response, which differs from the requested one after a fallback.
    pub model: String,
    pub text: String,
    pub stop_reason: StopReason,
    pub stop_details: Option<serde_json::Value>,
    pub usage: Usage,
}

#[derive(Debug, thiserror::Error)]
pub enum AiError {
    #[error("no Anthropic API key is set")]
    MissingKey,
    #[error("the Anthropic API key contains characters that cannot be sent")]
    InvalidKey,
    #[error(transparent)]
    Secret(#[from] SecretError),
    #[error("the API returned HTTP {status}: {body}")]
    Http { status: u16, body: String },
    #[error("network: {0}")]
    Network(String),
    #[error("bad response stream: {0}")]
    Stream(String),
    #[error("API error {kind}: {message}")]
    Api { kind: String, message: String },
}

/// Tauri managed state holding the app's Claude client.
pub struct Ai(pub Arc<dyn AiClient>);

pub trait AiClient: Send + Sync {
    /// Sends one request, calling `on_text` for each piece of text as it streams in.
    fn send<'a>(
        &'a self,
        req: AiRequest,
        on_text: &'a (dyn Fn(&str) + Send + Sync),
    ) -> BoxFuture<'a, Result<MessageResult, AiError>>;
}
