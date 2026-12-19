//! The models Settings offers, listed live from each provider's API so the user picks from what
//! their key can use instead of typing a model id. Claude models come from Anthropic's
//! `GET /v1/models`; image models from OpenAI's `GET /v1/models`, keeping the image ones.
//! Tests use a mock server, never the live APIs.

use std::sync::Arc;
use std::time::Duration;

use reqwest::header::HeaderValue;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::ai::client::ANTHROPIC_VERSION;
use crate::secrets::{SecretError, SecretName, SecretStore, Secrets};

const ANTHROPIC_BASE: &str = "https://api.anthropic.com";
const OPENAI_BASE: &str = "https://api.openai.com";
const TIMEOUT: Duration = Duration::from_secs(20);
/// Anthropic's largest page; more pages are followed with `after_id`.
const PAGE_LIMIT: u32 = 1000;
/// A guard against a server that always says it has more.
const MAX_PAGES: usize = 20;

/// Which list to fetch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    /// Claude models, for the planner, writer and grader roles.
    Anthropic,
    /// Image generation models, for `media.imageModel`.
    Imagegen,
}

/// One choice in a model picker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ModelOption {
    /// What is stored in the setting and sent to the API.
    pub id: String,
    /// What the picker shows: Anthropic's display name, or the id.
    pub label: String,
}

#[derive(Debug, thiserror::Error)]
pub enum ModelsError {
    #[error(transparent)]
    Secret(#[from] SecretError),
    #[error("the stored key contains characters that cannot be sent")]
    InvalidKey,
    #[error("the API returned HTTP {status}: {body}")]
    Http { status: u16, body: String },
    #[error("network: {0}")]
    Network(String),
    #[error("unexpected response: {0}")]
    Response(String),
}

fn network(error: impl ToString) -> ModelsError {
    ModelsError::Network(error.to_string())
}

pub struct ModelLister {
    store: Arc<dyn SecretStore>,
    anthropic_base: String,
    openai_base: String,
    client: reqwest::Client,
}

impl ModelLister {
    pub fn new(store: Arc<dyn SecretStore>) -> Self {
        Self::with_base_urls(store, ANTHROPIC_BASE, OPENAI_BASE)
    }

    /// Each base is a scheme and host, without a trailing slash.
    pub fn with_base_urls(
        store: Arc<dyn SecretStore>,
        anthropic: impl Into<String>,
        openai: impl Into<String>,
    ) -> Self {
        let client = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .build()
            .expect("the HTTP client builds from static settings");
        Self {
            store,
            anthropic_base: anthropic.into(),
            openai_base: openai.into(),
            client,
        }
    }

    /// The models `provider`'s key can use, newest first. `Ok(None)` when no key is stored, and
    /// nothing was requested.
    pub async fn list(&self, provider: Provider) -> Result<Option<Vec<ModelOption>>, ModelsError> {
        let name = match provider {
            Provider::Anthropic => SecretName::Anthropic,
            Provider::Imagegen => SecretName::Imagegen,
        };
        let Some(key) = self.store.get(name)? else {
            return Ok(None);
        };
        let mut key = HeaderValue::from_str(key.trim()).map_err(|_| ModelsError::InvalidKey)?;
        key.set_sensitive(true);
        match provider {
            Provider::Anthropic => self.anthropic(key).await.map(Some),
            Provider::Imagegen => self.openai_images(key).await.map(Some),
        }
    }

    async fn get_json(&self, request: reqwest::RequestBuilder) -> Result<Value, ModelsError> {
        let response = request.send().await.map_err(network)?;
        let status = response.status();
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(ModelsError::Http {
                status: status.as_u16(),
                body,
            });
        }
        response.json().await.map_err(network)
    }

    async fn anthropic(&self, key: HeaderValue) -> Result<Vec<ModelOption>, ModelsError> {
        let mut models = Vec::new();
        let mut after: Option<String> = None;
        for _ in 0..MAX_PAGES {
            let mut query = vec![("limit", PAGE_LIMIT.to_string())];
            if let Some(id) = &after {
                query.push(("after_id", id.clone()));
            }
            let page = self
                .get_json(
                    self.client
                        .get(format!("{}/v1/models", self.anthropic_base))
                        .header("x-api-key", key.clone())
                        .header("anthropic-version", ANTHROPIC_VERSION)
                        .query(&query),
                )
                .await?;
            let data = page["data"]
                .as_array()
                .ok_or_else(|| ModelsError::Response("no data list".into()))?;
            for model in data {
                let Some(id) = model["id"].as_str() else { continue };
                let label = model["display_name"].as_str().unwrap_or(id);
                models.push(ModelOption {
                    id: id.to_owned(),
                    label: label.to_owned(),
                });
            }
            // Anthropic lists the most recently released first; keep that order.
            match (page["has_more"].as_bool(), page["last_id"].as_str()) {
                (Some(true), Some(last)) => after = Some(last.to_owned()),
                _ => break,
            }
        }
        Ok(models)
    }

