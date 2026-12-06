---
id: ISSUE-038
title: Add the simulation-lab runtime and activity plugin
epic: EPIC-07
depends_on: [ISSUE-033, ISSUE-006]
estimate: L
labels: [hands-on-labs, feature, activities, labs]
spec_ordinal: 40
status: todo
github: "#38"
---

## Context

Simulations let the learner explore dynamic systems with sliders and complete checked tasks.

## Scope

**In:**
- Simulation runtime in the sandbox: init/step/draw at 30 ticks/s on a 640×400 canvas
- `src/activities/simulation_lab/` schema, validate (300 headless ticks), grade, View with sliders, Play/Pause (P), Reset (R), live task list
- Observation prompt graded via AI when present (uses EPIC-08 command when available; self-grade before)

**Out:**
- A library of prebuilt simulations

## Acceptance Criteria

- [ ] `validate` rejects a module that throws, returns a non-object state, or has a check that throws within 300 ticks
- [ ] Moving a slider with arrow keys changes the parameter by `step`, PageUp/PageDown by 10 steps
- [ ] A task's check becoming true at any tick ticks it off live and counts its weight
- [ ] With an observation prompt, task weights are scaled by 0.8 and the observation contributes 0.2
- [ ] Lab code cannot reach the network (reuses the sandbox tests)

## Implementation Notes

DEC-34. Cut order: second to go.

## Spec Reference

- Scope & Budget » Activity: simulation lab
- Platform & Stack » Lab runtimes and sandboxing
