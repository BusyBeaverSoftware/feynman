---
id: ISSUE-030
title: Schedule spaced review with FSRS and build the Review screen
epic: EPIC-06
depends_on: [ISSUE-013, ISSUE-002, ISSUE-008]
estimate: L
labels: [learning-over-time, feature, review]
spec_ordinal: 43
status: todo
github: "#30"
---

## Context

Spaced review is what makes learning stick, and is never on the cut list.

## Scope

**In:**
- `src/review/` with ts-fsrs (0.9 retention)
- Review card creation from reviewSeeds for review-enabled courses
- `Review.tsx` session, `review_logs`
- Add to review toggle for depths 2–3; default on for 4–5
- Due count on Home
- Suspend (S)

**Out:**
- Custom FSRS parameter fitting

## Acceptance Criteria

- [ ] Grading an activity in a review-enabled course creates one `review_cards` row per review seed, once
- [ ] The Review screen shows due cards one at a time; Space reveals the back and 1–4 rate it
- [ ] A session stops after 50 cards and introduces at most 20 new cards per day
- [ ] Each rating writes a `review_logs` row and a new due date from ts-fsrs
- [ ] Home shows 'Due for review (N)' matching the number of due, unsuspended cards
- [ ] Depth-1 courses never create cards

## Implementation Notes

DEC-37.

## Spec Reference

- Scope & Budget » Spaced review
