//! The HTTP side of the image sources: one client, and base URLs that tests can replace.

use std::time::Duration;

use reqwest::header::CONTENT_TYPE;
use serde_json::Value;

use super::MediaError;

pub const COMMONS_BASE: &str = "https://commons.wikimedia.org";
pub const OPENVERSE_BASE: &str = "https://api.openverse.org";
/// Spec: Platform & Stack » Media pipeline.
const TIMEOUT: Duration = Duration::from_secs(20);
/// Wikimedia's user-agent policy asks for a client name, version and contact address.
const USER_AGENT: &str = concat!(
    "Feynman/",
    env!("CARGO_PKG_VERSION"),
    " (personal learning app; +https://github.com/BusyBeaverSoftware/feynman)"
);

fn client(timeout: Duration) -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(timeout)
        .build()
        .expect("the HTTP client builds from static settings")
}

fn network(error: reqwest::Error) -> MediaError {
    MediaError::Network(error.to_string())
}

/// A downloaded body and what the server said it is.
pub(super) struct Download {
    pub content_type: String,
    pub bytes: Vec<u8>,
}

#[derive(Clone)]
pub struct MediaHttp {
    client: reqwest::Client,
    pub(super) commons_base: String,
    pub(super) openverse_base: String,
}

impl Default for MediaHttp {
    fn default() -> Self {
        Self::new()
    }
}

impl MediaHttp {
    pub fn new() -> Self {
        Self::with_base_urls(COMMONS_BASE, OPENVERSE_BASE)
    }

    /// Each base URL is a scheme and host, without a trailing slash.
    pub fn with_base_urls(commons_base: impl Into<String>, openverse_base: impl Into<String>) -> Self {
        Self {
            client: client(TIMEOUT),
            commons_base: commons_base.into(),
            openverse_base: openverse_base.into(),
        }
    }

    #[must_use]
    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.client = client(timeout);
        self
    }

    pub(super) async fn get_json(&self, url: &str, query: &[(&str, &str)]) -> Result<Value, MediaError> {
        let response = self.client.get(url).query(query).send().await.map_err(network)?;
        let response = response.error_for_status().map_err(network)?;
        response.json().await.map_err(network)
    }

    /// The body of `url`, or `None` as soon as it turns out to be longer than `limit` bytes.
    pub(super) async fn get_bytes(&self, url: &str, limit: usize) -> Result<Option<Download>, MediaError> {
        let response = self.client.get(url).send().await.map_err(network)?;
        let mut response = response.error_for_status().map_err(network)?;
        let content_type = response.headers().get(CONTENT_TYPE);
        let content_type = content_type.and_then(|value| value.to_str().ok()).unwrap_or_default();
        let content_type = content_type.to_owned();
        // The declared length can be missing or wrong, so the bytes are counted as they arrive.
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(network)? {
            if bytes.len() + chunk.len() > limit {
                return Ok(None);
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(Some(Download { content_type, bytes }))
    }
}
