---
id: ISSUE-004
title: Add the multiple-choice activity plugin
epic: EPIC-01
depends_on: [ISSUE-003]
estimate: S
labels: [ask-and-learn-slice, feature, activities]
spec_ordinal: 30
status: done
github: "#4"
---

## Context

Multiple choice is the first concrete activity and the one the slice's lessons rely on.

## Scope

**In:**
- `src/activities/mcq/` with schema, validate, grade, View, guide.md and fixtures
- Single and multiple-correct modes, seeded shuffle stored per attempt

**Out:**
- Review-card scheduling (EPIC-06 consumes reviewSeeds)

## Acceptance Criteria

- [ ] Single-answer grading scores 1 for the correct option and 0 otherwise; multiple-answer grading follows max(0,(correct−wrong)/totalCorrect), covered by table-driven tests at 100% branch coverage
- [ ] `validate` rejects duplicate keys, a wrong correct-count and 'all of the above' options
- [ ] Keys 1–6 toggle options and arrow keys move focus; the option order is the same when the attempt is revisited
- [ ] Graded mode shows each selected option's rationale

## Implementation Notes

DEC-30 (true/false is a two-option mcq).

## Spec Reference

- Scope & Budget » Activity: multiple choice
