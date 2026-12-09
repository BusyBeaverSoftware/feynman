//! The Messages API over raw HTTPS (DEC-09). All request building lives here, so API drift has one
//! place to be fixed. Never log the key or the `x-api-key` header.

use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{HeaderValue, CONTENT_TYPE, RETRY_AFTER};
use serde_json::{json, Value};

use super::stream::{Accumulator, SseParser};
use super::{AiClient, AiError, AiRequest, BoxFuture, Effort, MessageResult, Role};
use crate::secrets::{SecretName, SecretStore};

pub const API_URL: &str = "https://api.anthropic.com/v1/messages";
/// The latest version in the API docs' version history. It rejects `temperature`, `top_p` and
/// `top_k`, none of which Feynman sends.
pub const ANTHROPIC_VERSION: &str = "2026-10-21";
pub const MAX_TOKENS: u32 = 64000;
/// Lets the API retry a safety refusal on a fallback model (`"fallbacks": "default"`).
pub const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

impl Role {
    pub fn default_model(self) -> &'static str {
        match self {
            Self::Planner => "claude-opus-5-5",
            Self::Writer => "claude-sonnet-5-5",
            Self::Grader => "claude-haiku-5-5",
        }
    }

    pub fn default_effort(self) -> Effort {
        match self {
            Self::Planner => Effort::High,
            Self::Writer => Effort::Medium,
            Self::Grader => Effort::Low,
        }
    }

    fn uses_fallbacks(self) -> bool {
        matches!(self, Self::Planner | Self::Writer)
    }
}

/// The user message: the text alone, or the images and then the text.
fn content(req: &AiRequest) -> Value {
    if req.images.is_empty() {
        return json!(req.user);
    }
    let images = req.images.iter().map(|image| {
        let source = json!({"type": "base64", "media_type": image.media_type, "data": image.base64});
        json!({"type": "image", "source": source})
    });
    let text = json!({"type": "text", "text": req.user});
    images.chain([text]).collect()
}

/// The request body. `thinking` is omitted so it stays adaptive, and there are no tools: forced
/// `tool_choice` is rejected by these models.
pub fn build_body(req: &AiRequest) -> Value {
    let mut body = json!({
        "model": req.model,
        "max_tokens": MAX_TOKENS,
        "stream": true,
        "system": [{"type": "text", "text": req.system, "cache_control": {"type": "ephemeral"}}],
        "messages": [{"role": "user", "content": content(req)}],
        "output_config": {"effort": req.effort},
    });
    if let Some(schema) = &req.schema {
        body["output_config"]["format"] = json!({"type": "json_schema", "schema": schema});
    }
    if req.role.uses_fallbacks() {
        body["fallbacks"] = json!("default");
    }
    body
}

/// How long to wait before each retry; its length is the number of retries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RetryPolicy {
    pub delays: Vec<Duration>,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            delays: vec![Duration::from_secs(1), Duration::from_secs(4)],
        }
    }
}

fn is_retryable(status: u16) -> bool {
    matches!(status, 429 | 500 | 529)
}

/// The `retry-after` header, when it is a whole number of seconds.
fn retry_after(response: &reqwest::Response) -> Option<Duration> {
    let seconds = response.headers().get(RETRY_AFTER)?.to_str().ok()?;
    seconds.trim().parse().ok().map(Duration::from_secs)
}

fn network(error: reqwest::Error) -> AiError {
    AiError::Network(error.to_string())
}

/// The real client.
pub struct HttpClient {
    http: reqwest::Client,
    base_url: String,
    secrets: Arc<dyn SecretStore>,
    retry: RetryPolicy,
}

impl HttpClient {
    pub fn new(secrets: Arc<dyn SecretStore>) -> Self {
        Self::with_base_url(secrets, API_URL)
    }

    /// `base_url` is the whole URL that requests are posted to.
    pub fn with_base_url(secrets: Arc<dyn SecretStore>, base_url: impl Into<String>) -> Self {
        // No redirects: reqwest would carry `x-api-key` along to another host.
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("the HTTP client builds from static settings");
        Self {
            http,
            base_url: base_url.into(),
            secrets,
            retry: RetryPolicy::default(),
        }
    }

