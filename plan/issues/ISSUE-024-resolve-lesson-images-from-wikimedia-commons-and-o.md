---
id: ISSUE-024
title: Resolve lesson images from Wikimedia Commons and Openverse
epic: EPIC-05
depends_on: [ISSUE-005, ISSUE-002, ISSUE-006, ISSUE-008]
estimate: L
labels: [rich-media, feature, media]
spec_ordinal: 16
status: todo
github: "#24"
---

## Context

Real, licensed photos make lessons concrete; the grader model picks a relevant one or none.

## Scope

**In:**
- `media/wikimedia.rs`, `media/openverse.rs`, `media/verify.rs` (grader vision pick)
- `media` rows, file download, sha256 naming, licence and attribution
- Background resolution after lesson save with placeholders and per-block Retry
- Image block renderer with attribution line

**Out:**
- Generated images (separate issue)
- Videos

## Acceptance Criteria

- [ ] An image request is resolved to a stored file under `media/<courseId>/<sha256>.<ext>` with licence and attribution shown under the image
- [ ] Openverse is queried only when Commons returns fewer than 3 candidates
- [ ] When the grader returns `bestIndex: null`, a factual image shows a text placeholder with the alt text
- [ ] Candidates without licence metadata are never chosen
- [ ] A network failure marks the media row `failed` and shows Retry; the lesson stays `ready`
- [ ] Lesson text renders before any image finishes resolving

## Implementation Notes

DEC-16, DEC-17. Risk: off-topic results.

## Spec Reference

- Platform & Stack » Media pipeline
