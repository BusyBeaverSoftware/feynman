---
id: ISSUE-016
title: Add the categorize activity plugin
epic: EPIC-03
depends_on: [ISSUE-003]
estimate: S
labels: [practice-activities, feature, activities]
spec_ordinal: 38
status: done
github: "#16"
---

## Context

Adds the `categorize` activity type so generated lessons can use it.

## Scope

**In:**
- `src/activities/categorize/` with schema, validate, grade, View, guide.md and fixtures
- `categorize` added to the `allowedActivityTypes` of the depth levels the spec allows, and `npm run gen:schemas` re-run

**Out:**
- Review scheduling (EPIC-06)

## Acceptance Criteria

- [ ] `validate` rejects items pointing at unknown categories and categories with no items
- [ ] rawScore is correctly placed items / items
- [ ] Keys 1–5 send the focused item to that category and 0 returns it to the pool
- [ ] Each item produces a review seed with the category label as the back

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Scope & Budget » Activity: categorize
