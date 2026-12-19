# Feynman — Spec

> Status: complete
> Stage: outline-drill
> Game mode: off
> Source: idea.md (updated 2026-12-06T14:04:36Z)
> Updated: 2026-12-06T19:52:40Z

## Premise

### The promise and the teaching-quality bar

Feynman is a personal AI teacher that turns anything the learner wants to learn into material pitched at the depth they choose, from a quick direct answer to a thorough course. The learner types a query, picks one of five depth levels (Scope & Budget » Depth levels), and the AI decides which media, how much structure and which activities to produce within that level's bounds.

The single thing that must be good is the teaching: explanations and structure that fit the chosen depth and make the topic click (DEC-01). Rich media, assessment rigour and speed all serve that goal and are cut first when they compete with it (see the cut order in Scope & Budget » v1 feature list, budgets and cut order).

The bar is measured, not felt: a fixed evaluation set of 10 queries (`eval/queries.json`, spanning a science concept, a programming skill, a historical topic, a maths procedure and a practical skill, two each) is generated at depth 3 (Lesson) and judged by the learner on a 1–5 "did it click" scale. v1 passes when at least 8 of 10 lessons score 4 or 5. The run costs about $3 in API spend and is repeated whenever a generation prompt changes (DEC-02).

### Non-goals

- Not a chatbot: output is structured learning material saved as courses, never an open-ended chat thread. There is no free-form "ask the AI anything about this lesson" box in v1.
- Not an LMS or classroom tool: no teachers, rosters, enrolment, grading exports or course marketplace.
- Not a social platform: no sharing, feeds, leaderboards, comments, badges or group study.
- Not a pre-authored content library: nothing ships in the app except the five-depth UI and the activity plugins; every course is generated for its query.
- Not multi-language: English only in v1; UI strings are extractable but untranslated (Style & Feel » Feel and comparables).

## Target User

### The single learner

Exactly one person: the developer, a self-directed adult learner who studies many unrelated topics on one Linux desktop. Today they learn by alternating between Claude or ChatGPT chats, YouTube videos and the occasional Coursera course; Feynman replaces the stitching-together of those, not any one of them. Chosen over family, public or customer audiences (DEC-03), so there are no profiles, no age-appropriate content filtering, no accounts and no multi-tenant cost control. The learner supplies their own Anthropic, YouTube Data API and image-generation API keys.

### Acceptance signal

The learner is the only judge. v1 is accepted when, over four consecutive weeks of real use, the learner (a) has completed at least three courses at depth 4 or 5 on three different topics, (b) has opened the spaced-review screen on at least 15 of the 28 days, and (c) the teaching-quality eval in Premise » The promise and the teaching-quality bar passes. Missing (a) or (b) is a product failure to investigate, not a reason to add features.

## Product Type

### Deliverable and invocation

A single Tauri 2 desktop application named `feynman`, built only for Linux x86-64 and installed from a locally built `.deb` (`feynman_<version>_amd64.deb`). It installs a `/usr/bin/feynman` launcher and a `feynman.desktop` entry; launching it opens one main window (default 1280×800, minimum 960×640). There is no CLI mode, no background daemon and no auto-update: a new version is installed by building and installing a new `.deb` (Tooling » Release and packaging). Chosen over a browser app or a web-wrapped multi-target build (DEC-04, DEC-05).

All persistent state lives under the Tauri app-data directory, `~/.local/share/com.feynman.app/`: the SQLite database `feynman.sqlite3`, a `media/` tree and a `runtimes/` cache (Platform & Stack » Local data store). Secrets live in the OS keyring, never in that directory (Platform & Stack » Secrets, settings and cost metering).

### Screens and navigation

Seven screens, each a React route in `src/screens/`, all reachable from a left rail (icons plus labels) and by keyboard shortcut (Product Type » Keyboard and command surface):

| Route | Screen file | Purpose |
|---|---|---|
| `/` | `Home.tsx` | Query box (single line, 500-character limit), the five-step depth selector with each level's name, one-line description and cost estimate, a **Learn** button, "Due for review (N)" card, and the eight most recent courses. |
| `/answer/:courseId` | `QuickAnswer.tsx` | Depth-1 result: the streamed answer, an optional diagram, and four "Go deeper" buttons that re-run the same query at depths 2–5. |
| `/course/:courseId/:lessonId?` | `Course.tsx` | Left: outline of modules and lessons with status icons (pending, generating, ready, failed, completed). Main: the lesson reader rendering blocks in order, with activities inline as `ActivityCard`s and a narration bar pinned to the bottom. Depth 2 and 3 courses have one lesson and hide the outline. |
| `/review` | `Review.tsx` | Spaced-review session over due review cards (Scope & Budget » Spaced review). |
| `/library` | `Library.tsx` | All courses, filterable by text and depth, sortable by last opened; archive and delete actions. |
| `/progress` | `Progress.tsx` | Statistics (Scope & Budget » Progress statistics). |
| `/settings` | `Settings.tsx` | API keys, model choices, spend cap and confirmation threshold, narration voice, theme. |

A generation in progress never blocks navigation: generation runs in the Rust backend and reports progress through Tauri events (`gen://progress`, Platform & Stack » Generation pipeline), and every screen that shows a course subscribes to them.

### Keyboard and command surface

Every action has a keyboard path (DEC-06, accessibility floor in Style & Feel » Interaction principles and accessibility floor). Global shortcuts are registered in `src/keyboard/shortcuts.ts` as a single table so they can be listed in a help overlay (`?`):

| Keys | Action |
|---|---|
| `Ctrl+K` | Focus the Home query box from any screen |
| `Alt+1` … `Alt+5` | Select depth level 1–5 on Home |
| `Ctrl+Enter` | Learn (Home) / submit the focused activity |
| `J` / `K` | Next / previous block in the lesson reader |
| `Ctrl+]` / `Ctrl+[` | Next / previous lesson |
| `H` | Reveal next hint on the focused activity |
| `Space` | Play / pause narration (when focus is not in a text input) |
| `Ctrl+R` | Open Review |
| `?` | Shortcut help overlay |

Activity-internal keys (for example `1`–`9` to pick options) are defined per activity in its UI contract (Scope & Budget » Activity framework: shared base contract).

## Platform & Stack

### Process architecture and repository layout

Tauri 2 with a React 18 + TypeScript 5 front end built by Vite, and a Rust (stable, edition 2021) backend (DEC-07). The front end owns rendering, the activity plugins and deterministic grading; the backend owns every network call, the database, files, secrets and long-running generation. The webview never holds an API key and never calls a third-party API directly, because the same webview renders AI-generated content and runs AI-generated lab code (DEC-08).

```
feynman/
  package.json, vite.config.ts, tsconfig.json, Makefile
  src/                         # React front end
    screens/                   # route components (Product Type » Screens and navigation)
    activities/core/           # base contract, ActivityCard, registry, scoring helpers
    activities/<type>/         # one folder per activity plugin: schema.ts, grade.ts, View.tsx, guide.md, *.test.ts
    lesson/                    # block renderers (text, diagram, chart, illustration, animation, image, video, callout, worked example)
    depth/levels.ts            # DEPTH_LEVELS table (Scope & Budget » Depth levels)
    review/                    # FSRS scheduling via ts-fsrs
    labs/                      # lab runtime host + sandbox iframe documents
    ipc/                       # typed wrappers over Tauri commands and events
  schemas/                     # generated JSON Schemas (checked in)
  scripts/gen-schemas.ts       # Zod -> JSON Schema generator
  eval/queries.json            # teaching-quality eval set
  src-tauri/
    src/main.rs, lib.rs
    src/ai/                    # client.rs (HTTP), pricing.rs, prompts/, stream.rs
    src/gen/                   # orchestrator.rs, plan.rs, lesson.rs, quick.rs, repair.rs, remediate.rs
    src/db/                    # mod.rs, repo_*.rs
    src/media/                 # wikimedia.rs, openverse.rs, youtube.rs, imagegen.rs, tts.rs, piper.rs, voice.rs, opus.rs, verify.rs
    src/secrets.rs, src/settings.rs, src/cost.rs
    migrations/                # NNN_description.sql
    binaries/                  # piper/, fetched by scripts/fetch-piper.sh (not in git)
```

Front-end dependencies: `react`, `react-router`, `zod`, `zod-to-json-schema`, `ts-fsrs`, `@codemirror/*` (code editor), `mermaid` (diagrams), `katex` (maths), `markdown-it` (CommonMark + GFM tables, HTML disabled), `pyodide` (bundled, not CDN), `sql.js`, `sucrase` (TypeScript-to-JS for labs), `@tauri-apps/api`. Backend crates: `tauri` 2, `reqwest` (rustls), `tokio`, `serde`/`serde_json`, `rusqlite` (bundled SQLite) with `rusqlite_migration`, `jsonschema`, `keyring`, `ulid`, `sha2`, `tauri-plugin-dialog` (project file deliverables), `audiopus` + `ogg` (narration encoding), `thiserror`, `tracing`. Any other dependency needs a Decisions Log row.

### Claude API integration

All Claude calls go through `src-tauri/src/ai/client.rs`, which speaks raw HTTPS to `POST https://api.anthropic.com/v1/messages` with `reqwest` (DEC-09): Anthropic has no official Rust SDK, and the TypeScript SDK would put the key into the webview (DEC-08) or require bundling a Node sidecar. The client sets `x-api-key` from the keyring, an `anthropic-version` header from the constant `ANTHROPIC_VERSION` in `client.rs` (set to the current version from the API docs when the issue is built), and always streams (`"stream": true`, SSE parsed in `ai/stream.rs`) with `max_tokens: 64000`.

Three model roles, each a settings value (DEC-10):

| Role | Default model | Effort | Used for |
|---|---|---|---|
| `planner` | `claude-opus-5-5` | `high` | Course plans (depth 4–5), depth-2/3 lessons, remediation proposals |
| `writer` | `claude-sonnet-5-5` | `medium` | Depth-4/5 lessons generated just in time; depth-1 answers at `low` |
| `grader` | `claude-haiku-5-5` | `low` | Free-response, teach-back and project grading; short-answer equivalence; image/video relevance checks |

Request rules, enforced in `client.rs`:

