---
id: ISSUE-033
title: Build the sandboxed lab host and message protocol
epic: EPIC-07
depends_on: [ISSUE-001, ISSUE-003]
estimate: L
labels: [hands-on-labs, feature, labs, security]
spec_ordinal: 17
status: done
github: "#33"
---

## Context

AI-generated code must run offline with no access to the network, the app backend or the parent page.

## Scope

**In:**
- `src/labs/protocol.ts` message types
- `src/labs/sandbox/*.html` srcdoc documents with the specified CSP
- `LabRuntimeHost` with fresh Worker per run, timeouts and kill
- `src-tauri/capabilities/main.json` restricting IPC to the main window

**Out:**
- Language runtimes (separate issues)

## Acceptance Criteria

- [x] A test lab that calls `fetch('https://example.com')` gets a CSP error and no request leaves the machine
- [x] A test lab that tries to call Tauri IPC or read `parent.document` fails
- [x] A run exceeding `timeoutMs` is killed and reported as a timeout within 500 ms of the limit
- [x] Each run starts in a fresh Worker: a global set in one run is absent in the next
- [x] Only the `main` window is listed in the Tauri capability file

## Implementation Notes

DEC-20, DEC-21.

**Rule: run `make lab-security`** (not part of `make check`) after any change under `src/labs/sandbox/` or to
`src-tauri/src/nav_guard.rs`. It builds the debug binary, runs it in a private virtual KWin session with
`FEYNMAN_SELFTEST=lab` and a canary HTTP server, and prints PASS/FAIL per criterion above, cross-checked against the
canary's request log and the app's stderr (`scripts/lab-security.sh`, `src/labs/selftest/LabSelftest.tsx`,
`src-tauri/src/selftest.rs`; debug builds only).

**Which Tauri check rejected the forged IPC (#71, Tauri 2.13.0 / WebKitGTK).** `window.webkit.messageHandlers.ipc` is
reachable from the sandbox frame, and `src/labs/sandbox/forge-probe.boot.js` posts the raw invoke JSON that Tauri's own
JS posts. The `selftest_forged_probe` command never ran (`forgedProbeRan: false`):
- With a guessed `__TAURI_INVOKE_KEY__`, `Webview::on_message` (tauri `src/webview/mod.rs`) compares it with the random
  key the manager injected into the main frame only, and drops the message. stderr:
  `__TAURI_INVOKE_KEY__ expected <redacted per-run key> but received guessed-invoke-key-0123456789`.
- With no key, the message does not deserialize (`Message.invoke_key` is a required field, `src/ipc/protocol.rs`), so it
  is dropped silently, with no stderr line.
- `fetch('ipc://localhost/…')` from the frame fails (`TypeError: Load failed`, also blocked by `connect-src 'none'`),
  and `parent.document` throws `SecurityError: Sandbox access violation`.

The key is therefore the only barrier on this path: nothing else stops a frame from posting to the handler, so the key
must never reach a sandbox frame (it is injected into the main frame only).

Other results of the first run: a lab Worker's `fetch('https://example.com')` is rejected (`TypeError: Load failed`);
WebKit did not fire `securitypolicyviolation` inside the Worker, so the evidence is the rejected fetch, an empty canary
log for the `/lab-*` requests, and the control frame without the CSP reaching the canary (`GET /control`). A frame's
`location.href` to the canary is denied by `nav_guard.rs` (`feynman: navigation denied …/self-nav`) with no canary hit,
so the `on_navigation` hook does see subframe navigations on Linux. A `for(;;){}` run with `timeoutMs: 1000` reported
its timeout after 1001 ms; `KILL_GRACE_MS` stays 250.

## Spec Reference

- Platform & Stack » Lab runtimes and sandboxing
