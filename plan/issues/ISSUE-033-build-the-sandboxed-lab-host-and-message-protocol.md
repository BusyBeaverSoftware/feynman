---
id: ISSUE-033
title: Build the sandboxed lab host and message protocol
epic: EPIC-07
depends_on: [ISSUE-001, ISSUE-003]
estimate: L
labels: [hands-on-labs, feature, labs, security]
spec_ordinal: 17
status: todo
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

- [ ] A test lab that calls `fetch('https://example.com')` gets a CSP error and no request leaves the machine
- [ ] A test lab that tries to call Tauri IPC or read `parent.document` fails
- [ ] A run exceeding `timeoutMs` is killed and reported as a timeout within 500 ms of the limit
- [ ] Each run starts in a fresh Worker: a global set in one run is absent in the next
- [ ] Only the `main` window is listed in the Tauri capability file

## Implementation Notes

DEC-20, DEC-21.

## Spec Reference

- Platform & Stack » Lab runtimes and sandboxing
