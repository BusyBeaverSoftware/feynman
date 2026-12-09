---
id: ISSUE-032
title: Show progress statistics
epic: EPIC-06
depends_on: [ISSUE-029, ISSUE-030, ISSUE-022]
estimate: M
labels: [learning-over-time, feature, progress]
spec_ordinal: 44
status: done
github: "#32"
---

## Context

The learner sees what they have mastered, what is due and what they have spent — without gamification.

## Scope

**In:**
- `migrations/002_progress_views.sql`
- `Progress.tsx` per-course and overall sections
- Reading-time recording with the idle cap

**Out:**
- Streaks, badges, goals

## Acceptance Criteria

- [ ] Per course, the screen shows lessons completed/total, latest assessment scores and per-objective mastery bars with the number printed
- [ ] It shows cards due today and in the next 7 days, and reviews per day for 30 days as a bar chart
- [ ] Total study time excludes idle time beyond 10 minutes per block
- [ ] Month-to-date and all-time spend by provider match the sums of `cost_events`

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Scope & Budget » Progress statistics