    #[must_use]
    pub fn with_retry(mut self, retry: RetryPolicy) -> Self {
        self.retry = retry;
        self
    }

    /// The key as a header value marked sensitive, read at request time so a new key takes effect.
    fn api_key(&self) -> Result<HeaderValue, AiError> {
        let key = self.secrets.get(SecretName::Anthropic)?.ok_or(AiError::MissingKey)?;
        let mut value = HeaderValue::from_str(&key).map_err(|_| AiError::InvalidKey)?;
        value.set_sensitive(true);
        Ok(value)
    }

    /// Posts the request, retrying until it gets a success status or runs out of delays. Nothing
    /// is retried after this returns: by then the response is streaming.
    async fn post(&self, req: &AiRequest) -> Result<reqwest::Response, AiError> {
        let mut request = self
            .http
            .post(&self.base_url)
            .header("x-api-key", self.api_key()?)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .header(CONTENT_TYPE, "application/json")
            .body(build_body(req).to_string());
        if req.role.uses_fallbacks() {
            request = request.header("anthropic-beta", FALLBACK_BETA);
        }

        let mut delays = self.retry.delays.iter().copied();
        loop {
            let attempt = request.try_clone().expect("a text body can be sent again");
            let (error, wait) = match attempt.send().await {
                Ok(response) if response.status().is_success() => return Ok(response),
                Ok(response) => {
                    let status = response.status().as_u16();
                    let after = retry_after(&response);
                    let body = response.text().await.unwrap_or_default();
                    let wait = delays
                        .next()
                        .filter(|_| is_retryable(status))
                        .map(|delay| after.unwrap_or(delay));
                    (AiError::Http { status, body }, wait)
                }
                Err(error) => {
                    let wait = delays.next().filter(|_| error.is_connect() || error.is_timeout());
                    (network(error), wait)
                }
            };
            match wait {
                Some(wait) => tokio::time::sleep(wait).await,
                None => return Err(error),
            }
        }
    }
}

