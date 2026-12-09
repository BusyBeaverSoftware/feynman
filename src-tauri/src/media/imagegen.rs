//! Generated images (spec: Platform & Stack » Media pipeline): the fallback for an illustrative
//! request that no web image fits. [`ImageGenerator`] is the seam; [`OpenAiImages`] is its one
//! adapter. Tests use `FakeGenerator` or a mock server, never the live API.

use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

use super::MediaError;
use crate::ai::{base64, BoxFuture};
use crate::secrets::{SecretName, SecretStore};

const OPENAI_BASE: &str = "https://api.openai.com";
/// PLACEHOLDER: generation is slower than the 20 s search timeout, and the spec sets no figure.
const TIMEOUT: Duration = Duration::from_secs(120);
const SIZE: &str = "1024x1024";

/// The bytes of one generated image.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeneratedImage {
    pub bytes: Vec<u8>,
}

pub trait ImageGenerator: Send + Sync {
    /// One 1024×1024 image for `prompt`. `Ok(None)` means image generation is not configured
    /// (no key is stored), and nothing was requested.
    fn generate<'a>(
        &'a self,
        model: &'a str,
        prompt: &'a str,
    ) -> BoxFuture<'a, Result<Option<GeneratedImage>, MediaError>>;
}

/// Tauri managed state holding the app's image generator.
pub struct ImageGen(pub Arc<dyn ImageGenerator>);

/// The OpenAI Images API.
pub struct OpenAiImages {
    store: Arc<dyn SecretStore>,
    base: String,
    client: reqwest::Client,
}

fn network(error: impl ToString) -> MediaError {
    MediaError::Network(error.to_string())
}

impl OpenAiImages {
    pub fn new(store: Arc<dyn SecretStore>) -> Self {
        Self::with_base_url(store, OPENAI_BASE)
    }

    /// `base` is a scheme and host, without a trailing slash.
    pub fn with_base_url(store: Arc<dyn SecretStore>, base: impl Into<String>) -> Self {
        let client = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .build()
            .expect("the HTTP client builds from static settings");
        Self {
            store,
            base: base.into(),
            client,
        }
    }

    async fn request(&self, key: &str, model: &str, prompt: &str) -> Result<GeneratedImage, MediaError> {
        let body = json!({"model": model, "prompt": prompt, "size": SIZE, "n": 1});
        let response = self
            .client
            .post(format!("{}/v1/images/generations", self.base))
            .bearer_auth(key)
            .json(&body)
            .send()
            .await
            .map_err(network)?;
        let json: Value = response
            .error_for_status()
            .map_err(network)?
            .json()
            .await
            .map_err(network)?;
        let first = &json["data"][0];
        let bytes = if let Some(encoded) = first["b64_json"].as_str() {
            base64::decode(encoded).ok_or_else(|| network("the image is not valid base64"))?
        } else if let Some(url) = first["url"].as_str() {
            let response = self.client.get(url).send().await.map_err(network)?;
            let bytes = response.error_for_status().map_err(network)?.bytes().await;
            bytes.map_err(network)?.to_vec()
        } else {
            return Err(network("the response holds no image"));
        };
        if bytes.is_empty() {
            return Err(network("the image is empty"));
        }
        Ok(GeneratedImage { bytes })
    }
}

impl ImageGenerator for OpenAiImages {
    fn generate<'a>(
        &'a self,
        model: &'a str,
        prompt: &'a str,
    ) -> BoxFuture<'a, Result<Option<GeneratedImage>, MediaError>> {
        Box::pin(async move {
            // The key never goes into an error: `network` is only given reqwest's errors, which
            // carry the URL and not the headers.
            let key = self.store.get(SecretName::Imagegen).map_err(network)?;
            let Some(key) = key.filter(|key| !key.trim().is_empty()) else {
                return Ok(None);
            };
            self.request(key.trim(), model, prompt).await.map(Some)
        })
    }
}

/// A generator for tests: records `(model, prompt)` calls and returns a configured result.
#[cfg(test)]
pub(crate) struct FakeGenerator {
    result: Result<Option<Vec<u8>>, String>,
    calls: std::sync::Mutex<Vec<(String, String)>>,
}

#[cfg(test)]
impl FakeGenerator {
    /// A generator that has no key, as when none is stored.
    pub(crate) fn unconfigured() -> Self {
        Self::new(Ok(None))
    }

