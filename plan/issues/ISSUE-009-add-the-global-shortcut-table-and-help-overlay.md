---
id: ISSUE-009
title: Add the global shortcut table and help overlay
epic: EPIC-02
depends_on: [ISSUE-008]
estimate: M
labels: [quality-floor, feature, ui]
spec_ordinal: 10
status: todo
github: "#9"
---

## Context

Keyboard operation is the v1 accessibility floor; one table keeps shortcuts consistent and discoverable.

## Scope

**In:**
- `src/keyboard/shortcuts.ts` with every global shortcut in the spec
- `?` help overlay
- Wiring for Ctrl+K, Alt+1..5, Ctrl+Enter, J/K, Ctrl+]/[, H, Space, Ctrl+R

**Out:**
- Activity-internal keys (owned by each plugin)

## Acceptance Criteria

- [ ] Pressing `?` opens an overlay listing exactly the entries of `shortcuts.ts`, and Escape closes it
- [ ] Ctrl+K focuses the Home query box from any screen; Alt+3 selects Lesson
- [ ] J and K move focus between blocks in the reader; Space does nothing while focus is in a text input
- [ ] A unit test fails if two entries in `shortcuts.ts` share a key combination

## Implementation Notes

DEC-06.

## Spec Reference

- Product Type » Keyboard and command surface
