---
id: ISSUE-008
title: Build the Home screen and lesson reader with saved attempts
epic: EPIC-01
depends_on: [ISSUE-002, ISSUE-004, ISSUE-006]
estimate: M
labels: [ask-and-learn-slice, feature, ui]
spec_ordinal: 9
status: todo
github: "#8"
---

## Context

The slice is only runnable once the learner can ask from Home, read the lesson and have answers saved.

## Scope

**In:**
- `Home.tsx`: query box (500 chars), five-step depth selector with names and descriptions (depths 1, 4, 5 disabled until EPIC-04), Learn button, recent courses
- `Course.tsx` reader for text, callout, worked-example and activity blocks; assessment blocks rendered as a list of activities
- Left rail navigation
- Attempt saving via `src/ipc/`

**Out:**
- Diagrams, images, video, narration (EPIC-05)
- Outline for multi-lesson courses (EPIC-04)

## Acceptance Criteria

- [ ] Typing a query, choosing Lesson and pressing Learn navigates to the course and shows progress until the lesson renders
- [ ] Answering a multiple-choice activity saves an `attempts` row; relaunching the app and reopening the course shows the graded answer
- [ ] Home lists the eight most recent courses, newest first
- [ ] Body text is limited to a 72-character measure
- [ ] Every control on Home and in the reader is reachable with Tab in visual order

## Implementation Notes

DEC-26, DEC-28. Depth names on the selector come from DEPTH_LEVELS.

## Spec Reference

- Product Type » Screens and navigation
- Style & Feel » Feel and comparables
