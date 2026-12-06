---
id: EPIC-01
title: Ask-and-learn vertical slice
goal: The learner types a query, picks Explainer or Lesson, reads a generated lesson and answers graded multiple-choice questions that are still there after a restart.
issues: [ISSUE-001, ISSUE-002, ISSUE-003, ISSUE-004, ISSUE-005, ISSUE-006, ISSUE-007, ISSUE-008]
depends_on: []
ordinal: 1
status: todo
---

## Definition of Done

- [ ] Launching the installed `.deb` opens Feynman; typing a query, choosing depth 2 or 3 and pressing Learn shows a generated lesson within 60 seconds
- [ ] The lesson renders text, callouts and worked examples, and its multiple-choice activities can be answered with the keyboard and show correct/incorrect with an icon and a word
- [ ] Quitting and relaunching the app shows the course on Home and the previous answers on reopening it
- [ ] With no Anthropic key set, Learn is disabled and links to Settings; after entering a key it works
- [ ] `make check` passes on a clean checkout