- Thinking is left adaptive by omitting `thinking`; depth is controlled only by `output_config.effort`, set explicitly per role because the Opus 5.5 default is `medium`.
- Structured output uses `output_config.format` with a JSON Schema from `schemas/` (Platform & Stack » Generation pipeline). A lesson request is sent with `schemas/lesson.request.json`, the same at every depth, in which each activity is a string holding the activity's JSON: the union of activity types compiles to a grammar the API rejects ("The compiled grammar is too large", even at depth 2, 2026-12-10). The lesson prompts state each allowed type's fields as JSON Schema (`contentSchema` in the generation manifest); `gen/lesson.rs` decodes the strings, then checks the answer against the depth's full `lesson.d<N>.json` and Zod, and the repair path handles an activity that is not valid JSON. The grammar takes properties in the order sent, so `serde_json` keeps key order (`preserve_order`): with sorted keys a block that opened with `kind` could never become an activity, diagram or worked example. Forced `tool_choice` is never used (it returns 400 on these models). Depth-1 answers are plain streamed Markdown, no schema.
- Planner and writer requests send the beta header `server-side-fallback-2026-07-01` and `fallbacks: "default"`, so a safety refusal is retried on a fallback model server-side. Every response checks `stop_reason` first: `refusal` surfaces "Feynman couldn't generate this" with `stop_details.category`; `max_tokens` triggers the repair path.
- The system prompt and schema are byte-stable per role and depth and carry `cache_control: {type: "ephemeral"}`, so repeated lesson generations within a course read the cached prefix. Volatile content (query, plan, prior-lesson summaries) goes in the user message after the breakpoint.
- The SDK-equivalent retry policy is implemented once: up to 2 retries with exponential backoff (1 s, 4 s) on 429, 500, 529 and connection errors; honour `retry-after`.

Every response's `usage` is passed to `cost.rs` (Platform & Stack » Secrets, settings and cost metering).

### Generation pipeline

`gen/orchestrator.rs` exposes three Tauri commands — `start_generation(query, depth) -> courseId`, `generate_lesson(lessonId)`, `cancel_generation(courseId)` — and emits `gen://progress` events `{courseId, lessonId?, phase, pct, message}` where `phase ∈ estimating | planning | writing | validating | media | narration | done | failed`.

1. **Estimate.** `cost.rs::estimate(depth, models)` returns a USD estimate from a per-depth token table in `ai/pricing.rs` (Scope & Budget » Depth levels lists the figures). If the estimate exceeds the confirmation threshold (default $1.00, settings key `cost.confirmAboveUsd`), the front end shows a confirm dialog before calling `start_generation` (DEC-11).
2. **Depth 1.** `gen/quick.rs` streams a Markdown answer from the `writer` role at effort `low`; a fenced ```` ```mermaid ```` block, if present, becomes a diagram. Saved as a course with one lesson whose blocks are `text` and optional `diagram`.
3. **Depth 2–3.** `gen/lesson.rs` makes one `planner` call with schema `schemas/lesson.d2.json` or `lesson.d3.json`, producing a `Lesson` (shape below) directly.
4. **Depth 4–5.** `gen/plan.rs` makes one `planner` call with `schemas/course-plan.d4.json` or `.d5.json`, producing a `CoursePlan`; lessons are created as `pending` rows. Lessons are then generated **just in time** (DEC-12): opening a lesson generates it if pending, and when a lesson becomes `ready` the orchestrator immediately generates the next one in order, so exactly one lesson is pre-fetched ahead. Each lesson call uses the `writer` role, `lesson.d4.json`/`lesson.d5.json`, and sends the plan plus a 100-word summary of each earlier lesson (stored on the lesson row as `summary`).
5. **Validate.** Every JSON result is validated against its JSON Schema in Rust (`jsonschema`), then the front end runs each activity plugin's `validate()` and the depth rules in `src/depth/levels.ts` via the `validate_lesson` round trip. On failure `gen/repair.rs` makes one repair call that sends the errors and the invalid JSON back to the same role; if that also fails, invalid activities are dropped, a lesson with no remaining text blocks is marked `failed` with a **Retry** button, and the event is logged to `generation_log` (DEC-13).
6. **Media and narration.** After the lesson is saved as `ready` (text renders immediately), `media/` resolves image and video requests and `tts.rs` produces narration in the background; blocks show placeholders until their media row is `ready` (Platform & Stack » Media pipeline).

Shapes the model generates (Zod in `src/lesson/schema.ts`, the source of truth for `schemas/`):

```ts
type ObjectiveKey = string;                       // [a-z0-9-]{1,40}, unique within the course
interface Objective { key: ObjectiveKey; text: string }   // "Explain why …" — one measurable verb

interface CoursePlan {
  title: string; summary: string;                 // summary ≤ 80 words
  depth: 4 | 5;
  objectives: Objective[];                        // course-level, 4..30
  modules: {
    title: string;
    lessons: { title: string; objectiveKeys: ObjectiveKey[]; plannedActivityTypes: ActivityType[]; estimatedMinutes: number }[];
  }[];                                            // depth 4: exactly 1 module; depth 5: 3..6 modules
  finalAssessment: { objectiveKeys: ObjectiveKey[]; itemCount: number };
  project?: { brief: string };                    // depth 5 only (Scope & Budget » Activity: project)
}

interface Lesson {
  title: string; summary: string;                 // summary ≤ 100 words, reused by later lesson calls
  objectives: Objective[];
  blocks: Block[];
}

type Block =
  | { kind: 'text'; markdown: string; narrate: boolean }
  | { kind: 'diagram'; mermaid: string; caption: string }
  | { kind: 'image'; request: ImageRequest }
  | { kind: 'video'; request: VideoRequest }
  | { kind: 'chart'; chart: Chart; caption: string } // Chart in src/lesson/chart.ts; a JSON string in the request
  | { kind: 'illustration'; svg: string; alt: string; caption: string } // checked by src/lesson/svg.ts
  | { kind: 'animation'; steps: { svg: string; narration: string }[]; alt: string; caption: string } // src/lesson/animation.ts
  | { kind: 'callout'; tone: 'key-idea' | 'warning' | 'analogy' | 'misconception'; markdown: string }
  | { kind: 'worked-example'; problem: string; steps: { markdown: string }[]; answer: string }
  | { kind: 'activity'; activity: ActivityContent }      // discriminated union over registered types
  | { kind: 'assessment'; title: string; activities: ActivityContent[]; passThreshold: number }; // 0.5..0.9

interface ImageRequest { query: string; alt: string; purpose: 'illustrative' | 'factual'; allowGenerated: boolean }
interface VideoRequest { query: string; maxMinutes: number; why: string }
```

`content_json` keeps every `ImageRequest`/`VideoRequest` as generated. When the orchestrator saves a lesson it creates a `media` row for the block, linked by `(lesson_id, block_index)`; the front end renders the row of that block (DEC-42).

### Local data store

SQLite at `~/.local/share/com.feynman.app/feynman.sqlite3`, opened by `db/mod.rs` with WAL mode and foreign keys on, migrated at startup by `rusqlite_migration` from `src-tauri/migrations/` (DEC-14). Ids are ULIDs (text). Timestamps are ISO-8601 UTC text. JSON columns hold the Zod-validated shapes above.

```sql
-- 001_init.sql
CREATE TABLE courses (id TEXT PRIMARY KEY, query TEXT NOT NULL, depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 5),
  title TEXT, status TEXT NOT NULL CHECK (status IN ('planning','ready','failed','archived')),
  plan_json TEXT, review_enabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_opened_at TEXT);
CREATE TABLE lessons (id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  module_index INTEGER NOT NULL, lesson_index INTEGER NOT NULL, title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','generating','ready','failed','completed')),
  kind TEXT NOT NULL DEFAULT 'planned' CHECK (kind IN ('planned','remedial')),
  content_json TEXT, summary TEXT, generated_at TEXT, UNIQUE (course_id, module_index, lesson_index));
CREATE TABLE activities (id TEXT PRIMARY KEY, lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  key TEXT NOT NULL, type TEXT NOT NULL, schema_version INTEGER NOT NULL, content_json TEXT NOT NULL,
  assessment_key TEXT, position INTEGER NOT NULL, UNIQUE (lesson_id, key));
CREATE TABLE attempts (id TEXT PRIMARY KEY, activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL, response_json TEXT NOT NULL, hints_used INTEGER NOT NULL, confidence INTEGER,
  started_at TEXT NOT NULL, submitted_at TEXT NOT NULL, result_json TEXT NOT NULL, score REAL, outcome TEXT NOT NULL);
CREATE TABLE objective_mastery (course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE, objective_key TEXT NOT NULL,
  mastery REAL NOT NULL, evidence_count INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (course_id, objective_key));
CREATE TABLE review_cards (id TEXT PRIMARY KEY, activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, fsrs_json TEXT NOT NULL, due_at TEXT NOT NULL,
  suspended INTEGER NOT NULL DEFAULT 0, UNIQUE (activity_id, item_key));
CREATE TABLE review_logs (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES review_cards(id) ON DELETE CASCADE,
  rating TEXT NOT NULL, reviewed_at TEXT NOT NULL, elapsed_ms INTEGER NOT NULL);
CREATE TABLE media (id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','narration')), status TEXT NOT NULL CHECK (status IN ('pending','ready','failed')),
  request_json TEXT NOT NULL, local_path TEXT, remote_url TEXT, source TEXT, license TEXT, attribution TEXT, sha256 TEXT);
CREATE TABLE cost_events (id TEXT PRIMARY KEY, course_id TEXT REFERENCES courses(id) ON DELETE SET NULL, at TEXT NOT NULL,
  provider TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL, input_tokens INTEGER, output_tokens INTEGER,
  cache_read_tokens INTEGER, cache_write_tokens INTEGER, units INTEGER, usd REAL NOT NULL);
CREATE TABLE generation_log (id TEXT PRIMARY KEY, course_id TEXT, lesson_id TEXT, at TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL, detail_json TEXT);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);

-- 002_media_link.sql
ALTER TABLE media ADD COLUMN lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE;
ALTER TABLE media ADD COLUMN block_index INTEGER;
ALTER TABLE media ADD COLUMN failure TEXT CHECK (failure IN ('network','no_match'));
ALTER TABLE media ADD COLUMN mime TEXT;
CREATE UNIQUE INDEX media_block ON media(lesson_id, block_index, kind);

-- 003_progress_views.sql defines the Progress screen's views (see Progress below).

-- 004_activity_drafts.sql
CREATE TABLE activity_drafts (activity_id TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
  response_json TEXT NOT NULL, saved_at TEXT NOT NULL);

-- 005_media_file_kind.sql rebuilds `media` (SQLite cannot alter a CHECK) so that `kind` also allows 'file':
-- a project's file deliverable, with lesson_id NULL and request_json {"name": <file name>}.
-- kind TEXT NOT NULL CHECK (kind IN ('image','video','narration','file')), every other column unchanged;
-- media_block is created again.

