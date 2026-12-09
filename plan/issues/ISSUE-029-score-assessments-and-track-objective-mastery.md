---
id: ISSUE-029
title: Score assessments and track objective mastery
epic: EPIC-06
depends_on: [ISSUE-004, ISSUE-008]
estimate: M
labels: [learning-over-time, feature, progress]
spec_ordinal: 42
status: done
github: "#29"
---

## Context

Assessments turn activities into a score against a pass threshold; mastery per objective drives suggestions and progress.

## Scope

**In:**
- Assessment block rendering with Submit assessment and score vs passThreshold
- `src/progress/mastery.ts` and `objective_mastery` updates
- Retake with the same items

**Out:**
- Suggestions (separate issue)

## Acceptance Criteria

- [ ] An assessment's score is Σ(score×points)/Σpoints over its activities' latest attempts and is shown with Passed/Not passed
- [ ] Every graded attempt updates mastery as 0.6×old + 0.4×score for each of the activity's objectives, covered by tests
- [ ] Retaking an assessment re-uses the same items and records new attempts
- [ ] No timer appears anywhere in an assessment

## Implementation Notes

DEC-35.

## Spec Reference

- Scope & Budget » Assessments, mastery and adaptive suggestions
