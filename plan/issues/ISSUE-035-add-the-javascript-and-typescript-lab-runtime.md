---
id: ISSUE-035
title: Add the JavaScript and TypeScript lab runtime
epic: EPIC-07
depends_on: [ISSUE-033]
estimate: M
labels: [hands-on-labs, feature, labs]
spec_ordinal: 17
status: done
github: "#35"
---

## Context

JavaScript and TypeScript labs run in a Worker, with TypeScript transpiled by sucrase.

## Scope

**In:**
- Worker runner with console capture to stdout/stderr
- sucrase transpile step
- stdin provided as a readable string
- assert-test execution

**Out:**
- Node APIs (fs, process)

## Acceptance Criteria

- [ ] `console.log` output appears in the output pane in order
- [ ] A TypeScript file with type annotations runs after transpilation
- [ ] An assert test that throws is reported as failed with its message
- [ ] An infinite loop is killed by the timeout

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Platform & Stack » Lab runtimes and sandboxing
