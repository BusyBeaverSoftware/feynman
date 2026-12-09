---
id: ISSUE-040
title: Add the free-response activity plugin
epic: EPIC-08
depends_on: [ISSUE-039]
estimate: M
labels: [ai-graded-writing, feature, activities]
spec_ordinal: 33
status: done
github: "#40"
---

## Context

Free responses test understanding in the learner's own words.

## Scope

**In:**
- `src/activities/free_response/` schema, validate, grade (ai and self modes), View with word count and rubric checklist

**Out:**
- Teach-back (separate type)

## Acceptance Criteria

- [ ] `validate` rejects rubrics whose points do not sum to `points` or with no required criterion
- [ ] rawScore = Σ(points × level weight)/Σpoints, capped at 0.5 when a required criterion is not met, covered by tests
- [ ] Feedback lists each criterion's level and comment, then the model answer
- [ ] The word count shows live against `wordRange`, and submitting outside it warns but is allowed
- [ ] Self mode's rubric checklist is operable with arrow keys

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Scope & Budget » Activity: free response
