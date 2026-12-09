//! The HTTP side of the image sources: one client, and base URLs that tests can replace.

use std::time::Duration;

use reqwest::header::CONTENT_TYPE;
use serde_json::Value;

use super::MediaError;

pub const COMMONS_BASE: &str = "https://commons.wikimedia.org";
pub const OPENVERSE_BASE: &str = "https://api.openverse.org";
pub const YOUTUBE_BASE: &str = "https://www.googleapis.com";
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
    pub(super) youtube_base: String,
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
            youtube_base: YOUTUBE_BASE.to_owned(),
        }
    }

    /// Replaces the YouTube Data API's base URL (a scheme and host, without a trailing slash).
    #[must_use]
    pub fn with_youtube_base(mut self, base: impl Into<String>) -> Self {
        self.youtube_base = base.into();
        self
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

    /// A YouTube Data API call. The key travels in `query`, so an error never carries its URL, and
    /// a quota error is told apart from the rest.
    pub(super) async fn get_youtube_json(&self, path: &str, query: &[(&str, &str)]) -> Result<Value, MediaError> {
        let url = format!("{}{path}", self.youtube_base);
        let keyless = |error: reqwest::Error| network(error.without_url());
        let response = self.client.get(url).query(query).send().await.map_err(keyless)?;
        let status = response.status();
        if status.is_success() {
            return response.json().await.map_err(keyless);
        }
        let body: Value = response.json().await.unwrap_or(Value::Null);
        let quota = body["error"]["errors"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|error| matches!(error["reason"].as_str(), Some("quotaExceeded" | "dailyLimitExceeded")));
        Err(if quota {
            MediaError::QuotaExceeded
        } else {
            MediaError::Network(format!("HTTP status {status}"))
        })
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

#[cfg(test)]
mod tests {
    use serde_json::json;
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const KEY: &str = "AIza-secret-key";

    async fn answered(status: u16, body: &Value) -> Result<Value, MediaError> {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/youtube/v3/search"))
            .and(query_param("key", KEY))
            .respond_with(ResponseTemplate::new(status).set_body_json(body))
            .mount(&server)
            .await;
        let http = MediaHttp::new().with_youtube_base(server.uri());
        http.get_youtube_json("/youtube/v3/search", &[("key", KEY)]).await
    }

    #[tokio::test]
    async fn a_quota_error_is_told_apart_from_the_rest() {
        for reason in ["quotaExceeded", "dailyLimitExceeded"] {
            let body = json!({"error": {"code": 403, "errors": [{"reason": reason}]}});
            assert!(
                matches!(answered(403, &body).await, Err(MediaError::QuotaExceeded)),
                "{reason}"
            );
        }
    }

    #[tokio::test]
    async fn any_other_error_is_a_network_error() {
        let body = json!({"error": {"code": 403, "errors": [{"reason": "forbidden"}]}});
        assert!(matches!(answered(403, &body).await, Err(MediaError::Network(_))));
        assert!(matches!(answered(500, &json!({})).await, Err(MediaError::Network(_))));
    }

    #[tokio::test]
    async fn an_error_never_carries_the_key() {
        // Nothing listens on port 0, so the connection fails and reqwest's error is returned.
        let http = MediaHttp::new().with_youtube_base("http://127.0.0.1:0");
        let error = http
            .get_youtube_json("/youtube/v3/search", &[("key", KEY)])
            .await
            .expect_err("refused");
        assert!(!error.to_string().contains(KEY), "{error}");
        let body = json!({"error": {"errors": [{"reason": "backendError"}]}});
        let error = answered(503, &body).await.expect_err("failed");
        assert!(!error.to_string().contains(KEY), "{error}");
    }
}
