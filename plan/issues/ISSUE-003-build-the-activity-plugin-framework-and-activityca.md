---
id: ISSUE-003
title: Build the activity plugin framework and ActivityCard shell
epic: EPIC-01
depends_on: [ISSUE-001]
estimate: L
labels: [ask-and-learn-slice, feature, activities]
spec_ordinal: 29
status: done
github: "#3"
---

## Context

Every assessment type plugs into one typed contract; this issue creates that contract, the shell that renders everything common, and the schema generator that turns Zod into the JSON Schemas sent to Claude.

## Scope

**In:**
- `src/activities/core/types.ts` with every interface in the spec
- `registry.ts`, `scoring.ts` (hint penalty, outcomeFor, lcsRatio), `ActivityCard.tsx`, `UnknownActivity.tsx`
- `scripts/gen-schemas.ts` + `npm run gen:schemas`, `scripts/schema-allowlist.ts`
- `contract.test.ts` and `schemas.test.ts`
- Vitest coverage threshold of 100% branches on `src/activities/**/grade.ts`

**Out:**
- Any concrete activity type
- AI grading command (EPIC-08)

## Acceptance Criteria

- [ ] `ActivityCard` renders prompt, hint button, confidence picker, Check (Ctrl+Enter), outcome badge with icon and word, feedback, explanation and Try again for a fixture plugin
- [ ] `applyHintPenalty(1, 2)` returns 0.7 and `applyHintPenalty(1, 5)` returns 0.5, covered by unit tests
- [ ] `lcsRatio` returns 0.9 for a ten-item order with one item misplaced
- [ ] `contract.test.ts` iterates the registry and fails when a plugin's fixture does not parse or its JSON Schema uses a keyword outside the allow-list
- [ ] `schemas.test.ts` fails when a checked-in `schemas/*.json` differs from a fresh `npm run gen:schemas`
- [ ] An activity whose `type` is not registered renders its prompt and explanation via `UnknownActivity` and records no attempt

## Implementation Notes

DEC-29. Risk: structured outputs may reject a large union schema — keep the allow-list strict from day one.

## Spec Reference

- Scope & Budget » Activity framework: shared base contract
- Tooling » Test strategy
