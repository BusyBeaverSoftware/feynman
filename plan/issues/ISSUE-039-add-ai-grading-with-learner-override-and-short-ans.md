---
id: ISSUE-039
title: Add AI grading with learner override and short-answer equivalence
epic: EPIC-08
depends_on: [ISSUE-005, ISSUE-003, ISSUE-012]
estimate: M
labels: [ai-graded-writing, feature, ai, activities]
spec_ordinal: 29
status: done
github: "#39"
---

## Context

Written answers need rubric-based AI grading through the grader role, and the learner must be able to dispute it.

## Scope

**In:**
- `grade_with_ai` Tauri command using the grader role and a fixed AiGradeResponse schema
- `ctx.aiGrade` in GradeContext
- Disagree flow in ActivityCard (self-grade, `overriddenByLearner`)
- Short-answer AI equivalence when online
- Pending grades re-run on next online launch

**Out:**
- Activity-specific rubrics (their issues)

## Acceptance Criteria

- [ ] `grade_with_ai` returns criteria levels, overall feedback and at most 3 misconceptions, validated against its schema
- [ ] A short answer matching no accepted answer is marked equivalent or not by one grader call when online
- [ ] Disagree replaces the AI grade with the learner's self-grade and stores `overriddenByLearner: true`
- [ ] A grade requested offline is stored as `pending` and graded automatically on the next launch with a connection
- [ ] Grader calls write `cost_events` with purpose `grading`

## Implementation Notes

DEC-10 (grader role).

## Spec Reference

- Scope & Budget » Activity framework: shared base contract
- Scope & Budget » Activity: short answer