    pub(crate) fn returning(bytes: &[u8]) -> Self {
        Self::new(Ok(Some(bytes.to_vec())))
    }

    pub(crate) fn failing(reason: &str) -> Self {
        Self::new(Err(reason.to_owned()))
    }

    fn new(result: Result<Option<Vec<u8>>, String>) -> Self {
        Self {
            result,
            calls: std::sync::Mutex::default(),
        }
    }

    pub(crate) fn calls(&self) -> Vec<(String, String)> {
        self.calls.lock().expect("lock").clone()
    }
}

#[cfg(test)]
impl ImageGenerator for FakeGenerator {
    fn generate<'a>(
        &'a self,
        model: &'a str,
        prompt: &'a str,
    ) -> BoxFuture<'a, Result<Option<GeneratedImage>, MediaError>> {
        self.calls
            .lock()
            .expect("lock")
            .push((model.to_owned(), prompt.to_owned()));
        let result = match &self.result {
            Ok(image) => Ok(image.clone().map(|bytes| GeneratedImage { bytes })),
            Err(reason) => Err(MediaError::Network(reason.clone())),
        };
        Box::pin(std::future::ready(result))
    }
}

#[cfg(test)]
mod tests {
    use wiremock::matchers::{body_json, header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;
    use crate::secrets::MemoryStore;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nbytes";

    fn adapter(server: &MockServer, key: Option<&str>) -> OpenAiImages {
        let store = MemoryStore::default();
        if let Some(key) = key {
            store.set(SecretName::Imagegen, key).expect("stored");
        }
        OpenAiImages::with_base_url(Arc::new(store), server.uri())
    }

    #[tokio::test]
    async fn sends_the_model_prompt_size_and_key_and_decodes_the_image() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/v1/images/generations"))
            .and(header("authorization", "Bearer sk-secret"))
            .and(body_json(
                json!({"model": "gpt-image-1", "prompt": "A red fox", "size": "1024x1024", "n": 1}),
            ))
            .respond_with(
                ResponseTemplate::new(200).set_body_json(json!({"data": [{"b64_json": base64::encode(PNG)}]})),
            )
            .expect(1)
            .mount(&server)
            .await;

        let image = adapter(&server, Some("sk-secret"))
            .generate("gpt-image-1", "A red fox")
            .await
            .expect("generated");

        assert_eq!(image, Some(GeneratedImage { bytes: PNG.to_vec() }));
    }

    #[tokio::test]
    async fn downloads_the_image_when_the_response_gives_a_url() {
        let server = MockServer::start().await;
        let url = format!("{}/files/fox.png", server.uri());
        Mock::given(method("POST"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"data": [{"url": url}]})))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/files/fox.png"))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(PNG))
            .expect(1)
            .mount(&server)
            .await;

        let image = adapter(&server, Some("sk-secret")).generate("m", "p").await;

        assert_eq!(image.expect("generated"), Some(GeneratedImage { bytes: PNG.to_vec() }));
    }

    #[tokio::test]
    async fn no_key_means_not_configured_and_no_request() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .respond_with(ResponseTemplate::new(500))
            .expect(0)
            .mount(&server)
            .await;

        for key in [None, Some(""), Some("  ")] {
            let image = adapter(&server, key).generate("m", "p").await;
            assert_eq!(image.expect("not an error"), None, "{key:?}");
        }
    }

    #[tokio::test]
    async fn a_failed_call_or_an_unusable_answer_is_a_network_error_without_the_key() {
        let bodies = [
            ResponseTemplate::new(500).set_body_string("sk-secret"),
            ResponseTemplate::new(200).set_body_json(json!({"data": []})),
            ResponseTemplate::new(200).set_body_json(json!({"data": [{"b64_json": "!!"}]})),
            ResponseTemplate::new(200).set_body_string("not json"),
        ];
        for body in bodies {
            let server = MockServer::start().await;
            Mock::given(method("POST")).respond_with(body).mount(&server).await;

            let error = adapter(&server, Some("sk-secret"))
                .generate("m", "p")
                .await
                .expect_err("failed");

            assert!(matches!(error, MediaError::Network(_)));
            assert!(!error.to_string().contains("sk-secret"), "{error}");
        }
    }
}
