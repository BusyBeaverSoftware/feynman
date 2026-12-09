---
id: ISSUE-028
title: Generate offline narration with Piper
epic: EPIC-05
depends_on: [ISSUE-002, ISSUE-006, ISSUE-008]
estimate: L
labels: [rich-media, feature, media, audio]
spec_ordinal: 16
status: done
github: "#28"
---

## Context

Narration is one of the reasons to use Feynman over a chat window and must work offline.

## Scope

**In:**
- Piper sidecar in `binaries/`, voice download to `runtimes/piper/` on first use
- `media/speakable.rs` Markdown-to-speech text
- Ogg Opus encoding at 32 kbit/s
- Narration bar with play/pause (Space), block highlighting

**Out:**
- Cloud voices
- Voice choice beyond the setting value

## Acceptance Criteria

- [ ] After a lesson is saved, every text block with `narrate: true` gets a `narration` media row that becomes `ready` without user action
- [ ] Narration audio plays with the network disconnected
- [ ] Code blocks are not read aloud and KaTeX is read as its source, covered by `speakable.rs` tests
- [ ] The narration bar highlights the block being read and Space toggles play/pause
- [ ] Encoded audio is at most 0.3 MB per minute
- [ ] The `.deb` bundles the Piper binary but not the voice model, and stays under 80 MB

## Implementation Notes

DEC-19.

## Spec Reference

- Platform & Stack » Media pipeline
