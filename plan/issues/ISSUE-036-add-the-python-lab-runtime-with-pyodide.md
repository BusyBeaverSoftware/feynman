---
id: ISSUE-036
title: Add the Python lab runtime with Pyodide
epic: EPIC-07
depends_on: [ISSUE-033]
estimate: M
labels: [hands-on-labs, feature, labs]
spec_ordinal: 17
status: done
github: "#36"
---

## Context

Python labs run fully offline in Pyodide bundled with the app.

## Scope

**In:**
- Pyodide bundled into `runtimes/pyodide/` and loaded on first Python lab
- stdin/stdout/stderr bridging
- assert tests
- Inclusion in the .deb

**Out:**
- Installing packages at run time

## Acceptance Criteria

- [x] A Python lab prints output with the network disconnected
- [x] Pyodide is loaded only when the first Python lab opens, and later labs reuse the downloaded files
- [x] A failing `assert` test is reported with its message
- [x] The `.deb` includes Pyodide and stays under 80 MB

## Implementation Notes

Risk: WebKitGTK compatibility — spike this first in the epic if Python labs are critical.

## Spec Reference

- Platform & Stack » Lab runtimes and sandboxing
