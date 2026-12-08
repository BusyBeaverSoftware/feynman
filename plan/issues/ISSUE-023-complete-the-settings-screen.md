---
id: ISSUE-023
title: Complete the Settings screen
epic: EPIC-04
depends_on: [ISSUE-005]
estimate: M
labels: [courses-every-depth, feature, ui]
spec_ordinal: 18
status: done
github: "#23"
---

## Context

Model choices, thresholds, theme and the YouTube and image keys must be configurable before media and cost features use them.

## Scope

**In:**
- `Settings.tsx` sections: API keys (anthropic, youtube, imagegen), models per role, cost thresholds, narration voice, theme
- `settings.rs` typed get/set with the spec's defaults

**Out:**
- The image model list (free-text field)

## Acceptance Criteria

- [ ] Each settings key in the spec has its default on first launch
- [ ] Keys show only Set / Not set and can be replaced or removed
- [ ] Changing `models.writer` changes the model used by the next writer request (verified with RecordedClient)
- [ ] Removing the YouTube key hides video blocks' search without errors

## Implementation Notes

DEC-10, DEC-22.

## Spec Reference

- Platform & Stack » Secrets, settings and cost metering
