---
id: ISSUE-014
title: Add the fill-in-the-blank activity plugin
epic: EPIC-03
depends_on: [ISSUE-003]
estimate: S
labels: [practice-activities, feature, activities]
spec_ordinal: 32
status: done
github: "#14"
---

## Context

Adds the `fill_blank` activity type so generated lessons can use it.

## Scope

**In:**
- `src/activities/fill_blank/` with schema, validate, grade, View, guide.md and fixtures
- `fill_blank` added to the `allowedActivityTypes` of the depth levels the spec allows, and `npm run gen:schemas` re-run

**Out:**
- Review scheduling (EPIC-06)

## Acceptance Criteria

- [ ] `validate` rejects a template token without a blank, a blank without a token, and choices missing an accepted answer
- [ ] rawScore is the mean of per-blank matches and `items` reports each blank
- [ ] Blanks render inline as inputs, or selects when `choices` exist, and Tab moves between them
- [ ] Each blank produces one review seed with the blank shown as ____

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Scope & Budget » Activity: fill in the blank
