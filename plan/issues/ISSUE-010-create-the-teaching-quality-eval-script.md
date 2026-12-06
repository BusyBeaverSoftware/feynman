---
id: ISSUE-010
title: Create the teaching-quality eval script
epic: EPIC-02
depends_on: [ISSUE-006]
estimate: M
labels: [quality-floor, test, generation]
spec_ordinal: 21
status: todo
github: "#10"
---

## Context

Teaching quality is the thing that must be good; prompt changes need a repeatable measurement.

## Scope

**In:**
- `eval/queries.json` with 10 queries (two each: science concept, programming skill, historical topic, maths procedure, practical skill)
- `scripts/eval.ts` + `npm run eval` generating each at depth 3 with the live API
- A local rating page writing ratings to `eval/runs/<timestamp>/ratings.json`

**Out:**
- Automated LLM-judge scoring (rejected in DEC-02)
- Running in `make check`

## Acceptance Criteria

- [ ] `npm run eval` writes 10 lesson JSON files to `eval/runs/<timestamp>/`
- [ ] The rating page accepts a 1–5 rating per lesson and writes `ratings.json`
- [ ] The script prints the pass verdict: pass when at least 8 of 10 ratings are 4 or 5
- [ ] The script prints the total API cost of the run from the usage it received

## Implementation Notes

DEC-02. Never run automatically; costs about $3.

## Spec Reference

- Tooling » Test strategy
