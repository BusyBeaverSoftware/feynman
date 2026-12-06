---
id: ISSUE-011
title: Apply theme tokens, dark mode and the accessibility floor
epic: EPIC-02
depends_on: [ISSUE-003, ISSUE-008]
estimate: M
labels: [quality-floor, feature, ui, a11y]
spec_ordinal: 26
status: todo
github: "#11"
---

## Context

The v1 floor is keyboard operation plus a contrast- and colour-blind-safe palette in both themes.

## Scope

**In:**
- `src/theme/tokens.css` light and dark tokens following the system setting
- `src/theme/contrast.test.ts`
- 2 px focus rings with 3:1 contrast
- Outcome badges with icon + word
- `src/strings/en.ts` for UI strings

**Out:**
- Screen-reader labelling and text scaling (deferred)

## Acceptance Criteria

- [ ] `contrast.test.ts` asserts 4.5:1 for body text and 3:1 for large text and focus rings in both themes and passes
- [ ] Switching the OS theme switches Feynman between light and dark without a restart
- [ ] Correct, partial and incorrect outcomes each show a distinct icon and word, verified by a component test
- [ ] No UI string literal appears in `src/screens/` outside `src/strings/en.ts` (lint rule or test)

## Implementation Notes

DEC-26, DEC-27.

## Spec Reference

- Style & Feel » Interaction principles and accessibility floor
- Style & Feel » Feel and comparables
