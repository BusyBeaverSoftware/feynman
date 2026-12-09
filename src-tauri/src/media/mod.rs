//! Media resolution and narration (EPIC-05).

pub mod commands;
pub mod http;
pub mod imagegen;
pub mod narrate;
pub mod openverse;
pub mod opus;
pub mod piper;
pub mod resolve;
pub mod search;
pub mod speakable;
pub mod store;
pub mod tts;
pub mod verify;
pub mod voice;
pub mod wikimedia;
pub mod youtube;

use serde_json::Value;

/// A licensed image that a search found. Both sources drop results with no licence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    /// A reduced-size rendition of the image.
    pub thumb_url: String,
    /// The file to download and store when it is not `thumb_url`.
    pub store_url: Option<String>,
    /// The page that describes the image at its source.
    pub page_url: String,
    pub license: String,
    pub attribution: String,
    /// `"wikimedia"` or `"openverse"`.
    pub source: &'static str,
    pub title: String,
}

#[derive(Debug, thiserror::Error)]
pub enum MediaError {
    /// The request failed, timed out, or was not answered with a success status and JSON.
    #[error("network: {0}")]
    Network(String),
    /// The YouTube Data API's daily quota is used up.
    #[error("youtube quotaExceeded")]
    QuotaExceeded,
}

/// A string field of an API response, trimmed; `None` when it is missing or blank.
fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value[key].as_str().map(str::trim).filter(|text| !text.is_empty())
}
