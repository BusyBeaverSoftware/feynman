---
id: ISSUE-019
title: Add the Library screen
epic: EPIC-04
depends_on: [ISSUE-002, ISSUE-008]
estimate: S
labels: [courses-every-depth, feature, ui]
spec_ordinal: 9
status: done
github: "#19"
---

## Context

Past courses must be findable once there are more than eight.

## Scope

**In:**
- `Library.tsx` with text and depth filters, sort by last opened, archive and delete

**Out:**
- Search inside lesson content

## Acceptance Criteria

- [ ] Typing in the filter narrows the list by title and query
- [ ] Archive hides a course from Home but keeps it in Library under an Archived filter
- [ ] Delete asks for confirmation inside the page (no browser dialog) and removes the course and its media directory

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Product Type » Screens and navigation
