---
id: ISSUE-013
title: Add the flashcards activity plugin
epic: EPIC-03
depends_on: [ISSUE-003]
estimate: S
labels: [practice-activities, feature, activities]
spec_ordinal: 35
status: done
github: "#13"
---

## Context

Adds the `flashcards` activity type so generated lessons can use it.

## Scope

**In:**
- `src/activities/flashcards/` with schema, validate, grade, View, guide.md and fixtures
- `flashcards` added to the `allowedActivityTypes` of the depth levels the spec allows, and `npm run gen:schemas` re-run

**Out:**
- Review scheduling (EPIC-06)

## Acceptance Criteria

- [ ] Space flips the current card and keys 1–4 rate again/hard/good/easy
- [ ] rawScore is (good + easy) / cards and the outcome is `ungraded` while some cards are unrated
- [ ] Hints are disabled for this type
- [ ] Every card produces a review seed

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Scope & Budget » Activity: flashcards