impl AiClient for HttpClient {
    fn send<'a>(
        &'a self,
        req: AiRequest,
        on_text: &'a (dyn Fn(&str) + Send + Sync),
    ) -> BoxFuture<'a, Result<MessageResult, AiError>> {
        Box::pin(async move {
            let mut response = self.post(&req).await?;
            let mut parser = SseParser::default();
            let mut message = Accumulator::default();
            while let Some(chunk) = response.chunk().await.map_err(network)? {
                message.apply_frames(&parser.feed(&chunk), on_text)?;
            }
            message.finish()
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, Request, ResponseTemplate};

    use super::*;
    use crate::ai::{ImageInput, StopReason};
    use crate::secrets::MemoryStore;

    const NORMAL: &str = include_str!("../../tests/fixtures/sse/normal.sse");
    const ROLES: [Role; 3] = [Role::Planner, Role::Writer, Role::Grader];
    const TEST_KEY: &str = "test-key";

    fn request(role: Role) -> AiRequest {
        AiRequest {
            role,
            model: role.default_model().to_owned(),
            effort: role.default_effort(),
            system: "You teach.".to_owned(),
            user: "Explain entropy.".to_owned(),
            images: vec![],
            schema: None,
        }
    }

    fn client(server: &MockServer) -> HttpClient {
        let secrets = Arc::new(MemoryStore::default());
        secrets.set(SecretName::Anthropic, TEST_KEY).expect("stored");
        HttpClient::with_base_url(secrets, format!("{}/v1/messages", server.uri())).with_retry(RetryPolicy {
            delays: vec![Duration::from_millis(1); 2],
        })
    }

    fn sse() -> ResponseTemplate {
        ResponseTemplate::new(200).set_body_raw(NORMAL, "text/event-stream")
    }

    fn overloaded() -> ResponseTemplate {
        ResponseTemplate::new(529).set_body_string("overloaded")
    }

    /// Answers the first `times` matching requests with `response`. Mount in the order wanted.
    async fn mount(server: &MockServer, response: ResponseTemplate, times: u64) {
        Mock::given(method("POST"))
            .and(path("/v1/messages"))
            .respond_with(response)
            .up_to_n_times(times)
            .mount(server)
            .await;
    }

    async fn received(server: &MockServer) -> Vec<Request> {
        server.received_requests().await.expect("recording is on")
    }

    async fn send(client: &HttpClient, role: Role) -> Result<MessageResult, AiError> {
        client.send(request(role), &|_| {}).await
    }

    #[test]
    fn roles_have_the_spec_defaults() {
        let defaults = ROLES.map(|role| (role.default_model(), role.default_effort()));
        assert_eq!(
            defaults,
            [
                ("claude-opus-5-5", Effort::High),
                ("claude-sonnet-5-5", Effort::Medium),
                ("claude-haiku-5-5", Effort::Low),
            ]
        );
    }

    #[test]
    fn a_planner_body_has_exactly_the_documented_fields() {
        assert_eq!(
            build_body(&request(Role::Planner)),
            json!({
                "model": "claude-opus-5-5",
                "max_tokens": 64000,
                "stream": true,
                "system": [{"type": "text", "text": "You teach.", "cache_control": {"type": "ephemeral"}}],
                "messages": [{"role": "user", "content": "Explain entropy."}],
                "output_config": {"effort": "high"},
                "fallbacks": "default",
            })
        );
    }

    #[test]
    fn every_role_sends_effort_and_only_planner_and_writer_send_fallbacks() {
        for (role, effort, fallbacks) in [
            (Role::Planner, "high", true),
            (Role::Writer, "medium", true),
            (Role::Grader, "low", false),
        ] {
            let body = build_body(&request(role));
            assert_eq!(body["output_config"]["effort"], effort, "{role:?}");
            assert_eq!(body.get("fallbacks").is_some(), fallbacks, "{role:?}");
            for absent in ["thinking", "tool_choice", "tools"] {
                assert!(body.get(absent).is_none(), "{role:?} sends {absent}");
            }
        }
    }

    #[test]
    fn images_are_sent_as_blocks_before_the_text() {
        let image = |media_type: &str, base64: &str| ImageInput {
            media_type: media_type.to_owned(),
            base64: base64.to_owned(),
        };
        let mut req = request(Role::Grader);
        req.images = vec![image("image/png", "Zm9v"), image("image/jpeg", "YmFy")];

        assert_eq!(
            build_body(&req)["messages"],
            json!([{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "Zm9v"}},
                {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": "YmFy"}},
                {"type": "text", "text": "Explain entropy."},
            ]}])
        );
    }

    #[test]
    fn a_caller_can_override_the_effort() {
        let mut req = request(Role::Writer);
        req.effort = Effort::Low;
        assert_eq!(build_body(&req)["output_config"]["effort"], "low");
    }

    #[test]
    fn a_schema_becomes_the_output_format_only_when_given() {
        assert!(build_body(&request(Role::Writer))["output_config"]
            .get("format")
            .is_none());

        let schema = json!({"type": "object"});
        let mut req = request(Role::Writer);
        req.schema = Some(schema.clone());
        assert_eq!(
            build_body(&req)["output_config"],
            json!({"effort": "medium", "format": {"type": "json_schema", "schema": schema}})
        );
    }

    #[test]
    fn the_default_policy_waits_one_then_four_seconds() {
        assert_eq!(
            RetryPolicy::default().delays,
            [Duration::from_secs(1), Duration::from_secs(4)]
        );
    }

    #[test]
    fn only_429_500_and_529_are_retried() {
        let retried: Vec<u16> = (100..600).filter(|&status| is_retryable(status)).collect();
        assert_eq!(retried, [429, 500, 529]);
    }

    #[tokio::test]
    async fn requests_carry_the_headers_for_their_role() {
        let server = MockServer::start().await;
        mount(&server, sse(), 3).await;
        let client = client(&server);
        for role in ROLES {
            send(&client, role).await.expect("answered");
        }

        let requests = received(&server).await;
        assert_eq!(requests.len(), ROLES.len());
        for (role, sent) in ROLES.into_iter().zip(requests) {
            let header = |name: &str| sent.headers.get(name).map(|value| value.to_str().expect("ASCII"));
            assert_eq!(header("x-api-key"), Some(TEST_KEY));
            assert_eq!(header("anthropic-version"), Some(ANTHROPIC_VERSION));
            assert_eq!(header("content-type"), Some("application/json"));
            let beta = (role != Role::Grader).then_some("server-side-fallback-2026-07-01");
            assert_eq!(header("anthropic-beta"), beta, "{role:?}");
            assert_eq!(
                sent.body_json::<Value>().expect("JSON body"),
                build_body(&request(role))
            );
        }
    }

    #[tokio::test]
    async fn streams_text_to_the_caller_and_returns_the_result() {
        let server = MockServer::start().await;
        mount(&server, sse(), 1).await;
        let streamed = Mutex::new(Vec::new());
        let on_text = |text: &str| streamed.lock().expect("lock").push(text.to_owned());

        let result = client(&server)
            .send(request(Role::Planner), &on_text)
            .await
            .expect("answered");

        assert_eq!(result.stop_reason, StopReason::EndTurn);
        let streamed = streamed.lock().expect("lock");
        assert_eq!(streamed.len(), 2);
        assert_eq!(streamed.concat(), result.text);
    }

    #[tokio::test]
    async fn gives_up_after_two_retries() {
        let server = MockServer::start().await;
        mount(&server, overloaded(), u64::MAX).await;

        let result = send(&client(&server), Role::Planner).await;

        assert!(matches!(result, Err(AiError::Http { status: 529, body }) if body == "overloaded"));
        assert_eq!(received(&server).await.len(), 3);
    }

    #[tokio::test]
    async fn succeeds_on_the_third_attempt() {
        let server = MockServer::start().await;
        mount(&server, overloaded(), 2).await;
        mount(&server, sse(), 1).await;

        send(&client(&server), Role::Planner).await.expect("third time lucky");

        assert_eq!(received(&server).await.len(), 3);
    }

    #[tokio::test]
    async fn retry_after_replaces_the_policy_delay() {
        let server = MockServer::start().await;
        mount(&server, ResponseTemplate::new(429).insert_header("retry-after", "0"), 2).await;
        mount(&server, sse(), 1).await;
        // Far longer than the test is allowed to take, so only `retry-after` can let it finish.
        let client = client(&server).with_retry(RetryPolicy {
            delays: vec![Duration::from_secs(600); 2],
        });

        tokio::time::timeout(Duration::from_secs(10), send(&client, Role::Writer))
            .await
            .expect("did not wait for the policy delay")
            .expect("answered");
    }

    #[tokio::test]
    async fn other_statuses_are_not_retried() {
        for status in [307, 400, 401] {
            let server = MockServer::start().await;
            mount(&server, ResponseTemplate::new(status).set_body_string("no"), u64::MAX).await;

            let result = send(&client(&server), Role::Grader).await;

            assert!(matches!(result, Err(AiError::Http { status: got, .. }) if got == status));
            assert_eq!(received(&server).await.len(), 1, "{status}");
        }
    }

    #[tokio::test]
    async fn a_failure_after_the_stream_starts_is_not_retried() {
        let server = MockServer::start().await;
        let error =
            "event: error\ndata: {\"error\": {\"type\": \"overloaded_error\", \"message\": \"Overloaded\"}}\n\n";
        mount(
            &server,
            ResponseTemplate::new(200).set_body_raw(error, "text/event-stream"),
            u64::MAX,
        )
        .await;

        let result = send(&client(&server), Role::Planner).await;

        assert!(matches!(result, Err(AiError::Api { .. })));
        assert_eq!(received(&server).await.len(), 1);
    }

    #[tokio::test]
    async fn a_refused_connection_is_a_network_error() {
        let server = MockServer::start().await;
        let mut client = client(&server);
        // Port 0 is reserved: nothing can listen on it, so no other process can take it.
        client.base_url = "http://127.0.0.1:0/v1/messages".to_owned();

        let result = send(&client, Role::Planner).await;

        assert!(matches!(result, Err(AiError::Network(_))));
    }

    #[tokio::test]
    async fn without_a_key_nothing_is_sent() {
        let server = MockServer::start().await;
        let client = HttpClient::with_base_url(Arc::new(MemoryStore::default()), server.uri());

        let result = send(&client, Role::Planner).await;

        assert!(matches!(result, Err(AiError::MissingKey)));
        assert!(received(&server).await.is_empty());
    }
}
