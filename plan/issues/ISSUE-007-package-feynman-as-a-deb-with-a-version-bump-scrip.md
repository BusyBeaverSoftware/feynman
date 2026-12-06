---
id: ISSUE-007
title: Package Feynman as a .deb with a version-bump script
epic: EPIC-01
depends_on: [ISSUE-001]
estimate: S
labels: [ask-and-learn-slice, setup, release]
spec_ordinal: 23
status: todo
github: "#7"
---

## Context

The learner uses the installed app, and every user-visible change ends with a new .deb, so packaging must exist from the first slice.

## Scope

**In:**
- `make deb` wrapping `npm run tauri build -- --bundles deb`
- `scripts/bump-version.sh <major|minor|patch>` editing package.json and tauri.conf.json and committing
- Desktop entry and `/usr/bin/feynman` launcher

**Out:**
- Bundling Pyodide and Piper (their issues add them)

## Acceptance Criteria

- [ ] `make deb` prints the path `src-tauri/target/release/bundle/deb/feynman_<version>_amd64.deb` and the file exists
- [ ] `sudo apt install ./feynman_<version>_amd64.deb` installs `/usr/bin/feynman` and a Feynman entry in the desktop menu that launches the app
- [ ] `scripts/bump-version.sh patch` changes the version in both files identically and creates one commit
- [ ] The installed app uses the `com.feynman.app` app-data directory

## Implementation Notes

DEC-05, DEC-25.

## Spec Reference

- Tooling » Release and packaging
- Product Type » Deliverable and invocation
