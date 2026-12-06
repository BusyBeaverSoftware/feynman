---
id: ISSUE-012
title: Add the short-answer activity plugin
epic: EPIC-03
depends_on: [ISSUE-003]
estimate: S
labels: [practice-activities, feature, activities]
spec_ordinal: 31
status: todo
github: "#12"
---

## Context

Adds the `short_answer` activity type so generated lessons can use it.

## Scope

**In:**
- `src/activities/short_answer/` with schema, validate, grade, View, guide.md and fixtures
- `short_answer` added to the `allowedActivityTypes` of the depth levels the spec allows, and `npm run gen:schemas` re-run

**Out:**
- Review scheduling (EPIC-06)

## Acceptance Criteria

- [ ] Text answers match after trimming, whitespace collapse and the configured case and punctuation rules; numeric answers match within absolute or relative tolerance, accepting the configured unit suffix, covered by table-driven tests
- [ ] With no match and `allowAiEquivalence`, the grade is 0 with the 'couldn't check alternative phrasings' feedback until EPIC-08 adds the AI check
- [ ] The input shows the unit as a suffix and Ctrl+Enter submits
- [ ] `grade.ts` reaches 100% branch coverage

## Implementation Notes

AI equivalence arrives with ISSUE-039 (grade_with_ai) in EPIC-08.

## Spec Reference

- Scope & Budget » Activity: short answer
