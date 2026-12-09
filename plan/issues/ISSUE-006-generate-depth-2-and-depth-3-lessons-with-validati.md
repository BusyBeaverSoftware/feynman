---
id: ISSUE-006
title: Generate depth-2 and depth-3 lessons with validation and one repair pass
epic: EPIC-01
depends_on: [ISSUE-005, ISSUE-002, ISSUE-003, ISSUE-004]
estimate: L
labels: [ask-and-learn-slice, feature, generation]
spec_ordinal: 14
status: done
github: "#6"
---

## Context

This is the core action: a query and a depth become a saved lesson that fits the depth's bounds.

## Scope

**In:**
- `src/depth/levels.ts` DEPTH_LEVELS for all five levels and `checkLesson()`
- `src/lesson/schema.ts` Lesson/Block Zod schemas; generated `schemas/lesson.d2.json`, `lesson.d3.json` limited to registered activity types
- `gen/orchestrator.rs` `start_generation` for depths 2–3, `gen/lesson.rs`, `gen/repair.rs`, `gen://progress` events
- `validate_lesson` round trip running plugin `validate()`
- `generation_log` writes

**Out:**
- Depth 1 and 4–5 (EPIC-04)
- Media resolution and narration (EPIC-05)
- Cost estimate (EPIC-04)

## Acceptance Criteria

- [ ] Starting a depth-2 generation with a recorded client response saves a course, one lesson and its activities, and emits progress events through `done`
- [ ] A response violating the JSON Schema triggers exactly one repair call; a second failure drops the invalid activities and logs to `generation_log`
- [ ] A lesson with no remaining text blocks after repair is saved as `failed`
- [ ] `checkLesson()` flags a depth-2 lesson with 5 inline activities (bound 2–3) and a word count outside ±15%, covered by tests
- [ ] The planner role is used with `lesson.d2.json` / `lesson.d3.json` and the request's schema lists only registered activity types
- [ ] A live run (manual) with a real key produces a depth-3 lesson for 'how does TCP congestion control work' that renders without validation errors

## Implementation Notes

DEC-12 (plan/JIT applies to 4–5 later), DEC-13, DEC-28. Risk: large union schemas — see Risks table.

## Spec Reference

- Platform & Stack » Generation pipeline
- Scope & Budget » Depth levels
