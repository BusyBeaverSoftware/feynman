---
id: ISSUE-034
title: Add the SQL lab runtime with sql.js
epic: EPIC-07
depends_on: [ISSUE-033]
estimate: S
labels: [hands-on-labs, feature, labs]
spec_ordinal: 17
status: todo
github: "#34"
---

## Context

SQL labs run against an in-memory database seeded per lab.

## Scope

**In:**
- sql.js bundled offline
- `sqlSetup` applied before each run
- Result sets printed as text tables to stdout

**Out:**
- Persisting lab databases

## Acceptance Criteria

- [ ] A lab with `sqlSetup` creating a table runs a SELECT and prints its rows
- [ ] Each run starts from a freshly seeded database
- [ ] A SQL error is reported on stderr with its message

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Platform & Stack » Lab runtimes and sandboxing
