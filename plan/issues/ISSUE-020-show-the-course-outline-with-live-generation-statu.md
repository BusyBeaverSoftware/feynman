---
id: ISSUE-020
title: Show the course outline with live generation status
epic: EPIC-04
depends_on: [ISSUE-018]
estimate: M
labels: [courses-every-depth, feature, ui]
spec_ordinal: 9
status: todo
github: "#20"
---

## Context

Multi-lesson courses need navigation and visible progress while lessons generate in the background.

## Scope

**In:**
- Outline panel in `Course.tsx` with module/lesson status icons
- Subscription to `gen://progress`
- Retry on failed lessons
- Ctrl+] / Ctrl+[ lesson navigation

**Out:**
- Depth 2–3 courses (outline hidden)

## Acceptance Criteria

- [ ] The outline shows pending, generating, ready, failed and completed states with distinct icons and words
- [ ] Progress events update the outline without moving the reader's scroll or focus
- [ ] A failed lesson shows Retry, which regenerates only that lesson
- [ ] Navigating away from a generating course and back shows its current status

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Product Type » Screens and navigation
