---
id: ISSUE-005
title: Implement the streaming Claude client with keyring-stored key
epic: EPIC-01
depends_on: [ISSUE-001]
estimate: M
labels: [ask-and-learn-slice, feature, ai]
spec_ordinal: 13
status: todo
github: "#5"
---

## Context

All generation goes through one Rust client that streams from the Messages API; the key must never reach the webview.

## Scope

**In:**
- `ai/client.rs` raw HTTPS client with SSE parsing in `ai/stream.rs`
- Role table (planner/writer/grader) with default models and explicit effort
- Structured output via `output_config.format`, server-side fallback header on planner/writer, stop_reason handling, retry policy, cache_control on the system prompt
- `secrets.rs` with `set_secret`/`has_secret` for `anthropic`
- A minimal Settings route with the Anthropic key field
- `AiClient` trait with `RecordedClient` for tests

**Out:**
- Cost events (EPIC-04)
- Other keys and model settings UI (EPIC-04)

## Acceptance Criteria

- [ ] Entering a key in Settings stores it in the Secret Service under service `feynman`, account `anthropic`, and Settings then shows only 'Key set'
- [ ] No front-end bundle file contains the key or calls api.anthropic.com (verified by a test that greps the built `dist/`)
- [ ] Recorded SSE fixtures for a normal stream, a `refusal` and a `max_tokens` stop parse to the expected events in `cargo test`
- [ ] A 529 response is retried twice with 1 s and 4 s backoff, then surfaces an error, verified against a local mock server
- [ ] Planner and writer requests carry `output_config.effort` explicitly and the `server-side-fallback-2026-07-01` beta header; no request sets `tool_choice` to `any` or `tool`

## Implementation Notes

DEC-08, DEC-09, DEC-10, DEC-22. Risk: raw HTTP drift — keep all request building in `client.rs`.

## Spec Reference

- Platform & Stack » Claude API integration
- Platform & Stack » Secrets, settings and cost metering
