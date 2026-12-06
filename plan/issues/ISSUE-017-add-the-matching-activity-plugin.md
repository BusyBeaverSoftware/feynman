---
id: ISSUE-017
title: Add the matching activity plugin
epic: EPIC-03
depends_on: [ISSUE-003]
estimate: M
labels: [practice-activities, feature, activities]
spec_ordinal: 36
status: todo
github: "#17"
---

## Context

Adds the `matching` activity type so generated lessons can use it.

## Scope

**In:**
- `src/activities/matching/` with schema, validate, grade, View, guide.md and fixtures
- `matching` added to the `allowedActivityTypes` of the depth levels the spec allows, and `npm run gen:schemas` re-run

**Out:**
- Review scheduling (EPIC-06)

## Acceptance Criteria

- [ ] `validate` rejects pairs that reuse a right item or leave a left item unpaired, and right lists longer than left + 3
- [ ] rawScore is correctly matched left items / left items, with per-left-item results
- [ ] Keyboard: Enter picks a left item, arrows move to a right item, Enter connects, Delete clears
- [ ] Connected pairs are shown with matching numbers as well as lines
- [ ] Each pair produces a review seed

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Scope & Budget » Activity: matching
