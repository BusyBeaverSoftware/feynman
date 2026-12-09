---
id: ISSUE-042
title: Add the capstone project activity
epic: EPIC-08
depends_on: [ISSUE-039, ISSUE-018]
estimate: M
labels: [ai-graded-writing, feature, activities]
spec_ordinal: 41
status: done
github: "#42"
---

## Context

Thorough courses end with a project graded against a rubric.

## Scope

**In:**
- `src/activities/project/` schema, grade, View (brief, milestone checklist, deliverable editors, file picker)
- File deliverables copied into the course media directory
- Draft saving
- Project placed in the last module of depth-5 plans

**Out:**
- Binary file analysis

## Acceptance Criteria

- [ ] A depth-5 course's last module contains exactly one project activity
- [ ] Text-readable files up to 200 KB are sent to the grader; others are listed by name only
- [ ] Saving a draft keeps deliverables without creating a graded attempt
- [ ] The grade lists each rubric criterion's level and comment

## Implementation Notes

Cut order: first to go.

## Spec Reference

- Scope & Budget » Activity: project
