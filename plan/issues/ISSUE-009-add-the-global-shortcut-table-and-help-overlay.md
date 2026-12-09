---
id: ISSUE-009
title: Add the global shortcut table and help overlay
epic: EPIC-02
depends_on: [ISSUE-008, ISSUE-008b]
estimate: M
labels: [quality-floor, feature, ui]
spec_ordinal: 10
status: done
github: "#9"
---

## Context

Keyboard operation is the v1 accessibility floor; one table keeps shortcuts consistent and discoverable.

## Scope

**In:**
- `src/keyboard/shortcuts.ts` with every global shortcut from the spec whose action exists when this merges
- `?` help overlay
- Wiring for Ctrl+K, Alt+1..5, Ctrl+Enter, J/K and H

**Out:**
- Activity-internal keys (each plugin owns them)
- Shortcuts whose screen or feature does not exist yet. Each one is added to the table, with a test, by the issue that builds its action:
  - Ctrl+] and Ctrl+[: the multi-lesson outline (#20)
  - Space: narration (#28)
  - Ctrl+R: the Review screen (#30)

## Acceptance Criteria

- [ ] Pressing `?` opens an overlay listing exactly the entries of `shortcuts.ts`, and Escape closes it and returns focus to where it was (vitest)
- [ ] Ctrl+K focuses the Home query box from any screen, including from `/settings`; Alt+3 selects Lesson on Home, and Alt+1, Alt+4 and Alt+5 do nothing while those depths are disabled (vitest)
- [ ] Ctrl+Enter on Home starts Learn when Learn is enabled (vitest); inside an activity it submits that activity, as it does today (existing `ActivityCard` test)
- [ ] J and K move focus to the next and previous block in the reader; H reveals the next hint of the activity that holds focus (vitest)
- [ ] J, K, H and ? do nothing while focus is in a text input, textarea, select or contenteditable element (vitest)
- [ ] A unit test fails if two entries in `shortcuts.ts` share a key combination
- [ ] `make check` passes

## Implementation Notes

DEC-06.

## Spec Reference

- Product Type » Keyboard and command surface
