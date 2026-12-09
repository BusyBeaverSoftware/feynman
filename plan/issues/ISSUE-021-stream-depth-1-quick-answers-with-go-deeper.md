---
id: ISSUE-021
title: Stream depth-1 quick answers with Go deeper
epic: EPIC-04
depends_on: [ISSUE-006, ISSUE-008]
estimate: M
labels: [courses-every-depth, feature, generation]
spec_ordinal: 14
status: done
github: "#21"
---

## Context

Quick direct answers are the cheapest, most frequent use and the entry point to deeper levels.

## Scope

**In:**
- `gen/quick.rs` plain Markdown stream from the writer role at effort low
- `QuickAnswer.tsx` with streamed rendering, optional Mermaid source kept for EPIC-05, and four Go deeper buttons
- Enable depth 1 on Home

**Out:**
- Diagram rendering (EPIC-05)

## Acceptance Criteria

- [ ] The first tokens of a depth-1 answer appear on screen within 3 seconds of pressing Learn on a normal connection
- [ ] The saved course has one lesson with a text block and, when the answer contained a ```mermaid fence, a diagram block
- [ ] Each Go deeper button starts a new generation of the same query at depth 2, 3, 4 or 5
- [ ] Depth-1 answers create no activities and no review cards

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Platform & Stack » Generation pipeline
- Product Type » Screens and navigation
