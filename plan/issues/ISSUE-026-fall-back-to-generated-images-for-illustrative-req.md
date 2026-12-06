---
id: ISSUE-026
title: Fall back to generated images for illustrative requests
epic: EPIC-05
depends_on: [ISSUE-024, ISSUE-023]
estimate: M
labels: [rich-media, feature, media]
spec_ordinal: 16
status: todo
github: "#26"
---

## Context

When no web image fits an illustrative request, a generated one is better than nothing; factual images are never generated.

## Scope

**In:**
- `media/imagegen.rs` adapter interface with the OpenAI Images adapter
- `media.imageModel` setting
- 'AI-generated illustration' label
- Cost events for images

**Out:**
- Other image providers

## Acceptance Criteria

- [ ] An illustrative request with `allowGenerated: true` and no accepted web candidate produces a 1024×1024 image labelled 'AI-generated illustration'
- [ ] A factual request never calls the image API (verified with a mock)
- [ ] With no image key set, the block falls back to the text placeholder
- [ ] Each generated image writes a `cost_events` row with provider `imagegen`

## Implementation Notes

DEC-17. Cut order: third to go.

## Spec Reference

- Platform & Stack » Media pipeline