-- 006_reading_time.sql
ALTER TABLE lessons ADD COLUMN reading_ms INTEGER NOT NULL DEFAULT 0;
-- and recreates the view `progress_study_ms` so that study time also sums `lessons.reading_ms`.

-- 008_remedial.sql
CREATE TABLE suggestion_dismissals (course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  objective_key TEXT NOT NULL, mastery REAL NOT NULL, PRIMARY KEY (course_id, objective_key));
CREATE TABLE remedial_requests (lesson_id TEXT PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE,
  objective_keys_json TEXT NOT NULL, misconceptions_json TEXT NOT NULL);
```

`suggestion_dismissals.mastery` is the objective's mastery when the learner pressed **Not now**: the suggestion returns once the objective's mastery differs. `remedial_requests` holds what a `remedial` lesson was asked to repair, so that it can be written again after a failure or a cancel. A `remedial` lesson sits in its module's `lesson_index` order like any other, so `lesson_index` is not an address into `plan_json`: `repo_lessons::plan_position` gives a planned lesson's module and its rank among the module's `planned` rows, and generation reads the plan with that.

Media files live at `media/<courseId>/<sha256>.<ext>` beside the database; deleting a course deletes its rows by cascade and its media directory in the same `delete_course` command. Chosen over JSON-per-course folders and an embedded document store (DEC-15). The front end never opens the database; it calls typed commands in `src/ipc/` that map one-to-one to `db/repo_*.rs` functions.

### Media pipeline

Mixed sourcing (DEC-16): diagrams are generated as Mermaid code inside the lesson JSON and rendered client-side; photos and videos are found on the web; AI-generated images are a fallback only.

- **Diagrams and maths.** `src/lesson/DiagramBlock.tsx` renders Mermaid with `securityLevel: 'strict'`; a Mermaid parse error shows the caption and the source in a collapsed `<details>` instead of failing the lesson. Maths is KaTeX inside Markdown.
- **Drawn illustrations.** An `illustration` block is SVG the model writes, for what a learner should see and Mermaid cannot draw (a cross-section, an apparatus, forces on a body). `src/lesson/svg.ts` checks it: at most 20,000 characters, one `<svg>` with the SVG namespace and a viewBox, only shape, text, grouping and paint-server elements, no `on…` attributes, and `href`/`url()` only to an `#id` inside it; a failure is a validation error at the block's `svg`, so the repair call redraws it. `IllustrationBlock.tsx` shows it only through an `<img>` data URL, where scripts never run and nothing outside loads, on a light `--color-paper` card in both themes because the prompt fixes the drawing's colours for white. The prompt gives the colours, the label style and an exact arrow marker (without one the model drew arrowheads that scaled with the stroke and pointed the wrong way).
- **Animations.** An `animation` block is 2 to 8 SVG steps, each a stage of a process with a one-sentence `narration`, in one viewBox, at most 60,000 characters together. Each step follows the illustration rules and may move with SMIL (`animate`, `animateTransform`, `animateMotion`, `set`): the prompt asks it to animate what changes from the previous stage, 1 to 2.5 seconds, `fill="freeze"`, never repeating. `AnimationBlock.tsx` shows one step at a time through an `<img>` (remounted on each change, so its motion restarts) with Play/Pause/Replay, Previous, Next and "Step N of M"; Play shows each step for 4 seconds and stops at the last. It never starts by itself, and for `prefers-reduced-motion` the SMIL is removed so each step is a still.
- **Charts.** A `chart` block holds a bar, line or scatter chart (`src/lesson/chart.ts`: title, axis labels, 1–4 series of 2–40 points, scatter 1–3, and a `source`, "Illustrative values" when the numbers only show a shape). In the lesson request the chart is a JSON string, like an activity, and the prompts state its fields from `visualSchemas.chart` in the generation manifest. `src/lesson/ChartBlock.tsx` draws it as SVG with no chart library: one y axis, bars from zero with rounded data ends, a line over numbers (years) spaced by value, the `--color-series-1..4` tokens in fixed order (validated with the dataviz palette check in both themes), a legend for 2 or more series and end labels on multi-series lines, a hover tooltip (a crosshair on lines), and the numbers in a collapsed table, which also covers the light-theme series colours below 3:1 on the surface.
- **Images.** `media/wikimedia.rs` queries the Wikimedia Commons API (`action=query&generator=search&gsrnamespace=6&prop=imageinfo&iiprop=url|extmetadata`), then `media/openverse.rs` queries `https://api.openverse.org/v1/images/?q=…&license_type=commercial,modification` if Commons yields fewer than 3 candidates. Up to 4 candidate thumbnails go to `media/verify.rs`, one `grader` call with the images and the request's `alt` that returns `{bestIndex: number | null}`. The chosen file is downloaded, hashed, stored, and its licence and attribution are shown under the image. If no candidate passes and `allowGenerated` is true **and** `purpose` is `illustrative`, `media/imagegen.rs` generates one image through the configured image API (default adapter: OpenAI Images API; model name is the settings key `media.imageModel`) at 1024×1024 and labels it "AI-generated illustration" (DEC-17). `factual` images are never generated; they fail to a text placeholder.
- **Videos.** `media/youtube.rs` calls YouTube Data API v3 `search.list` (`type=video`, `videoEmbeddable=true`, `safeSearch=strict`, 5 results) then `videos.list` for durations, discards results longer than `maxMinutes`, and asks the `grader` to pick the best by title and description or none. Videos are embedded with `https://www.youtube-nocookie.com/embed/<id>` and are never downloaded (YouTube's terms forbid it); offline, the block shows the title, thumbnail (stored) and "available when online" (DEC-18). Embedding requires adding `https://www.youtube-nocookie.com/embed/` to the navigation allowlist (DEC-41); that lets lab code leak about 11 characters once by navigating to an embed URL, a known bounded leak the video issue accepts on purpose.
- **Narration.** `media/tts.rs` runs Piper, which ships as a resource directory installed under `/usr/lib/feynman/piper/` and is run with `tokio::process` (`media/piper.rs`; debug builds fall back to `src-tauri/binaries/piper/`) (DEC-43), with the voice `en_US-lessac-medium` (downloaded on first use into `runtimes/piper/`, about 63 MB). Every `text` block with `narrate: true` is converted after the lesson is saved: Markdown is stripped to speakable text (`media/speakable.rs` drops code blocks and reads KaTeX as its source), Piper writes PCM (22.05 kHz for the default voice), and the backend resamples it to 24 kHz (16 kHz voices stay at 16 kHz) and encodes it to Ogg Opus at 32 kbit/s (about 0.25 MB per minute) with a statically linked libopus (DEC-44). The narration bar plays blocks in order and highlights the block being read. Chosen over cloud TTS (cost, offline) (DEC-19).

All media network calls go through one `reqwest` client with a 20-second timeout; a failed media item is marked `failed` with a per-block **Retry** button and never fails the lesson.

### Lab runtimes and sandboxing

Labs run entirely in the app, offline, with no Docker and no native process execution (DEC-20). Each lab runs inside an `<iframe sandbox="allow-scripts">` loaded via `srcdoc` from `src/labs/sandbox/*.html`; the sandbox has an opaque origin, so it cannot reach Tauri IPC, storage or the parent DOM. Its CSP is `default-src 'none'; script-src 'sha256-<boot>' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'`, so lab code has no network. `<boot>` is the hash of the frame's inline boot script, `src/labs/sandbox/boot.js`, computed at build time: `'self'` matches nothing in an opaque origin, so with it the boot script never runs (spike finding 1 on #65). `'unsafe-eval'` stays because Pyodide needs it. Lab code runs only in a fresh blob Worker per run. The srcdoc frame also inherits any app CSP (`app.security.csp` in `tauri.conf.json`, currently null), so a future app CSP must allow `blob:` workers. Tauri's capability file `src-tauri/capabilities/main.json` grants IPC only to the `main` window (DEC-21). A navigation guard (`src-tauri/src/nav_guard.rs`) denies every navigation in the main webview, in any frame, whose URL is not the app origin, `about:srcdoc` or `about:blank` (the dev server's origin too in debug builds), because CSP does not cover a frame navigating itself (DEC-41). The parent talks to the sandbox only through `postMessage` with the typed protocol in `src/labs/protocol.ts`:

```ts
type HostToSandbox =
  | { t: 'runtime'; runtime: LabRuntime; source?: string; assets?: Record<string, ArrayBuffer> }
  | { t: 'load'; runtime: 'python' | 'javascript' | 'typescript' | 'sql' | 'simulation'; files: Record<string, string>; setup?: string }
  | { t: 'run'; runId: string; entry: string; stdin?: string; timeoutMs: number }
  | { t: 'test'; runId: string; tests: LabTest[]; timeoutMs: number; entry?: string }
  | { t: 'sim-set'; params: Record<string, number> } | { t: 'sim-step'; ticks: number } | { t: 'sim-check'; checks: SimCheck[] };
type SandboxToHost =
  | { t: 'ready' } | { t: 'stdout' | 'stderr'; runId: string; chunk: string }
  | { t: 'run-done'; runId: string; exitOk: boolean; durationMs: number; error?: string }
  | { t: 'test-done'; runId: string; results: { testId: string; passed: boolean; message?: string }[] }
  | { t: 'sim-frame'; state: unknown } | { t: 'sim-check-done'; results: { checkId: string; passed: boolean }[] };
```

Runtimes: Python 3 via Pyodide (bundled into `runtimes/pyodide/`, about 13.5 MB, loaded on first Python lab), JavaScript in a Worker inside the sandbox, TypeScript transpiled with `sucrase` then run as JavaScript, SQL via `sql.js`. The host fetches a runtime's files from `runtimes/<dir>/` (`pyodide` for Python) when the first lab of that runtime opens, caches them for the session, and posts them once per sandbox frame. Each run executes in a fresh Worker; the host kills the Worker on `timeoutMs` (default 5000 ms per run, 10000 ms per test batch) and reports a timeout. `timeoutMs` counts only the lab's code: Python's start-up in its fresh Worker is limited separately to 15 s, and a Python Worker that does not start in that time is reported as `the Python runtime did not start`, not as a timeout (DEC-51). So that the next run starts at once, the sandbox keeps one spare Python Worker that has booted but never run code; a run takes it, and another boots when the run ends. Nothing is installed at run time: Python has its standard library only.

SQL labs run on sql.js, whose script and wasm the host fetches from `runtimes/sql/` as it does Pyodide's files. Each run, and each test, gets a new in-memory database with the lab's `sqlSetup` applied; `stdin` is ignored. A run executes the other files in path order, then the entry; a test executes all files in path order. A statement that returns columns prints a header of column names and one line per row, both joined by `|`, with an empty line between result sets; other statements print nothing. `NULL` prints as `NULL`, a blob as `X'00FF'`, an integer-valued number without a decimal point and any other number to 15 significant digits. Execution stops at the first failing statement, keeping the earlier output, and reports `Error: <message>` (`Error in sqlSetup: <message>` for the setup). A `stdout` test compares the output, ignoring trailing whitespace. An `assert` test runs its SQL after the lab's files on the same database, and passes when the first column of the first row of its last result set is not `NULL`, `0` or `''`.

Python labs behave as follows:

- The lab's files are in `/home/pyodide/lab/`, the working directory and first on `sys.path`.
- `stdin` is the text given with the run or test, so `input()` raises `EOFError` when it runs out.
- A run executes the entry file as `__main__`. `sys.exit()` with no code or 0 is success. An uncaught exception prints a traceback of the lab's own frames to stderr, and `error` is `<ExceptionType>: <message>`.
- A `stdout` test runs the entry as `__main__` and compares the output, ignoring trailing whitespace.
- An `assert` test runs the entry under its module name (`main` for `main.py`), so an `if __name__ == "__main__":` block does not run, then runs the test's code in that namespace. A failure is reported as `<ExceptionType>: <message>`, or the type alone when there is no message; calling `sys.exit()` fails it.
- Each test starts from freshly written files, fresh globals and no previously imported lab modules.
- `entry` names the file under test; without it, the lab must have exactly one `.py` file.

Rejected: local Docker (needs a daemon), a remote sandbox service (cost, code leaves the machine), native processes (unsandboxed AI-generated code).

### Secrets, settings and cost metering

- **Secrets.** `src-tauri/src/secrets.rs` stores the Anthropic key, YouTube Data API key and image API key in the Linux Secret Service via the `keyring` crate (service `feynman`, accounts `anthropic`, `youtube`, `imagegen`). The Settings screen writes them through `set_secret(name, value)` and only ever reads back `has_secret(name) -> bool` (DEC-22). A missing Anthropic key disables **Learn** with a link to Settings; a missing YouTube or image key silently disables that media source.
- **Settings.** Non-secret settings are rows in `settings`, read and written as typed values by `settings.rs`. Keys and defaults: `models.planner` = `claude-opus-5-5`, `models.writer` = `claude-sonnet-5-5`, `models.grader` = `claude-haiku-5-5`, `cost.confirmAboveUsd` = 1.0, `cost.monthlyWarnUsd` = 100, `media.imageModel` (adapter-specific), `media.videoEnabled` = true, `tts.voice` = `en_US-lessac-medium`, `tts.autoNarrate` = true, `ui.theme` = `system`. The three model roles and `media.imageModel` are pickers filled live by `list_models(provider)` (`src-tauri/src/models.rs`): Anthropic's `GET /v1/models` (every page, shown by display name) for the roles, and OpenAI's `GET /v1/models` filtered to `gpt-image*` and `dall-e*` for the image model, with **Off** (empty) first. A stored model the key no longer lists stays a choice, marked "not offered for your key". Without the key, or when listing fails, the field is a text box with the reason beside it; saving or removing a key lists again.
- **Cost metering.** `cost.rs` turns every API response into a `cost_events` row using the per-model prices in `ai/pricing.rs` (input, output, cache-read and cache-write per million tokens; image price per image). Home and Settings show month-to-date spend; when month-to-date spend passes `cost.monthlyWarnUsd` a banner warns on Home but nothing is blocked — the per-generation confirmation is the only gate (DEC-11). Prices are constants updated by hand when they change.

## Tooling

### Local development commands

Prerequisites on the dev machine: Node 22 LTS with npm, Rust stable via rustup, and the Tauri 2 Linux prerequisites (`libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `build-essential`), plus `autoconf`, `automake` and `libtool` to build the bundled libopus. Commands, all from the repository root:

| Command | Does |
|---|---|
| `npm install` | Install front-end dependencies |
| `npm run tauri dev` | Run the app with Vite hot reload and a debug Rust build |
| `npm run gen:schemas` | Regenerate `schemas/*.json` from the Zod schemas |
| `npm test` | Vitest, front end |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Rust tests |
| `make check` | The full gate (Tooling » Lint, format and typecheck gate) |
| `make deb` | Release `.deb` build (Tooling » Release and packaging) |

The repository is a git repository with `main` as the default branch; repo hosting is not required for v1 (DEC-23). Dev builds use a separate app identifier, `com.feynman.app.dev`, so development never touches the real library.

### Test strategy

Thorough unit coverage where errors are silent, smoke tests elsewhere (DEC-24):

- **Grading (thorough).** Every activity plugin has `src/activities/<type>/grade.test.ts`, table-driven, covering full credit, zero, every partial-credit path, hint penalty, and malformed-but-schema-valid responses. Target: 100% branch coverage of `grade.ts` files, enforced by Vitest's coverage threshold for `src/activities/**/grade.ts`.
- **Schemas (thorough).** `src/activities/core/contract.test.ts` iterates the registry and asserts, for each plugin: a fixture in `fixtures/activities/<type>.json` parses with `contentSchema`; `validate()` reports the documented semantic errors on `fixtures/activities/<type>.invalid.json`; the generated JSON Schema uses only keywords the structured-outputs feature accepts (the allow-list lives in `scripts/schema-allowlist.ts`). `schemas.test.ts` fails if `schemas/*.json` differs from a fresh `gen:schemas` run.
- **Rust (thorough for parsing and money).** SSE parsing in `ai/stream.rs` against recorded streams in `src-tauri/tests/fixtures/sse/`; cost arithmetic in `cost.rs`; migration up-run on an empty database.
- **Smoke.** One Playwright-free smoke test per screen with React Testing Library rendering from fixtures. No live API calls in any automated test; the AI client is behind the `AiClient` trait with a `RecordedClient` for tests.
- **Teaching-quality eval (manual).** `npm run eval` (script `scripts/eval.ts`) generates the 10 eval queries at depth 3 against the live API, writes `eval/runs/<timestamp>/` and opens a rating page; never run automatically.

### Lint, format and typecheck gate

`make check` runs, and must pass before every commit: `prettier --check .`, `eslint .` (with `@typescript-eslint` strict and `jsx-a11y` recommended rules, since keyboard operability is a v1 requirement), `tsc --noEmit`, `cargo fmt --check`, `cargo clippy -- -D warnings`, `npm test`, and `cargo test`. No CI service in v1 (solo project, DEC-23); `make check` is the gate and a `pre-commit` git hook (`scripts/pre-commit`) runs its fast half (format, lint, typecheck).

### Release and packaging

`make deb` fetches the pinned Piper release (`make piper`), runs `npm run tauri build -- --bundles deb` and prints the artifact path, `src-tauri/target/release/bundle/deb/feynman_<version>_amd64.deb`. The version lives in `package.json` and `src-tauri/tauri.conf.json` and is changed only by `scripts/bump-version.sh <major|minor|patch>`, which edits both and commits. Every user-visible change ends with a version bump, a `make deb`, and the artifact path and version reported (DEC-25). The `.deb` depends on `libwebkit2gtk-4.1-0` and `gstreamer1.0-plugins-base` (to play narration) and bundles Pyodide, `sql.js` and the Piper resource directory; Piper's voice model is downloaded on first narration rather than bundled, to keep the package under 80 MB.

## Style & Feel

### Feel and comparables

Guided and minimal (DEC-26): one query box and the depth selector on launch, then a focused reader. Named comparables and what is taken from each: **Brilliant** — short explanation followed immediately by an interactive check, not a wall of text then a quiz; **Anki** — the review screen's one-card-at-a-time rhythm and four rating buttons; **Stripe's documentation** — reading typography with a narrow measure (max 72 characters per line) and generous spacing. Rejected anti-patterns: chat bubbles or a message stream (non-goal), gamification (streak flames, badges, XP), modal pop-ups during reading, and auto-playing video. Dark and light themes ship in v1, following the system setting by default; strings live in `src/strings/en.ts` so they can be extracted later, but there is no i18n framework.

### Interaction principles and accessibility floor

Accessibility floor for v1 (DEC-27): full keyboard operation and a contrast- and colour-blind-safe palette; screen-reader labelling and text scaling are deferred. Concretely:

- Every interactive element is reachable with Tab in visual order and shows a 2 px focus ring with at least 3:1 contrast against its background in both themes.
- Text meets WCAG AA contrast (4.5:1 body, 3:1 large text) in both themes; the theme tokens in `src/theme/tokens.css` are checked by `src/theme/contrast.test.ts`.
- Correct, partial and incorrect are never shown by colour alone: each also has an icon (check, half-circle, cross) and a word.
- Every drag interaction (matching, ordering, categorize) has a keyboard equivalent defined in its UI contract, and drag is optional, never required.
- No timers on any activity or assessment; nothing auto-advances.
- Generation never steals focus: progress appears in a status line, and a newly ready lesson does not move the reader.

## Scope & Budget

### Depth levels

Five levels, defined as data in `src/depth/levels.ts` (`DEPTH_LEVELS`) and enforced on every generated result by the validation step (Platform & Stack » Generation pipeline). The names of levels 2–4 were chosen by the user over "Overview / Deep dive / Workshop" and "Primer / Tutorial / Short course" (DEC-28). **Show more than tell** (user, 2026-12-10: "too much reading and not enough diagrams"): the word ranges were roughly halved and each depth sets a minimum of visuals, the diagram, illustration, animation, chart, image and video blocks (`visuals` in `DEPTH_LEVELS`; the remedial lesson 350–700 words and 2–4 visuals). Too few visuals is a validation error, so the repair call adds them; the prompts ask for short text blocks with a visual between them.

| # | Name | Structure | Media | Activities and assessment | Generation | Est. cost | First content |
|---|---|---|---|---|---|---|---|
| 1 | Quick direct answer | 50–250 words, no headings beyond one | Optional 1 Mermaid diagram | None | 1 `writer` call, effort `low`, plain Markdown stream | ≈ $0.01 | streams in < 3 s |
| 2 | Explainer | One page, 250–500 words, one worked example | 2–4 visuals (diagram, image or video blocks); narration | 2–3 inline checks from `mcq`, `short_answer`, `fill_blank`, `flashcards` | 1 `planner` call, `lesson.d2` | ≈ $0.06 | ≈ 20 s |
| 3 | Lesson | One lesson, 3–6 sections, 700–1,400 words, 1–3 worked examples | 4–8 visuals; up to 1 video; narration | 3–6 inline activities of any non-project type, plus an end-of-lesson assessment of 5–8 items, pass threshold 0.7; a `code_lab` only when the topic is programming | 1 `planner` call, `lesson.d3` | ≈ $0.20 | ≈ 45 s |
| 4 | Mini-course | 1 module of 3–6 lessons, each 450–1,000 words | 3–6 visuals per lesson; up to 1 video; narration | Per lesson: 2–5 inline activities and a 3–5 item check; one flashcard deck for the course; at most 1 lab; a final assessment of 10–15 items; review enabled by default; adaptive suggestions on | 1 `planner` plan call, then 1 `writer` call per lesson, just in time | ≈ $0.60 | plan ≈ 30 s, then ≈ 40 s per lesson |
| 5 | Thorough course | 3–6 modules of 3–5 lessons (9–30 lessons) | As depth 4 per lesson | As depth 4 per lesson, plus at least 1 lab per module where the topic allows, a module assessment of 6–10 items per module, a final assessment of 15–25 items, and a capstone `project`; review enabled by default; adaptive suggestions on | 1 `planner` plan call, then 1 `writer` call per lesson, just in time | ≈ $2–6 (always confirms) | plan ≈ 40 s, then ≈ 40 s per lesson |

`DEPTH_LEVELS[d]` holds, per level: `allowedActivityTypes`, `inlineActivities: [min, max]`, `assessmentItems: [min, max]`, `wordRange`, `maxVideos`, `labs: [min, max]`, `reviewDefault`, `adaptive`. The plan and lesson prompts state these bounds in words, the per-depth JSON Schemas enforce `minItems`/`maxItems` and the allowed activity union, and `levels.ts::checkLesson()` enforces the rest (word counts are checked with ±15% tolerance; a lesson outside it is kept and logged, not repaired). The AI chooses media and activity mix inside these bounds based on the topic: for example, a programming query at depth 3 gets a `code_lab`, a history query does not.

### Activity framework: shared base contract

Every assessment or activity is an **activity plugin**: a folder `src/activities/<type>/` exporting one `ActivityPlugin` object, registered in `src/activities/registry.ts`. The shared types live in `src/activities/core/types.ts` (DEC-29):

```ts
import type { z } from 'zod';
import type { ComponentType } from 'react';

export type RichText = string;       // CommonMark + GFM tables + KaTeX ($…$, $$…$$); raw HTML is stripped by the renderer
export type DepthLevel = 1 | 2 | 3 | 4 | 5;
export type Bloom = 'remember' | 'understand' | 'apply' | 'analyze' | 'evaluate' | 'create';

/** Fields every AI-generated activity carries. */
export interface ActivityContentBase<TType extends string> {
  type: TType;
  key: string;                 // [a-z0-9-]{1,40}, unique within the lesson; the app assigns activities.id (ULID)
  prompt: RichText;
  objectiveKeys: string[];     // ≥ 1; each must be an objective of the lesson
  difficulty: 1 | 2 | 3 | 4 | 5;
  bloom: Bloom;
  points: number;              // integer, 1..20 (labs and projects 5..50)
  hints: RichText[];           // 0..3, revealed in order
  explanation: RichText;       // shown after grading whatever the outcome
  estimatedSeconds: number;    // 10..3600 (labs and projects up to 14400)
}

/** What the app stores around every learner response. */
export interface AttemptEnvelope<R> {
  activityId: string;
  attemptNumber: number;       // 1-based; unlimited retries
  response: R;
  hintsUsed: number;
  confidence?: 1 | 2 | 3 | 4 | 5;   // optional "how sure are you?" asked before submit when the setting is on
  startedAt: string;           // ISO-8601
  submittedAt: string;
}

export type Outcome = 'correct' | 'partial' | 'incorrect' | 'ungraded' | 'pending';
export interface ItemResult { itemKey: string; score: number; correct: boolean; feedback?: RichText }
export interface ReviewSeed { itemKey: string; front: RichText; back: RichText }

export interface GradeResult {
  rawScore: number;            // 0..1 before hint penalty
  score: number;               // 0..1 after hint penalty: rawScore × max(0.5, 1 − 0.15 × hintsUsed)
  outcome: Outcome;            // correct if score ≥ 0.999; incorrect if rawScore = 0; partial otherwise;
                               // ungraded for self-paced items; pending while an AI grade is in flight
  items?: ItemResult[];        // per-blank / per-pair / per-test detail
  feedback: RichText;
  grader: 'deterministic' | 'ai' | 'runtime' | 'self';
  graderModel?: string;        // set when grader = 'ai'
  overriddenByLearner?: boolean;
  reviewSeeds: ReviewSeed[];   // cards to add to spaced review (empty for non-reviewable types)
}

export interface ValidationIssue { path: string; message: string }

export interface GradeContext {
  aiGrade(req: AiGradeRequest): Promise<AiGradeResponse>;   // Tauri command grade_with_ai, grader role
  labs: LabRuntimeHost;                                     // runtime graders only
  online: boolean;
}

export interface AiGradeRequest {
  activityType: string;
  prompt: RichText;
  rubric: { key: string; criterion: string; points: number }[];
  referenceAnswer?: RichText;
  learnerAnswer: string;
}
export interface AiGradeResponse {
  criteria: { key: string; level: 'met' | 'partial' | 'not-met'; comment: string }[];
  overallFeedback: RichText;
  misconceptions: string[];     // ≤ 3, fed into adaptive suggestions
}

/** The UI contract every activity view implements. */
export interface ActivityViewProps<C, R> {
  content: C;
  response: R;
  mode: 'answering' | 'graded' | 'review' | 'readonly';
  result?: GradeResult;
  busy: boolean;               // grading in flight: inputs disabled
  onChange(next: R): void;     // must only be called with a response that passes responseSchema
}

/** The plugin contract. */
export interface ActivityPlugin<C extends ActivityContentBase<string>, R> {
  type: C['type'];
  schemaVersion: number;       // bump on any breaking change to C or R; provide migrate()
  displayName: string;
  contentSchema: z.ZodType<C>; // what the AI generates
  responseSchema: z.ZodType<R>;// what the learner produces
  grading: 'deterministic' | 'ai' | 'runtime' | 'self';
  gradesOffline: boolean;      // false when grading needs the network (AI graders)
  minDepth: DepthLevel;
  reviewable: boolean;         // produces reviewSeeds
  generationGuide: string;     // ≤ 1,200 chars: when to use this type and how to write it well; injected into prompts
  validate(content: C): ValidationIssue[];       // semantic checks the schema cannot express
  initialResponse(content: C): R;
  canSubmit(content: C, response: R): boolean;
  grade(content: C, response: R, hintsUsed: number, ctx: GradeContext): Promise<GradeResult>;
  View: ComponentType<ActivityViewProps<C, R>>;
  migrate?(stored: unknown, fromVersion: number): C;
}
```

The **shell** `src/activities/core/ActivityCard.tsx` renders everything common — prompt, hint button and revealed hints, confidence picker, **Check** button (`Ctrl+Enter`), outcome badge, feedback, explanation, **Try again**, and for AI-graded types a **Disagree** button that lets the learner re-grade themselves against the rubric (stored with `overriddenByLearner: true`, grader `self`). A plugin's `View` renders only the answer area and, in `graded` mode, per-item marks. View rules, checked in code review and by `jsx-a11y`: fully keyboard operable with the keys listed in its section; no raw HTML; no timers; never grades or calls the network itself; renders identically when `mode` is `readonly` but with inputs disabled.

`grade()` is pure except through `ctx`; deterministic graders must not touch `ctx`. Scoring rules shared by all types live in `src/activities/core/scoring.ts`: `applyHintPenalty`, `outcomeFor(rawScore, score)`, and `lcsRatio` (used by ordering).

**Adding a new type** takes five steps and no change outside its folder except one registry line: create `src/activities/<type>/` with `schema.ts` (content and response Zod schemas), `grade.ts`, `View.tsx`, `guide.md` (the generation guide) and fixtures; export the plugin; add it to `ACTIVITY_PLUGINS` in `registry.ts`; run `npm run gen:schemas`; add its type to the `allowedActivityTypes` of the depth levels that may use it. An activity whose `type` is not registered (for example, from a newer version) renders through `UnknownActivity.tsx`, which shows the prompt and explanation and records no attempt.

Rejected for the framework: a Rust-side registry with TypeScript types generated from it (no runtime validation in the UI, and views live in React anyway); one generic "question" schema with optional fields per kind (the AI fills irrelevant fields and validation becomes conditional soup); free-form AI-generated HTML widgets per activity (unsafe and ungradable).

### Activity: multiple choice

Type `mcq`, deterministic, gradable offline, `minDepth` 2, reviewable.

```ts
interface McqContent extends ActivityContentBase<'mcq'> {
  options: { key: string; text: RichText; correct: boolean; rationale: RichText }[];   // 2..6
  multipleCorrect: boolean;    // false: exactly one correct; true: 1..(n−1) correct, learner told "select all that apply"
  shuffle: boolean;            // default true; false when options have a natural order ("All of the above" is forbidden)
}
interface McqResponse { selected: string[] }
```

`validate`: option keys unique; correct-count matches `multipleCorrect`; no option text equal to another; no option reading "all of the above" or "none of the above". **Grading**: single-answer — 1 if the one selected key is correct, else 0. Multiple-answer — `max(0, (correctSelected − wrongSelected) / totalCorrect)`. Feedback lists each selected option's `rationale`. Review seed: front = prompt, back = the correct option text(s). **View**: radio group or checkbox list; `1`–`6` toggle the option with that number, arrow keys move, options are shuffled once per attempt with a seed stored in the attempt so the order is stable on revisit. True/false questions are `mcq` with two options; there is no separate type (DEC-30).

### Activity: short answer

Type `short_answer`, deterministic with an AI fallback, `minDepth` 2, reviewable.

```ts
interface ShortAnswerContent extends ActivityContentBase<'short_answer'> {
  answerKind: 'text' | 'number';
  accepted: string[];          // text: 1..10 accepted answers; number: exactly 1 canonical value as a string
  match: { caseSensitive: boolean; ignorePunctuation: boolean } | { tolerance: number; relative: boolean; unit?: string };
  maxLength: number;           // 1..200 characters
  allowAiEquivalence: boolean; // text only: ask the grader model when no accepted answer matches
}
interface ShortAnswerResponse { text: string }
```

**Grading**: text — normalise (trim, collapse whitespace, optional case-fold, optional punctuation strip) and compare to each accepted answer; a match scores 1. On no match, if `allowAiEquivalence` and online, one `grader` call decides `equivalent: boolean` against the accepted answers (grader `ai`); offline, it scores 0 with "couldn't check alternative phrasings offline — Disagree to self-grade". Number — parse the response (accepting a trailing unit equal to `unit`), score 1 if within `tolerance` (absolute, or relative fraction when `relative`), else 0. **View**: a single-line input with the unit shown as a suffix; `Ctrl+Enter` submits.

### Activity: fill in the blank

Type `fill_blank`, deterministic, `minDepth` 2, reviewable.

```ts
interface FillBlankContent extends ActivityContentBase<'fill_blank'> {
  template: RichText;          // contains 1..8 tokens of the form {{key}}
  blanks: { key: string; accepted: string[]; caseSensitive: boolean; choices?: string[] }[];   // choices → dropdown
}
interface FillBlankResponse { values: Record<string, string> }
```

`validate`: every `{{key}}` in the template has exactly one blank and vice versa; `choices`, when present, include every accepted answer. **Grading**: per blank, 1 if the normalised value equals any accepted answer; `rawScore` = mean over blanks; `items` reports each blank. Review seeds: one per blank, front = the sentence containing the blank with the blank shown as "____", back = the first accepted answer. **View**: the template rendered inline with text inputs (or `<select>` when `choices` exist) sized to the longest accepted answer; Tab moves between blanks.

### Activity: free response

Type `free_response`, AI-graded with self-grade fallback, `minDepth` 3, not reviewable.

```ts
interface FreeResponseContent extends ActivityContentBase<'free_response'> {
  modelAnswer: RichText;
  rubric: { key: string; criterion: string; points: number; required: boolean }[];   // 2..6 criteria
  wordRange: [number, number];  // e.g. [40, 250]
  grading: 'ai' | 'self';       // 'self' for personal or opinion questions with no single right answer
}
interface FreeResponseResponse { text: string; selfMarks?: Record<string, 'met' | 'partial' | 'not-met'> }
```

`validate`: rubric points sum to `points`; at least one criterion is `required`. **Grading**: `ai` — one `grader` call with the rubric, model answer and response; `rawScore` = Σ(points × {met 1, partial 0.5, not-met 0}) / Σpoints, capped at 0.5 if any `required` criterion is `not-met`. Feedback shows each criterion's level and comment, then the model answer. `self`, or offline, or after **Disagree** — the learner ticks each criterion against the model answer and the same formula applies with grader `self`. `misconceptions` from the AI grade are stored in `result_json` for adaptive suggestions. **View**: a multi-line textarea with a live word count against `wordRange` (submission allowed outside the range, with a warning); in self mode, a rubric checklist of three-way toggles operable with arrow keys.

### Activity: teach-back

Type `teach_back`, AI-graded, `minDepth` 3, not reviewable. The learner explains a concept in plain words to an imagined newcomer; explaining something simply is one of the most reliable ways to expose gaps. This is a distinct type because its rubric is fixed and its feedback is about gaps and jargon, not about matching a model answer (DEC-31).

```ts
interface TeachBackContent extends ActivityContentBase<'teach_back'> {
  concept: string;               // what to explain
  audience: string;              // e.g. "a curious 12-year-old", "a colleague from another field"
  mustCover: string[];           // 2..5 key ideas a complete explanation includes
  forbiddenJargon: string[];     // 0..8 terms to avoid or define
  wordRange: [number, number];
}
interface TeachBackResponse { text: string }
```

**Grading**: one `grader` call with a fixed four-criterion rubric generated in code, not by the model: accuracy (40%), coverage of `mustCover` (30%), plainness — undefined `forbiddenJargon` use (15%), and a concrete example or analogy (15%). The result lists which `mustCover` ideas were missing, quotes the jargon used, and its `misconceptions` feed adaptive suggestions. Offline it stores the response as `pending` and grades on the next launch with a connection. **View**: textarea with word count, and a side panel listing the audience and the forbidden terms (not the `mustCover` list, which would give the answer away).

### Activity: flashcards

Type `flashcards`, self-graded, `minDepth` 2, reviewable.

```ts
interface FlashcardsContent extends ActivityContentBase<'flashcards'> {
  cards: { key: string; front: RichText; back: RichText; mnemonic?: string }[];   // 3..30
}
interface FlashcardsResponse { ratings: Record<string, 'again' | 'hard' | 'good' | 'easy'> }
```

**Grading**: self — `rawScore` = (count of `good` + `easy`) / cards; no hint penalty (hints are disabled for this type); outcome `ungraded` when the deck is only partly rated. Every card becomes a review seed, so a deck in a lesson enters spaced review once rated (Scope & Budget » Spaced review). **View**: one card at a time; `Space` flips, `1`–`4` rate again/hard/good/easy, `Left`/`Right` move between cards; a progress strip shows rated cards.

### Activity: matching

Type `matching`, deterministic, `minDepth` 2, reviewable.

```ts
interface MatchingContent extends ActivityContentBase<'matching'> {
  left: { key: string; text: RichText }[];      // 3..8 prompts
  right: { key: string; text: RichText }[];     // left.length .. left.length + 3 (extras are distractors)
  pairs: [leftKey: string, rightKey: string][]; // exactly one pair per left item; right items used at most once
}
interface MatchingResponse { matches: Record<string, string | null> }   // leftKey → rightKey
```

**Grading**: `rawScore` = correctly matched left items / left items; `items` per left key. Review seeds: one per pair (front = left, back = right). **View**: two columns. Keyboard: Tab to a left item, `Enter` to pick it, arrow keys to a right item, `Enter` to connect, `Delete` to clear; mouse users may drag or click-click. Connected pairs are shown by matching numbers as well as connector lines, so the state is never colour-only.

### Activity: ordering

Type `ordering`, deterministic, `minDepth` 2, reviewable. Also used for Parsons problems (code lines in order) with `monospace: true` (DEC-30).

```ts
interface OrderingContent extends ActivityContentBase<'ordering'> {
  items: { key: string; text: RichText }[];     // 3..10, listed in the CORRECT order
  monospace: boolean;                           // render items as code lines
}
interface OrderingResponse { order: string[] }  // permutation of item keys
```

The app shuffles the items for display with a stored seed (never showing the correct order). **Grading**: `rawScore` = length of the longest common subsequence between the response and the correct order, divided by the item count (`lcsRatio`), so one misplaced item in ten costs 0.1 rather than everything after it; chosen over exact-position matching and Kendall tau (DEC-32). Review seed: one card, front = prompt, back = the ordered list. **View**: a vertical list; `Space` lifts the focused item, arrow keys move it, `Space` drops it; drag is optional.

### Activity: categorize

Type `categorize`, deterministic, `minDepth` 3, reviewable.

```ts
interface CategorizeContent extends ActivityContentBase<'categorize'> {
  categories: { key: string; label: string }[];                 // 2..5
  items: { key: string; text: RichText; categoryKey: string }[]; // 4..16, every category used at least once
}
interface CategorizeResponse { placement: Record<string, string | null> }   // itemKey → categoryKey
```

**Grading**: `rawScore` = correctly placed items / items. Review seeds: one per item (front = item, back = category label). **View**: an unsorted pool and one column per category; keyboard: focus an item, press `1`–`5` to send it to that category, `0` to return it to the pool.

### Activity: code lab

Type `code_lab`, runtime-graded, gradable offline, `minDepth` 3, not reviewable.

```ts
interface CodeLabContent extends ActivityContentBase<'code_lab'> {
  language: 'python' | 'javascript' | 'typescript' | 'sql';
  instructions: RichText;
  files: { path: string; content: string; editable: boolean }[];   // 1..5; one entry is `entry`
  entry: string;                                                   // file run by Run
  sqlSetup?: string;                                               // sql only: schema + seed data
  tests: {
    key: string; name: string; hidden: boolean; weight: number;     // weights sum to 1
    kind: 'stdout' | 'assert';
    stdin?: string; expectedStdout?: string;                       // kind 'stdout' (compared after trimming trailing whitespace)
    code?: string;                                                 // kind 'assert': code run after the learner's files, throws on failure
  }[];                                                             // 2..10
  referenceSolution: { path: string; content: string }[];          // never shown until after a passing attempt or 3 failed attempts
}
interface CodeLabResponse { files: Record<string, string>; runs: number }
```

`validate`: `entry` exists; weights sum to 1 (±0.001); at least one visible and one hidden test; and — the check that matters — the **reference solution passes every test** and the unmodified starter files fail at least one, both run headlessly in the lab sandbox before the lesson is saved. A lab that fails this check goes through the repair call once and is dropped if it still fails (DEC-33). **Grading**: run all tests in a fresh Worker with a 10 s budget; `rawScore` = Σ weights of passing tests; `items` per test (hidden tests show only pass/fail and their name). If online, one optional `grader` call adds style and approach feedback that never changes the score. **View**: a CodeMirror 6 editor with tabs per editable file, a **Run** button (`Ctrl+'`), an output pane for stdout/stderr, a visible-tests list with run status, and **Reset file**. `Escape` leaves the editor so Tab can move focus out (CodeMirror traps Tab for indentation while focused).

### Activity: simulation lab

Type `simulation_lab`, runtime-graded, gradable offline, `minDepth` 3, not reviewable. The AI writes a small JavaScript model against a fixed interface, and the learner explores it with sliders to complete tasks (DEC-34).

```ts
interface SimulationLabContent extends ActivityContentBase<'simulation_lab'> {
  intro: RichText;
  moduleSource: string;        // JS defining: init(params) → state; step(state, params, dt) → state; draw(ctx2d, state, w, h) → void
  params: { key: string; label: string; min: number; max: number; step: number; initial: number; unit?: string }[]; // 1..6
  dt: number;                  // seconds per tick, 0.001..1
  tasks: {
    key: string; prompt: RichText; weight: number;          // weights sum to 1
    check: string;             // JS expression over (state, params, t) evaluated after each tick, e.g. "state.y < 0.01 && t > 2"
  }[];                         // 1..5
  observationPrompt?: RichText;// optional written reflection, AI-graded like free_response with a 2-criterion rubric
}
interface SimulationLabResponse { completedTasks: Record<string, { atTick: number; params: Record<string, number> }>; observation?: string }
```

The module runs inside the lab sandbox at 30 ticks per second, drawing to a 640×400 canvas; the host sends slider changes as `sim-set`. `validate` runs the module headlessly for 300 ticks with initial params and fails if it throws, returns a non-object state, or any `check` throws. **Grading**: `rawScore` = Σ weights of tasks whose check became true at any tick, scaled by 0.8 when `observationPrompt` exists, plus 0.2 × the observation's AI score. **View**: canvas, sliders (arrow keys adjust by `step`, `PageUp`/`PageDown` by 10 steps), **Play/Pause** (`P`), **Reset** (`R`), a task list that ticks off live, and the observation textarea. Every task can be completed with the keyboard alone.

### Activity: project

Type `project`, AI-graded, `minDepth` 5, not reviewable. The depth-5 capstone: one per Thorough course, placed in the last module.

```ts
interface ProjectContent extends ActivityContentBase<'project'> {
  brief: RichText;
  deliverables: { key: string; description: string; kind: 'text' | 'code' | 'file' }[];  // 1..4
  rubric: { key: string; criterion: string; points: number }[];                          // 3..8, points sum to `points`
  milestones: string[];        // 2..5 suggested steps
}
interface ProjectResponse {
  deliverables: Record<string, { text?: string; code?: { language: string; content: string }; file?: { name: string; mediaId: string } }>;
}
```

`file` deliverables are copied into the course's media directory through a Tauri file dialog; text-readable files (≤ 200 KB, UTF-8) are sent to the grader, others are listed by name only. **Grading**: one `grader` call per submission using the rubric, scored like `free_response` without the required-criterion cap. The learner can save a draft without submitting. **View**: the brief, a milestone checklist (local state only, not graded), and one editor per deliverable (textarea, CodeMirror, or file picker).

### Assessments, mastery and adaptive suggestions

An **assessment** is a `Block` of kind `assessment` grouping 3–25 activities with a `passThreshold` (0.5–0.9, default 0.7). Its score is Σ(score × points) / Σpoints over its activities' latest attempts; it is "passed" at or above the threshold. Assessments have no time limit and can be retaken; a retake re-uses the same items (DEC-35).

**Mastery.** After every graded attempt, `src/progress/mastery.ts` updates each of the activity's objectives: `mastery ← 0.6 × mastery + 0.4 × score` (initial mastery 0, `evidence_count` + 1), stored in `objective_mastery`. Learner-overridden grades count the same as AI grades.

**Adaptive suggestions** (depth 4–5 only, and depth 3 on request) follow the learner's choice: suggest, never act without approval (DEC-36). After an assessment is submitted, every objective with `evidence_count ≥ 2` and `mastery < 0.6` is collected; if any exist, the lesson shows a **Suggestion** card: "You seem shaky on: <objective texts>. Add a 10-minute review lesson?" with **Add lesson** and **Not now**. **Add lesson** calls `generate_remedial_lesson(courseId, lessonId, objectiveKeys)` (the backend adds the grader's misconceptions for those objectives), a `planner` call with `lesson.d3` limited to 600–1,200 words and 3–5 activities, inserted as a `remedial` lesson immediately after the current one. **Not now** dismisses that suggestion until the objective's mastery changes. Depth 3 shows a **Help me with this** link on a failed assessment that leads to the same card.

### Spaced review

Spaced repetition uses the FSRS algorithm via the `ts-fsrs` package with its default parameters and a 0.9 target retention (DEC-37). Cards come from `reviewSeeds`: the first time an activity in a review-enabled course is graded, each seed becomes a `review_cards` row, scheduled as new. Courses at depths 4–5 enable review by default; depths 2–3 show an **Add to review** toggle on the lesson. Depth 1 never adds cards.

The Review screen shows due cards one at a time (front, `Space` to reveal back, rate `1`–`4` again/hard/good/easy), writes a `review_logs` row and the new FSRS state, and caps a session at 50 cards with new cards limited to 20 per day. Each card links back to its lesson. A card can be suspended (`S`).

### Progress statistics

The Progress screen (`src/screens/Progress.tsx`) shows, computed by SQL views defined in `migrations/003_progress_views.sql`: per course — lessons completed / total, latest assessment scores, and mastery per objective as a horizontal bar with the number printed; overall — cards due today and over the next 7 days, reviews per day for the last 30 days (a bar chart), total study time (sum of attempt durations plus reading time, where reading time is recorded when a lesson is open and the window is focused, stored per lesson in `lessons.reading_ms`; after 10 minutes without key, pointer or scroll input the clock stops until the next input), and month-to-date and all-time API spend by provider. No streaks, badges or goals (Style & Feel » Feel and comparables).

### v1 feature list, budgets and cut order

v1 contains, countably: 5 depth levels; 12 activity types (`mcq`, `short_answer`, `fill_blank`, `free_response`, `teach_back`, `flashcards`, `matching`, `ordering`, `categorize`, `code_lab`, `simulation_lab`, `project`); 4 lab runtimes (Python, JavaScript, TypeScript, SQL) plus the simulation runtime; 3 media sources (Wikimedia Commons/Openverse, YouTube, image generation) plus Mermaid diagrams and Piper narration; 7 screens; spaced review; adaptive suggestions; progress statistics; cost metering with a $1 confirmation threshold. The learner chose this "everything" cut over the thinner ones (DEC-38).

Budgets: about three months of solo evenings-and-weekends work (12 weeks), and $20–100 a month in API spend. At the depth-level estimates above, $60 a month buys roughly 10 Thorough courses or 100 Lessons.

Because "everything in a few months" is ambitious, the backlog is ordered so a usable slice lands first — query → depth 1–3 → a lesson with `mcq`, `short_answer` and `flashcards`, graded and saved — and if the 12-week bound is hit, features are cut in this order, last-built first (DEC-39): (1) `project`, (2) `simulation_lab`, (3) image-generation fallback, (4) progress statistics beyond spend, (5) adaptive suggestions, (6) `teach_back`, (7) `categorize`. Narration, spaced review and `code_lab` are not on the cut list, because they are the main reasons to use Feynman over a chat window.

### Deferred activity types

Worth having, designed for but not in v1; each fits the base contract without changes to it (DEC-40):

- `label_diagram` — click regions of an image to place labels. Deferred because web images carry no region coordinates and generated coordinates are unreliable.
- `guided_problem` — a multi-step worked problem where the learner supplies each next step and gets per-step feedback (faded worked examples). Deferred: needs a step-wise grading loop with several AI calls per attempt.
- `debate` / `socratic` — an AI-led dialogue. Excluded rather than deferred while "not a chatbot" stands.
- `audio_response` — speak an answer (language learning). Deferred: needs local speech-to-text.

## Open Questions

- [x] Scope & Budget: "everything in v1" in a few months is ambitious — resolved by DEC-39 (build order puts a usable slice first; explicit cut order).

## Decisions Log

| id | decision | alternatives | source | section |
|---|---|---|---|---|
| DEC-01 | Teaching quality fitted to depth is the one thing that must be good | Assessment rigour, rich multimedia, speed | idea.md-settled | Premise » The promise and the teaching-quality bar |
| DEC-02 | Measure teaching quality with a 10-query depth-3 eval rated by the learner; pass = 8/10 rated 4–5 | Automated LLM-judge scoring (judges the judge, not the click); no eval (quality drifts with prompt edits) | agent-decided | Premise » The promise and the teaching-quality bar |
| DEC-03 | Single user: the developer; no accounts, profiles or content filtering | Family, public, paying customer | idea.md-settled | Target User » The single learner |
| DEC-04 | Linux-only desktop app shipped as a locally built .deb | Browser app, mobile, Windows/macOS | idea.md-settled | Product Type » Deliverable and invocation |
| DEC-05 | No auto-update, CLI mode or daemon | Tauri updater (needs a hosted feed for one user) | agent-decided | Product Type » Deliverable and invocation |
| DEC-06 | One global shortcut table in `src/keyboard/shortcuts.ts` with a `?` overlay | Per-screen ad-hoc handlers (conflicts, undiscoverable) | agent-decided | Product Type » Keyboard and command surface |
| DEC-07 | Tauri 2 + React/TypeScript + Rust | Electron, PySide6, Flutter | idea.md-settled | Platform & Stack » Process architecture and repository layout |
| DEC-08 | All network calls and secrets in Rust; webview never holds a key | TS SDK in the webview (key exposed to a renderer that runs generated code) | agent-decided | Platform & Stack » Process architecture and repository layout |
| DEC-09 | Raw HTTPS to the Messages API from Rust via reqwest | Official TS SDK in a Node sidecar (extra ~40 MB runtime); TS SDK in webview (DEC-08) | agent-decided | Platform & Stack » Claude API integration |
| DEC-10 | Three model roles: planner Opus 5.5 (high), writer Sonnet 5.5 (medium), grader Haiku 5.5 (low), all configurable | Opus everywhere (≈3× cost, breaks the $100 budget at depth 5); one cheap model (hurts the must-be-good goal) | idea.md-settled | Platform & Stack » Claude API integration |
| DEC-11 | Show a cost estimate and confirm any generation above $1; month spend only warns | Hard monthly cap; both; meter only | user | Platform & Stack » Secrets, settings and cost metering |
| DEC-12 | Depth 4–5: plan up front, lessons just in time with one pre-fetched ahead | Everything up front; everything in the background | user | Platform & Stack » Generation pipeline |
| DEC-13 | Validate with JSON Schema + plugin `validate()`; one repair call; then drop invalid activities | Unlimited retries (cost); accept invalid output (broken UI) | agent-decided | Platform & Stack » Generation pipeline |
| DEC-14 | rusqlite + rusqlite_migration with numbered SQL files | sqlx (async + compile-time DB needed); an ORM (heavy for ~10 tables) | agent-decided | Platform & Stack » Local data store |
| DEC-15 | SQLite plus media files on disk | JSON per course; embedded document store | idea.md-settled | Platform & Stack » Local data store |
| DEC-16 | Mixed media: Mermaid diagrams, web photos/videos, AI images as fallback | Web only; generated only; diagrams and text only | idea.md-settled | Platform & Stack » Media pipeline |
| DEC-17 | Images: Commons → Openverse → grader vision pick → generated only for illustrative images; default image API adapter is OpenAI Images | Generated first (inaccurate for facts); Claude web search for images (no licence metadata) | agent-decided | Platform & Stack » Media pipeline |
| DEC-18 | YouTube Data API search, embed via youtube-nocookie, never download | Downloading for offline (violates YouTube terms); Claude web search for videos (no duration/embeddable filters) | idea.md-settled | Platform & Stack » Media pipeline |
| DEC-19 | Piper local TTS sidecar, encoded to Ogg Opus, generated after the lesson is saved | Cloud TTS (cost, online); generate on first play (not available offline) | idea.md-settled | Platform & Stack » Media pipeline |
| DEC-20 | In-app lab runtimes: Pyodide, JS Worker, sucrase TS, sql.js | Docker, remote sandbox, native processes | idea.md-settled | Platform & Stack » Lab runtimes and sandboxing |
| DEC-21 | Labs in opaque-origin sandboxed iframes with no network; IPC granted to the main window only | Running lab code in the main webview (would reach Tauri IPC) | agent-decided | Platform & Stack » Lab runtimes and sandboxing |
| DEC-22 | Secrets in the Linux Secret Service via `keyring`; write-only from the UI | Plain settings file (readable by any process); `ant auth login` profile (Anthropic only) | agent-decided | Platform & Stack » Secrets, settings and cost metering |
| DEC-23 | Local git, no hosting or CI in v1; `make check` + pre-commit hook is the gate | GitHub Actions (no collaborators to protect) | idea.md-settled | Tooling » Local development commands |
| DEC-24 | Thorough tests on grading, schemas, SSE and cost; smoke tests on screens; no live API in tests | Uniform coverage target (wastes effort on views) | idea.md-settled | Tooling » Test strategy |
| DEC-25 | Version bumped by script in package.json and tauri.conf.json; every user-visible change ends with a .deb build | Manual edits (the two drift) | agent-decided | Tooling » Release and packaging |
| DEC-26 | Guided minimal UI, dark + light themes, no i18n but extractable strings | Dense expert UI | idea.md-settled | Style & Feel » Feel and comparables |
| DEC-27 | Accessibility floor: keyboard operation + safe palette; screen reader and text scaling deferred | Wider floors; deferring all | idea.md-settled | Style & Feel » Interaction principles and accessibility floor |
| DEC-28 | Depth names: Quick direct answer / Explainer / Lesson / Mini-course / Thorough course, with the bounds in `DEPTH_LEVELS` | Overview / Deep dive / Workshop; Primer / Tutorial / Short course | user | Scope & Budget » Depth levels |
| DEC-29 | Activity plugins in TypeScript with Zod schemas as the single source of truth; JSON Schemas generated from them | Rust-side registry; one generic question schema; AI-generated HTML widgets | agent-decided | Scope & Budget » Activity framework: shared base contract |
| DEC-30 | True/false is `mcq` with two options; Parsons problems are `ordering` with `monospace` | Separate types (more plugins for no new behaviour) | agent-decided | Scope & Budget » Activity: multiple choice |
| DEC-31 | Include `teach_back` as its own AI-graded type with a fixed code-defined rubric | Fold into `free_response` (loses jargon/gap feedback) | agent-decided | Scope & Budget » Activity: teach-back |
| DEC-32 | Ordering graded by longest-common-subsequence ratio | Exact position match (one early slip zeroes the rest); Kendall tau (harder to explain) | agent-decided | Scope & Budget » Activity: ordering |
| DEC-33 | A code lab is saved only if its reference solution passes all tests and the starter fails one | Trust generated tests (broken labs reach the learner) | agent-decided | Scope & Budget » Activity: code lab |
| DEC-34 | Simulations are AI-written JS modules against a fixed init/step/draw interface with JS-expression task checks | A fixed library of simulation kinds (too narrow for "learn anything"); free-form generated pages (ungradable) | agent-decided | Scope & Budget » Activity: simulation lab |
| DEC-35 | Assessments untimed, retakeable with the same items | Timed (violates the no-timers floor); fresh items per retake (extra cost, harder to compare) | agent-decided | Scope & Budget » Assessments, mastery and adaptive suggestions |
| DEC-36 | Adaptive re-planning suggests a remedial lesson that the learner approves | Automatic insertion; on request only | user | Scope & Budget » Assessments, mastery and adaptive suggestions |
| DEC-37 | FSRS via `ts-fsrs`, 0.9 retention, 20 new / 50 total cards per session | SM-2 (worse scheduling accuracy); custom intervals | agent-decided | Scope & Budget » Spaced review |
| DEC-38 | v1 is the full feature set | Text core; text + media; media + labs | idea.md-settled | Scope & Budget » v1 feature list, budgets and cut order |
| DEC-39 | Usable slice first, and a fixed cut order: project, simulation_lab, image generation, progress stats, adaptive, teach_back, categorize | No cut order (scope slips silently) | agent-decided | Scope & Budget » v1 feature list, budgets and cut order |
| DEC-40 | Defer label_diagram, guided_problem, audio_response; exclude Socratic dialogue | Include all in v1 | agent-decided | Scope & Budget » Deferred activity types |
| DEC-41 | Deny non-app navigations with a URL allowlist in Tauri's on_navigation hook | Per-frame rules (wry passes the hook no frame identity); relying on CSP (does not cover navigation) | agent-decided | Platform & Stack » Lab runtimes and sandboxing |
| DEC-42 | A media row is linked to its lesson block by `(lesson_id, block_index)` with the request left in `content_json`; the webview gets a file's bytes from the `read_media` command | Rewriting blocks to hold media ids (saved lessons would no longer match the block schema); Tauri's asset protocol (opens a file URL scope to the webview) | agent-decided | Platform & Stack » Local data store |
| DEC-43 | Ship Piper as a resource directory (`/usr/lib/feynman/piper/`) run with `tokio::process`; user-decided (#28, 2026-12-09) | Tauri's `externalBin` (installs single files into `/usr/bin`, clashing with Debian's `piper` package); `tauri-plugin-shell` | user-decided | Platform & Stack » Media pipeline |
| DEC-44 | Encode narration with a static libopus built from the bundled source, at 24 kHz through a hand-written linear resampler; user-decided (#28, 2026-12-09) | The system's libopus | user-decided | Platform & Stack » Media pipeline |
| DEC-45 | Project drafts in an `activity_drafts` table, deleted when an attempt is saved; user-decided (#42, 2026-12-09) | Webview localStorage (outside the database and course deletion); no drafts | user-decided | Scope & Budget » Activity: project; Platform & Stack » Local data store |
| DEC-46 | Project files are picked with `tauri-plugin-dialog`, opened from Rust so no path crosses IPC; user-decided (#42, 2026-12-09) | HTML file input (bytes through IPC); no file deliverables | user-decided | Scope & Budget » Activity: project; Platform & Stack » Local data store |
| DEC-47 | Reading time in a lessons.reading_ms column; counting stops after 10 minutes without input, not per block; user-decided (#135, 2026-12-09) | A per-day reading_time table; per-block 10-minute caps; no reading time in v1 | user-decided | Scope & Budget » Progress statistics; Platform & Stack » Local data store |
| DEC-48 | A `remedial` lesson takes the next `lesson_index` in its module and the rows after it shift up by one; the plan is addressed by rank among `planned` rows (`plan_position`); dismissals and remedial requests get their own tables | A fractional or negative `lesson_index` for remedial rows; a separate list of remedial lessons; dismissals in `settings` | agent-decided | Scope & Budget » Assessments, mastery and adaptive suggestions; Platform & Stack » Local data store |
| DEC-49 | A `remedial` lesson is read and validated with the depth-3 schema and its own limits (`REMEDIAL_LEVEL`: 600–1,200 words, 3–5 inline activities, no assessment, lab or video) in every course; the backend names it with `profile: "remedial"` on `gen://validate`; depth 4 has `adaptive` on, as the text says | A new depth value for remedial lessons; the course's own depth limits; adaptive for depth 5 only | agent-decided | Scope & Budget » Depth levels; Assessments, mastery and adaptive suggestions |
| DEC-50 | `@lezer/highlight` is a direct dependency, so the code editor's highlight colours come from the theme tokens | CodeMirror's default highlight style (light-theme colours only, unreadable in dark); a second packaged theme | agent-decided | Platform & Stack » Process architecture and repository layout |
| DEC-51 | Lab timeouts exclude runtime start-up, which has its own 15 s limit | Counting start-up in `timeoutMs` (a slow machine would time out correct code); a larger per-run budget for Python (also lets an endless loop run longer) | agent-decided | Platform & Stack » Lab runtimes and sandboxing |

## Risks

| section | what could go wrong | cost | earliest signal | response |
|---|---|---|---|---|
| Platform & Stack » Generation pipeline | Structured outputs rejects or struggles with the large discriminated-union lesson schema (size or keyword limits) | Generation fails or is slow; schema redesign | `contract.test.ts` allow-list check or the first live depth-3 generation | Split generation into a lesson-text call plus one call per activity with a single-type schema |
| Platform & Stack » Claude API integration | Raw HTTP client diverges from API changes the SDKs absorb (new headers, stop reasons) | Silent failures or 400s after an API change | A 400 or unknown `stop_reason` in `generation_log` | Keep request building in one file; re-check against the docs each release; fall back to a Node sidecar with the TS SDK if drift recurs |
| Scope & Budget » Activity: simulation lab | AI-written simulation modules are wrong or uninstructive even when they run | Learner learns from a broken model | Teach-quality eval or learner reports | Headless validation plus the cut order (simulation_lab is second to go) |
| Platform & Stack » Lab runtimes and sandboxing | Pyodide or Workers misbehave in WebKitGTK (Tauri's Linux webview) | Python labs unavailable | First Python lab spike in the vertical slice | Fall back to a Python sidecar runtime behind the same protocol |
| Platform & Stack » Media pipeline | Web image and video search returns off-topic results | Confusing lessons | Learner skipping media; grader picks "none" often | Tighten queries in the generation guide; show "no good image found" rather than a poor one |
| Platform & Stack » Media pipeline | YouTube free quota (10,000 units/day ≈ 90 searches) runs out on a Thorough course | Missing videos | `quotaExceeded` errors in `generation_log` | Cap videos per course at 1 per lesson; retry next day |
| Platform & Stack » Secrets, settings and cost metering | Spend overruns the $100 month (e.g. many depth-5 courses) | Money | Month-to-date banner | The $1 confirmation; switch writer to a cheaper model in Settings |
| Scope & Budget » v1 feature list, budgets and cut order | "Everything" does not fit 12 weeks | Nothing usable ships | Vertical slice not done by week 3 | Apply the DEC-39 cut order |
| Platform & Stack » Media pipeline | Licence attribution missing or wrong for web images | Licence violation if ever shared | Media rows with empty `license` | Reject candidates without licence metadata |
