---
id: ISSUE-022
title: Meter API cost and confirm expensive generations
epic: EPIC-04
depends_on: [ISSUE-005, ISSUE-002, ISSUE-008]
estimate: M
labels: [courses-every-depth, feature, cost]
spec_ordinal: 18
status: todo
github: "#22"
---

## Context

The learner budgets $20–100 a month and chose an estimate-and-confirm guard above $1.

## Scope

**In:**
- `cost.rs` writing a `cost_events` row per response
- `ai/pricing.rs` price table
- `estimate(depth, models)`
- Confirm dialog on Home above `cost.confirmAboveUsd`
- Month-to-date spend on Home and Settings and the warning banner

**Out:**
- Media provider costs beyond Claude (added by the media issues)

## Acceptance Criteria

- [ ] Every Claude response produces one `cost_events` row whose `usd` matches the price table for its token counts, covered by Rust tests
- [ ] Starting a depth-5 generation shows the estimate and does nothing until confirmed
- [ ] A depth-2 generation estimated under $1 starts without a dialog
- [ ] Month-to-date spend above `cost.monthlyWarnUsd` shows a banner on Home but does not block Learn

## Implementation Notes

DEC-11.

## Spec Reference

- Platform & Stack » Secrets, settings and cost metering
- Platform & Stack » Generation pipeline
