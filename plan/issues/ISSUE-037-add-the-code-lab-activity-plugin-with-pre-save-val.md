---
id: ISSUE-037
title: Add the code-lab activity plugin with pre-save validation
epic: EPIC-07
depends_on: [ISSUE-035, ISSUE-036, ISSUE-034, ISSUE-006]
estimate: L
labels: [hands-on-labs, feature, activities, labs]
spec_ordinal: 39
status: done
github: "#37"
---

## Context

Code labs are graded by hidden tests and are saved only when their own reference solution passes.

## Scope

**In:**
- `src/activities/code_lab/` schema, validate, grade, View (CodeMirror 6 editor, tabs, Run, output pane, Reset file)
- Headless pre-save check: reference passes all tests, starter fails at least one
- Optional grader feedback that never changes the score
- Enable code_lab in depth 3–5 for programming topics

**Out:**
- Languages beyond the four runtimes

## Acceptance Criteria

- [ ] A lab whose reference solution fails a test is sent through repair once and dropped if it still fails
- [ ] rawScore is the sum of weights of passing tests; hidden tests show only name and pass/fail
- [ ] Ctrl+' runs the entry file and shows stdout/stderr
- [ ] Escape leaves the editor so Tab moves focus out
- [ ] The reference solution is shown only after a fully passing attempt or three failed attempts
- [ ] Grading works with the network disconnected

## Implementation Notes

DEC-33.

## Spec Reference

- Scope & Budget » Activity: code lab