    async fn openai_images(&self, key: HeaderValue) -> Result<Vec<ModelOption>, ModelsError> {
        let mut auth = HeaderValue::from_str(&format!(
            "Bearer {}",
            key.to_str().map_err(|_| ModelsError::InvalidKey)?
        ))
        .map_err(|_| ModelsError::InvalidKey)?;
        auth.set_sensitive(true);
        let page = self
            .get_json(
                self.client
                    .get(format!("{}/v1/models", self.openai_base))
                    .header(reqwest::header::AUTHORIZATION, auth),
            )
            .await?;
        let data = page["data"]
            .as_array()
            .ok_or_else(|| ModelsError::Response("no data list".into()))?;
        let mut models: Vec<(i64, String)> = data
            .iter()
            .filter_map(|model| Some((model["created"].as_i64().unwrap_or(0), model["id"].as_str()?.to_owned())))
            .filter(|(_, id)| is_image_model(id))
            .collect();
        // Newest first, then by id so the order is stable.
        models.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        Ok(models
            .into_iter()
            .map(|(_, id)| ModelOption { label: id.clone(), id })
            .collect())
    }
}

/// OpenAI lists every model the key can use; these are the ones the Images API generates with.
fn is_image_model(id: &str) -> bool {
    id.starts_with("gpt-image") || id.starts_with("dall-e")
}

/// The models `provider`'s key can use, newest first; `null` when that key is not stored.
#[tauri::command(async)]
pub async fn list_models(
    state: tauri::State<'_, Secrets>,
    provider: Provider,
) -> Result<Option<Vec<ModelOption>>, String> {
    ModelLister::new(Arc::clone(&state.0))
        .list(provider)
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::MemoryStore;
    use wiremock::matchers::{header, method, path, query_param, query_param_is_missing};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn store(entries: &[(SecretName, &str)]) -> Arc<dyn SecretStore> {
        let store = MemoryStore::default();
        for (name, value) in entries {
            store.set(*name, value).expect("stored");
        }
        Arc::new(store)
    }

    fn ids(models: &[ModelOption]) -> Vec<&str> {
        models.iter().map(|model| model.id.as_str()).collect()
    }

    #[tokio::test]
    async fn no_key_lists_nothing_and_sends_nothing() {
        let server = MockServer::start().await;
        let lister = ModelLister::with_base_urls(store(&[]), server.uri(), server.uri());
        assert_eq!(lister.list(Provider::Anthropic).await.expect("listed"), None);
        assert_eq!(lister.list(Provider::Imagegen).await.expect("listed"), None);
        assert!(server.received_requests().await.expect("recorded").is_empty());
    }

    #[tokio::test]
    async fn claude_models_follow_every_page_with_their_display_names() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/v1/models"))
            .and(header("x-api-key", "sk-test"))
            .and(header("anthropic-version", ANTHROPIC_VERSION))
            .and(query_param_is_missing("after_id"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "data": [{"id": "claude-opus-5-5", "display_name": "Claude Opus 5.5"}],
                "has_more": true, "last_id": "claude-opus-5-5"
            })))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/v1/models"))
            .and(query_param("after_id", "claude-opus-5-5"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "data": [{"id": "claude-haiku-5-5", "display_name": "Claude Haiku 5.5"}],
                "has_more": false, "last_id": "claude-haiku-5-5"
            })))
            .mount(&server)
            .await;
        let lister =
            ModelLister::with_base_urls(store(&[(SecretName::Anthropic, "sk-test")]), server.uri(), server.uri());
        let models = lister.list(Provider::Anthropic).await.expect("listed").expect("a key");
        assert_eq!(
            models,
            vec![
                ModelOption {
                    id: "claude-opus-5-5".into(),
                    label: "Claude Opus 5.5".into()
                },
                ModelOption {
                    id: "claude-haiku-5-5".into(),
                    label: "Claude Haiku 5.5".into()
                },
            ]
        );
    }

    #[tokio::test]
    async fn image_models_are_the_image_ones_newest_first() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/v1/models"))
            .and(header("authorization", "Bearer sk-proj"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "data": [
                    {"id": "gpt-5", "created": 30},
                    {"id": "dall-e-3", "created": 10},
                    {"id": "gpt-image-2", "created": 20},
                    {"id": "whisper-1", "created": 40},
                    {"id": "gpt-image-2.6-flare", "created": 25}
                ]
            })))
            .mount(&server)
            .await;
        let lister =
            ModelLister::with_base_urls(store(&[(SecretName::Imagegen, "sk-proj")]), server.uri(), server.uri());
        let models = lister.list(Provider::Imagegen).await.expect("listed").expect("a key");
        assert_eq!(ids(&models), ["gpt-image-2.6-flare", "gpt-image-2", "dall-e-3"]);
        assert_eq!(models[0].label, "gpt-image-2.6-flare");
    }

    #[tokio::test]
    async fn a_rejected_key_reports_the_status_and_body() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/v1/models"))
            .respond_with(ResponseTemplate::new(401).set_body_string("invalid x-api-key"))
            .mount(&server)
            .await;
        let lister = ModelLister::with_base_urls(store(&[(SecretName::Anthropic, "bad")]), server.uri(), server.uri());
        let error = lister.list(Provider::Anthropic).await.expect_err("rejected");
        assert_eq!(error.to_string(), "the API returned HTTP 401: invalid x-api-key");
    }

    #[test]
    fn the_provider_names_match_the_secret_names() {
        let parse = |name: &str| serde_json::from_value::<Provider>(serde_json::json!(name)).ok();
        assert_eq!(parse("anthropic"), Some(Provider::Anthropic));
        assert_eq!(parse("imagegen"), Some(Provider::Imagegen));
        assert_eq!(parse("youtube"), None);
    }
}
