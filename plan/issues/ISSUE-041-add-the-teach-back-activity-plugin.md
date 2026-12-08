---
id: ISSUE-041
title: Add the teach-back activity plugin
epic: EPIC-08
depends_on: [ISSUE-039]
estimate: M
labels: [ai-graded-writing, feature, activities]
spec_ordinal: 34
status: done
github: "#41"
---

## Context

Explaining a concept simply exposes gaps; feedback names missing ideas and jargon.

## Scope

**In:**
- `src/activities/teach_back/` schema, code-defined rubric (accuracy 40, coverage 30, plainness 15, example 15), grade, View with audience and forbidden-terms panel

**Out:**
- Model-generated rubrics

## Acceptance Criteria

- [ ] The rubric sent to the grader is the fixed four-criterion rubric regardless of generated content
- [ ] Feedback lists the `mustCover` ideas that were missing and quotes forbidden jargon used
- [ ] The side panel shows the audience and forbidden terms but not the `mustCover` list
- [ ] Misconceptions from the grade are stored in `result_json`

## Implementation Notes

DEC-31. Cut order: sixth to go.

## Spec Reference

- Scope & Budget » Activity: teach-back
