---
id: ISSUE-002
title: Create the SQLite store with migrations and typed repository commands
epic: EPIC-01
depends_on: [ISSUE-001]
estimate: M
labels: [ask-and-learn-slice, feature, data]
spec_ordinal: 15
status: done
github: "#2"
---

## Context

Courses, lessons, activities and attempts must survive restarts; the spec fixes the schema and that the front end only reaches it through typed commands.

## Scope

**In:**
- `rusqlite` + `rusqlite_migration` setup with WAL and foreign keys
- `migrations/001_init.sql` exactly as specified
- `db/repo_*.rs` functions for courses, lessons, activities, attempts and settings, exposed as Tauri commands
- `src/ipc/` typed wrappers

**Out:**
- Progress views (later issue)
- Media file deletion beyond the course directory

## Acceptance Criteria

- [ ] On first launch `feynman.sqlite3` is created in the app-data directory with every table from `001_init.sql`
- [ ] `cargo test` runs the migrations up on an empty database and asserts the table list
- [ ] `delete_course` removes the course's rows by cascade and its `media/<courseId>/` directory, verified by a Rust test
- [ ] The front end compiles only against `src/ipc/` wrappers; no front-end file imports a SQL string (grep check in a test)

## Implementation Notes

DEC-14, DEC-15. ULID ids, ISO-8601 UTC timestamps.

## Spec Reference

- Platform & Stack » Local data store
