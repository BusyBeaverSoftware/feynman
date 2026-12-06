---
id: ISSUE-001
title: Scaffold the Tauri 2 app with the make check gate
epic: EPIC-01
depends_on: []
estimate: M
labels: [ask-and-learn-slice, setup]
spec_ordinal: 12
status: todo
github: "#1"
---

## Context

Every later issue needs a running Tauri 2 + React + Rust app with the repository layout the spec fixes, and a single gate that keeps it clean.

## Scope

**In:**
- Tauri 2 project with React 18 + TypeScript + Vite front end and Rust backend in the spec's layout
- Makefile with `check` target; Prettier, ESLint (typescript-eslint strict, jsx-a11y), rustfmt, clippy configs
- `scripts/pre-commit` running format, lint and typecheck
- Dev app identifier `com.feynman.app.dev`
- Initial git repository

**Out:**
- Any screen beyond an empty shell
- Packaging (separate issue)

## Acceptance Criteria

- [ ] `npm install && npm run tauri dev` opens a window titled Feynman at 1280×800 with a minimum size of 960×640
- [ ] `make check` runs prettier --check, eslint, tsc --noEmit, cargo fmt --check, cargo clippy -D warnings, npm test and cargo test, and exits 0 on the fresh scaffold
- [ ] Introducing a lint error makes `make check` exit non-zero
- [ ] The dev build stores data under the `com.feynman.app.dev` app-data directory, not `com.feynman.app`
- [ ] Installing `scripts/pre-commit` as a git hook blocks a commit containing an unformatted file

## Implementation Notes

DEC-07, DEC-23. Directory names: `src/screens/`, `src/activities/`, `src/lesson/`, `src/depth/`, `src/ipc/`, `src-tauri/src/{ai,gen,db,media}/`.

## Spec Reference

- Platform & Stack » Process architecture and repository layout
- Tooling » Local development commands
- Tooling » Lint, format and typecheck gate
- Product Type » Deliverable and invocation
