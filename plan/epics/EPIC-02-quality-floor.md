---
id: EPIC-02
title: Keyboard, accessibility and teaching-quality checks
goal: The learner can drive every screen from the keyboard in light or dark theme, and can measure whether lessons actually teach.
issues: [ISSUE-009, ISSUE-010, ISSUE-011]
depends_on: [EPIC-01]
ordinal: 2
status: todo
---

## Definition of Done

- [ ] `?` opens a help overlay listing every global shortcut, and each listed shortcut works
- [ ] Switching between light and dark theme keeps every text and focus ring at the specified contrast, verified by a test
- [ ] `npm run eval` generates the 10 eval lessons and records the learner's 1–5 ratings in `eval/runs/<timestamp>/`
