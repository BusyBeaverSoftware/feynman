# Feynman — Idea

> Status: confirmed
> Stage: idea-interview
> Game mode: off
> Updated: 2026-12-06T14:04:36Z

## Premise

Feynman is a personal AI teacher that turns anything you want to learn into material pitched at the depth you choose, from a quick direct answer to a thorough course. The learner types a query and picks one of five depth levels; the AI decides which media, how much structure and which assessments to produce.

The one thing that must be good is the teaching itself: explanations and structure that fit the chosen depth and make the topic click. That was chosen over assessment rigour, rich multimedia and raw speed — those matter, but they serve the teaching rather than replace it.

**Confidence:** settled

## Target User

One person: the developer, as a self-directed adult learner studying many unrelated topics on their own Linux machine. Chosen over family, public or customer audiences, so there are no profiles, no content-safety tiers for children and no multi-tenant cost control.

**Confidence:** settled

## Product Type

A GUI desktop application, classified with the web-app question pack (GUI surface, local data store) over service/API or library framings. A personal tool, not a shipped product.

**Confidence:** settled

## Platform & Stack

- Desktop app only, Linux only in v1, shipped as a .deb; Windows, macOS, mobile and browser are out.
- Tauri with a TypeScript/React front end and a Rust backend, over Electron (heavier), PySide6 (rich interactive activities too costly in Qt) and Flutter (weak desktop ecosystem, no Dart Anthropic SDK).
- AI provider: Anthropic Claude via its API, over OpenAI, local models or a multi-provider adapter.
- Connectivity: generate online, study offline. Generation and web media need the network; finished courses (text, images, audio) are stored locally and fully usable offline. Embedded web videos still need a connection.
- Account model: none — single local user, local trust.
- Data store: local SQLite for courses, attempts and scores, with media files on disk beside it, over JSON-per-course folders or an embedded document store.
- Hosting: nothing hosted; everything runs on the user's machine except calls to the Claude API and web media sources.
- Labs run in in-app runtimes — Python via Pyodide, JavaScript/TypeScript, SQL via sql.js, and simulations as sandboxed JS/canvas — over local Docker (needs a daemon), a remote sandbox service (per-run cost, code leaves the machine) or native processes (AI-generated code unsandboxed).
- Media sourcing is mixed: diagrams generated as code (Mermaid/SVG), real photos and videos found by web search, AI-generated images only as a fallback.
- Text-to-speech uses a local neural TTS engine (Piper) at course-generation time, storing audio with the course, because it is free, works offline and keeps cost inside the monthly budget (user-approved); a cloud voice can be added later.
- Web media comes from Wikimedia Commons/Openverse for images and the YouTube Data API for videos (free tiers), and fallback images from a paid image-generation API used sparingly, because Claude generates no images.
- Existing code: none (greenfield; the directory held only pitch.md).

**Confidence:** settled

## Tooling

Vitest for the TypeScript side and `cargo test` for Rust, with thorough unit coverage on grading and schema validation (the parts that can silently be wrong) and smoke tests elsewhere; Prettier + ESLint and rustfmt + clippy; no CI service in v1 (solo project), with a local `make check`. Distribution is a locally built .deb, and the app is run in development with `npm run tauri dev`.

**Confidence:** settled

## Style & Feel

- Accessibility floor for v1: full keyboard operation and a contrast- and colourblind-safe palette. Screen-reader labelling and text scaling are deferred. Every drag-based activity (matching, ordering) therefore needs a keyboard equivalent from day one.
- A guided, minimal interface — a single query box and depth slider on launch, then a focused reading/activity view — with dark mode in v1 and no internationalisation, though UI strings stay extractable.

**Confidence:** settled

## Scope & Budget

- The five depth levels are: 1 Quick direct answer (a few sentences, no assessment); 2 Explainer (one focused page with an example or diagram and 2–3 self-check questions); 3 Lesson (one structured lesson with media, worked examples and a short quiz); 4 Mini-course (3–6 linked lessons with mixed activities, flashcards, a final quiz and possibly one lab); 5 Thorough course (modules of lessons, labs, projects, spaced review and a final assessment). Names chosen over "Overview / Deep dive / Workshop" and "Primer / Tutorial / Short course".
- v1 is everything: the depth scale, all media (text, narration, diagrams, images, embedded videos), every activity type including code labs and simulations, a saved course library, spaced-repetition review, adaptive re-planning from the learner's scores, and progress statistics. Thinner cuts (text core; text + media without labs; media + labs) were rejected.
- The spec must design typed contracts for every assessment/activity type — multiple choice, free response, flashcards, matching, ordering, fill-in-the-blank, hands-on labs (code sandboxes, simulations) and others worth having — each with its AI-generated content schema, learner response, grading/scoring and UI component contract, under a shared base interface so new types can be plugged in later.
- Time budget: a few months.
- Money budget: $20–100 a month on paid APIs, which implies a top model for course planning, cheaper models for bulk content, and a visible cost meter.
- Team: solo.
- Non-goals (from pitch.md): not a chatbot; not an LMS or classroom tool; not a social platform; not a pre-authored content library.

**Confidence:** settled

## Open Questions

- [ ] Scope & Budget: "everything in v1" in a few months is ambitious; outline-drill and epics-and-issues should order work so a usable slice (query → depth → lesson with activities) lands first.
