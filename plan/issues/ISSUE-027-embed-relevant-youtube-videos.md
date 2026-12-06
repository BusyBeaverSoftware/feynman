---
id: ISSUE-027
title: Embed relevant YouTube videos
epic: EPIC-05
depends_on: [ISSUE-024, ISSUE-023]
estimate: M
labels: [rich-media, feature, media]
spec_ordinal: 16
status: todo
github: "#27"
---

## Context

Short videos help for visual and procedural topics; they are embedded, never downloaded.

## Scope

**In:**
- `media/youtube.rs` search.list + videos.list, duration filter, grader pick
- Video block with youtube-nocookie embed
- Offline placeholder with stored thumbnail and title

**Out:**
- Downloading videos

## Acceptance Criteria

- [ ] A video request embeds a video no longer than `maxMinutes` via `youtube-nocookie.com/embed/<id>`
- [ ] Offline, the block shows the stored thumbnail, title and 'available when online'
- [ ] A `quotaExceeded` error is logged to `generation_log` and the block shows Retry
- [ ] Videos never autoplay

## Implementation Notes

DEC-18. Risk: YouTube quota.

## Spec Reference

- Platform & Stack » Media pipeline
