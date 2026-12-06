---
id: ISSUE-015
title: Add the ordering activity plugin
epic: EPIC-03
depends_on: [ISSUE-003]
estimate: S
labels: [practice-activities, feature, activities]
spec_ordinal: 37
status: todo
github: "#15"
---

## Context

Adds the `ordering` activity type so generated lessons can use it.

## Scope

**In:**
- `src/activities/ordering/` with schema, validate, grade, View, guide.md and fixtures
- `ordering` added to the `allowedActivityTypes` of the depth levels the spec allows, and `npm run gen:schemas` re-run

**Out:**
- Review scheduling (EPIC-06)

## Acceptance Criteria

- [ ] Grading uses `lcsRatio`: one misplaced item in ten scores 0.9
- [ ] Items are displayed in a seeded shuffle that is never the correct order
- [ ] Space lifts the focused item, arrow keys move it and Space drops it; drag is optional
- [ ] `monospace: true` renders items as code lines (Parsons problems)

## Implementation Notes

DEC-30, DEC-32.

## Spec Reference

- Scope & Budget » Activity: ordering
