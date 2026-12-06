---
id: ISSUE-025
title: Render Mermaid diagrams and KaTeX maths
epic: EPIC-05
depends_on: [ISSUE-008]
estimate: S
labels: [rich-media, feature, ui]
spec_ordinal: 16
status: todo
github: "#25"
---

## Context

Diagrams are generated as code and maths appears in many topics.

## Scope

**In:**
- `DiagramBlock.tsx` with Mermaid `securityLevel: 'strict'`
- KaTeX in the Markdown renderer
- Diagram blocks in Quick answers

**Out:**
- Editing diagrams

## Acceptance Criteria

- [ ] A valid Mermaid flowchart renders as SVG with its caption
- [ ] A Mermaid parse error shows the caption and the source in a collapsed details element without failing the lesson
- [ ] `$E=mc^2$` and `$$...$$` render as KaTeX in text blocks

## Implementation Notes

No decision rows beyond the spec section referenced.

## Spec Reference

- Platform & Stack » Media pipeline
