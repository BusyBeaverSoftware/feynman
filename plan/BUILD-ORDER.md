# Feynman — Build Order

> Stage: epics-and-issues
> Source: spec.md (updated 2026-12-06T19:52:40Z)
> Updated: 2026-12-06T20:13:30Z

42 issues in 8 epics, derived from spec.md. EPIC-01 is the vertical slice: an installed Feynman that turns a typed query at depth 2 or 3 into a generated lesson with graded multiple-choice activities, saved across restarts. Quality checks (keyboard, accessibility, the teaching-quality eval) follow immediately so prompt work is measurable early; the remaining epics add activity types, every depth, media, long-term learning, labs and AI-graded writing. Epics after EPIC-01 that do not depend on each other (EPIC-02, -03, -04, -07) can be built in parallel. Nothing was deferred.

## Epics

1. **EPIC-01 — Ask-and-learn vertical slice** (8 issues; depends on: —) — vertical slice
2. **EPIC-02 — Keyboard, accessibility and teaching-quality checks** (3 issues; depends on: EPIC-01)
3. **EPIC-03 — Core practice activities** (6 issues; depends on: EPIC-01)
4. **EPIC-04 — Courses at every depth and the library** (6 issues; depends on: EPIC-01)
5. **EPIC-05 — Rich media and narration** (5 issues; depends on: EPIC-01, EPIC-04)
6. **EPIC-06 — Assessments, spaced review and progress** (4 issues; depends on: EPIC-01, EPIC-03, EPIC-04)
7. **EPIC-07 — Hands-on labs** (6 issues; depends on: EPIC-01)
8. **EPIC-08 — AI-graded writing and projects** (4 issues; depends on: EPIC-01, EPIC-03, EPIC-04)

## Issues

### EPIC-01 — Ask-and-learn vertical slice

- START HERE -> ISSUE-001 — Scaffold the Tauri 2 app with the make check gate — M — depends on: —
- ISSUE-002 — Create the SQLite store with migrations and typed repository commands — M — depends on: ISSUE-001
- ISSUE-003 — Build the activity plugin framework and ActivityCard shell — L — depends on: ISSUE-001
- ISSUE-004 — Add the multiple-choice activity plugin — S — depends on: ISSUE-003
- ISSUE-005 — Implement the streaming Claude client with keyring-stored key — M — depends on: ISSUE-001
- ISSUE-006 — Generate depth-2 and depth-3 lessons with validation and one repair pass — L — depends on: ISSUE-005, ISSUE-002, ISSUE-003, ISSUE-004
- ISSUE-007 — Package Feynman as a .deb with a version-bump script — S — depends on: ISSUE-001
- ISSUE-008 — Build the Home screen and lesson reader with saved attempts — M — depends on: ISSUE-002, ISSUE-004, ISSUE-006

### EPIC-02 — Keyboard, accessibility and teaching-quality checks

- ISSUE-009 — Add the global shortcut table and help overlay — M — depends on: ISSUE-008
- ISSUE-010 — Create the teaching-quality eval script — M — depends on: ISSUE-006
- ISSUE-011 — Apply theme tokens, dark mode and the accessibility floor — M — depends on: ISSUE-003, ISSUE-008

### EPIC-03 — Core practice activities

- ISSUE-012 — Add the short-answer activity plugin — S — depends on: ISSUE-003
- ISSUE-013 — Add the flashcards activity plugin — S — depends on: ISSUE-003
- ISSUE-014 — Add the fill-in-the-blank activity plugin — S — depends on: ISSUE-003
- ISSUE-015 — Add the ordering activity plugin — S — depends on: ISSUE-003
- ISSUE-016 — Add the categorize activity plugin — S — depends on: ISSUE-003
- ISSUE-017 — Add the matching activity plugin — M — depends on: ISSUE-003

### EPIC-04 — Courses at every depth and the library

