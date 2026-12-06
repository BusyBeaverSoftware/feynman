---
id: ISSUE-031
title: Suggest remedial lessons for weak objectives
epic: EPIC-06
depends_on: [ISSUE-029, ISSUE-018]
estimate: M
labels: [learning-over-time, feature, generation]
spec_ordinal: 42
status: todo
github: "#31"
---

## Context

The learner chose suggest-and-approve adaptivity: weak objectives trigger an offer, never an automatic change.

## Scope

**In:**
- Suggestion card after assessment submit (depths 4–5; depth 3 via Help me with this)
- `generate_remedial_lesson` with planner role, `lesson.d3` limited to 600–1,200 words and 3–5 activities
- Insertion as a `remedial` lesson after the current one
- Not now suppression until mastery changes

**Out:**
- Automatic insertion (rejected, DEC-36)

## Acceptance Criteria

- [ ] After an assessment, objectives with evidence_count ≥ 2 and mastery < 0.6 are listed on a Suggestion card
- [ ] Add lesson inserts a `remedial` lesson immediately after the current lesson and generates it
- [ ] Not now hides the card until the objective's mastery changes
- [ ] No remedial lesson is ever created without the learner pressing Add lesson

## Implementation Notes

DEC-36.

## Spec Reference

- Scope & Budget » Assessments, mastery and adaptive suggestions
