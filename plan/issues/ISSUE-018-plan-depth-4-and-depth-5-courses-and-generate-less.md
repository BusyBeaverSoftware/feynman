---
id: ISSUE-018
title: Plan depth-4 and depth-5 courses and generate lessons just in time
epic: EPIC-04
depends_on: [ISSUE-006, ISSUE-008]
estimate: L
labels: [courses-every-depth, feature, generation]
spec_ordinal: 14
status: todo
github: "#18"
---

## Context

Mini-courses and Thorough courses are planned up front and written lesson by lesson so abandoned courses cost little.

## Scope

**In:**
- `gen/plan.rs` with `course-plan.d4/.d5` schemas
- Pending lesson rows from the plan
- `generate_lesson(lessonId)` with the writer role, plan and prior-lesson summaries; one-ahead pre-fetch
- `cancel_generation`

**Out:**
- Outline UI (separate issue)
- Remedial lessons (EPIC-06)
- Project activity (EPIC-08)

## Acceptance Criteria

- [ ] A depth-5 plan with 3–6 modules is saved and creates one `pending` lesson row per planned lesson
- [ ] Opening a pending lesson generates it; when it becomes ready, the next lesson in order starts generating and no other
- [ ] Each lesson request includes the plan and the stored 100-word summaries of earlier lessons
- [ ] A depth-4 plan with more than one module fails validation and goes through the repair path
- [ ] `cancel_generation` stops in-flight requests and leaves completed lessons intact
- [ ] The writer role and `lesson.d4/.d5` schemas are used for lesson calls

## Implementation Notes

DEC-12.

## Spec Reference

- Platform & Stack » Generation pipeline
- Scope & Budget » Depth levels