- ISSUE-018 — Plan depth-4 and depth-5 courses and generate lessons just in time — L — depends on: ISSUE-006, ISSUE-008
- ISSUE-019 — Add the Library screen — S — depends on: ISSUE-002, ISSUE-008
- ISSUE-020 — Show the course outline with live generation status — M — depends on: ISSUE-018
- ISSUE-021 — Stream depth-1 quick answers with Go deeper — M — depends on: ISSUE-006, ISSUE-008
- ISSUE-022 — Meter API cost and confirm expensive generations — M — depends on: ISSUE-005, ISSUE-002, ISSUE-008
- ISSUE-023 — Complete the Settings screen — M — depends on: ISSUE-005

### EPIC-05 — Rich media and narration

- ISSUE-024 — Resolve lesson images from Wikimedia Commons and Openverse — L — depends on: ISSUE-005, ISSUE-002, ISSUE-006, ISSUE-008
- ISSUE-025 — Render Mermaid diagrams and KaTeX maths — S — depends on: ISSUE-008
- ISSUE-026 — Fall back to generated images for illustrative requests — M — depends on: ISSUE-024, ISSUE-023
- ISSUE-027 — Embed relevant YouTube videos — M — depends on: ISSUE-024, ISSUE-023
- ISSUE-028 — Generate offline narration with Piper — L — depends on: ISSUE-002, ISSUE-006, ISSUE-008

### EPIC-06 — Assessments, spaced review and progress

- ISSUE-029 — Score assessments and track objective mastery — M — depends on: ISSUE-004, ISSUE-008
- ISSUE-030 — Schedule spaced review with FSRS and build the Review screen — L — depends on: ISSUE-013, ISSUE-002, ISSUE-008
- ISSUE-031 — Suggest remedial lessons for weak objectives — M — depends on: ISSUE-029, ISSUE-018
- ISSUE-032 — Show progress statistics — M — depends on: ISSUE-029, ISSUE-030, ISSUE-022

### EPIC-07 — Hands-on labs

- ISSUE-033 — Build the sandboxed lab host and message protocol — L — depends on: ISSUE-001, ISSUE-003
- ISSUE-034 — Add the SQL lab runtime with sql.js — S — depends on: ISSUE-033
- ISSUE-035 — Add the JavaScript and TypeScript lab runtime — M — depends on: ISSUE-033
- ISSUE-036 — Add the Python lab runtime with Pyodide — M — depends on: ISSUE-033
- ISSUE-037 — Add the code-lab activity plugin with pre-save validation — L — depends on: ISSUE-035, ISSUE-036, ISSUE-034, ISSUE-006
- ISSUE-038 — Add the simulation-lab runtime and activity plugin — L — depends on: ISSUE-033, ISSUE-006

### EPIC-08 — AI-graded writing and projects

- ISSUE-039 — Add AI grading with learner override and short-answer equivalence — M — depends on: ISSUE-005, ISSUE-003, ISSUE-012
- ISSUE-040 — Add the free-response activity plugin — M — depends on: ISSUE-039
- ISSUE-041 — Add the teach-back activity plugin — M — depends on: ISSUE-039
- ISSUE-042 — Add the capstone project activity — M — depends on: ISSUE-039, ISSUE-018

## Notes

- No issue cycles or epic cycles were found; no fixes were needed.
- Spec open questions: the only item ("everything in v1" is ambitious) is resolved in spec.md by DEC-39; this order implements it — the usable slice is EPIC-01, and the cut-order items (project ISSUE-042, simulation lab ISSUE-038, image generation ISSUE-026) sit at the end of their epics.
- Deliberately unplanned spec sections: `Scope & Budget » v1 feature list, budgets and cut order` (budget and cut-order guidance; realised by this build order, no artifact of its own); `Scope & Budget » Deferred activity types` (deferred past v1 by DEC-40).
- Framing sections excluded from coverage: `Premise` (both H3s; its eval is built by ISSUE-010) and `Target User` (both H3s).
- Unattached risks: none — every row in spec.md's Risks table is referenced from the Implementation Notes of the issue it touches (schema size: ISSUE-003/ISSUE-006; raw HTTP drift: ISSUE-005; simulation quality: ISSUE-038; WebKitGTK/Pyodide: ISSUE-036; image relevance and licences: ISSUE-024; YouTube quota: ISSUE-027; spend: ISSUE-022; schedule: this file's ordering).
- After every user-visible issue: bump the version with `scripts/bump-version.sh`, run `make deb`, and report the .deb path and version (DEC-25).
