# Decisions taken in unattended runs

Product and design decisions live in spec.md; this log holds the calls an agent made while nobody could answer.

## #4 multiple-choice plugin (2026-12-08)

- **A repeated key in `selected` counts once.** Otherwise `["red","red","red"]` would score as three correct picks.
- **Feedback lines follow the content's option order, not the shuffled display order.** The grader stays independent of the view.
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet, so nothing a user sees changed.

## #12 short-answer plugin (2026-12-08)

- **An empty or blank accepted number is invalid.** `Number("")` is 0, so the "is finite" rule alone would let it through.
- **`maxLength` is checked against the trimmed accepted answer.** Grading trims, so surrounding space is never needed.
- **An empty `unit` counts as no unit.**
- **The tolerance comparison is the plain `|x − v| ≤ tolerance` from the issue, with no floating-point allowance.**
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet, so nothing a user sees changed.

## #14 fill-in-the-blank plugin (2026-12-08)

- **A duplicate blank key is reported once, at the repeat.** It is not also reported as a blank without a token.
- **A token with no blank is shown as its literal `{{key}}`.** `ActivityCard` checks the schema but not `validate`, so the view and review card must not fail on such content.
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet, so nothing a user sees changed.

## #16 categorize plugin (2026-12-08)

- **Items are shown in content order, not shuffled.** Neither the spec section nor the issue asks for a shuffle; the generation guide asks for mixed order instead.
- **Clicking the selected item again deselects it.** `aria-pressed` reads as a toggle.
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet, so nothing a user sees changed.

## #17 matching plugin (2026-12-08)

- **The picked left item shows a "▶" and has `aria-pressed`.** The issue sets no look for it, and it should not rest on focus or colour.
- **Escape only cancels the pick; focus stays where it is.**
- **The generation guide asks for a mixed-up right list.** Both columns are shown in content order, so a list that mirrors the left one would give the answers away.
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet, so nothing a user sees changed.

## #15 ordering plugin (2026-12-08)

- **Item texts are compared case-sensitively after trimming.** Code depends on case. Lines that differ only in indentation count as the same text, as the issue says.
- **A lifted item shows a "↕" mark.** `aria-pressed` alone has no visible style on a native button.
- **ArrowLeft and ArrowRight work as Up and Down**, as in the mcq view. Focus wraps around; a lifted item stops at either end.
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet, so nothing a user sees changed.

## #2 SQLite store (2026-12-08)

- **`delete_course` also rejects an id whose canonical ULID differs from it** (ignoring case). The `ulid` decoder drops overflow bits, so `8…` would otherwise delete the course whose id starts `0…`.
- **The migration list is a separate `const`.** The array cannot be written inline in the `MIGRATIONS` static (E0493).
- **A poisoned database lock is reported as `DbError::Invalid`**, keeping the error variants as the issue lists them.
- **No .deb rebuild or version bump.** The app now creates its database at launch, but no screen calls the store yet, so nothing a user sees changed.
## #59 depth levels, lesson schema and validateLesson (2026-12-08)

- **PLACEHOLDER: depths 4 and 5 allow 0 to 3 worked examples per lesson.** The spec says "as depth 3 per lesson" without giving a count.
- **`generateSchemas(plugins)` still emits the lesson schemas and manifest when given a test plugin list.** The lesson schemas follow the registry; a flag only for tests was not worth it.
- **A schema failure stops validation.** Plugin and depth checks run only on a lesson that parses, so their errors are not reported alongside shape errors.
- **No .deb rebuild or version bump.** Nothing a user sees changed.

## #60 depth-2/3 generation, validation and repair (2026-12-08)

- **An `anyOf` schema failure is reported as the errors of the branch its `kind` or `type` names.** The bare error only says no branch matched, which the repair call cannot act on, and would drop a whole assessment for one bad item.
- **One drop pass only, as the issue says.** The validator does not run on a lesson that fails the JSON Schema, so its errors can first appear in the check after dropping; the lesson then fails instead of being dropped from again.
- **A refusal of the repair call is `GenError::Refused` too**, and the log entries so far are lost with it.
- **A repair response cut off at `max_tokens` fails the lesson**, even if its text parses.
- **No .deb rebuild or version bump.** Nothing calls this code yet.

## #23 Settings screen (2026-12-08)

- **PLACEHOLDER: `media.imageModel` defaults to empty, meaning not configured.** The spec says "adapter-specific" and names no model.
- **Text settings are stored trimmed.** A stray space in a model id or voice name would only fail later, at the API.
- **A stored value that is no longer acceptable reads as its default.** One bad row, such as one written by the old raw `set_setting`, must not stop the Settings screen loading.
- **A section's Save stops at the first rejected key.** Keys already written stay written; the rest stay changed in the form for the next Save.
- **Each API key row is its own form.** The input stays visible when a key is set, so it can be replaced without removing it first.

## #70 lab sandbox document and iframe (2026-12-08)

- **A `test` on the `javascript` runtime fails every test with "cannot run tests yet".** Assert and stdout tests belong to #35; answering at once beats leaving the host to time out.
- **The minimal `javascript` Worker passes `setup` through but does not run it, and captures no console output.** Neither is defined for JavaScript yet (#35).
- **"The default SandboxFactory" is the named export `defaultSandboxFactory`**, as the front end uses named exports.
- **`lab.html` is in `.prettierignore`.** Prettier puts `%BOOT%` on its own line, which changes the hashed script text.
- **`allowImportingTsExtensions` is on.** Vite warns about an extensionless import of the plugin from `vite.config.ts`.
- **No .deb rebuild or version bump.** Nothing in the app creates a lab sandbox yet.
## #72 Markdown renderer for RichText (2026-12-08)

- **Markdown images and links are turned off.** The webview has `"csp": null`, so an image would fetch any URL the model wrote and a clicked link would navigate the app's own webview away. A security choice in line with DEC-08; images arrive through image blocks (EPIC-05).
- **The matching verdict and the hidden "matched with" text show item text as written**, Markdown marks included. The issue makes the verdict plain app text.
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet, so nothing a user sees changed.

## #78 navigation guard (2026-12-08)

- **External links must open in the system browser.** The guard sees main-frame navigations too, so later features that show external links (image attribution, #24) cannot navigate the webview to them.
- **No .deb rebuild or version bump.** The app has no external links, so nothing a user sees changed.
## #35 JavaScript and TypeScript lab runtime (2026-12-08)

The first six bullets are rules that #37's generation guide must state.

- **Lab files are scripts in one scope.** Run joins the other files in path order, then the entry. `import` and `export` are not supported and fail as a SyntaxError.
- **Tests join all files in plain path order.** The `test` message names no entry and the protocol is unchanged, so a lab whose files use each other at top level must sort them in dependency order.
- **`stdin` is a global string** (empty when there is none), and `console` has only `log`, `info`, `debug` (stdout), `warn` and `error` (stderr). Arguments are joined with a space; non-strings are written as JSON where possible.
- **Work still scheduled when the code finishes is lost** (timers, promises nobody awaits): boot.js terminates the Worker on `run-done`. Top-level `await` is waited for.
- **Each test runs in a fresh scope in one Worker.** A `stdout` failure says only `stdout did not match`, so hidden tests do not leak the expected text. Output from tests is not shown.
- **`setup` is ignored** for JavaScript and TypeScript; it is the SQL seed (#34).
- **TypeScript is transpiled on the host**, because the sandbox cannot load app assets. A file or test that does not parse fails the whole call without reaching the sandbox. Types are not checked.
- **Transpiling happens inside the host's queued call, not before it**, so a TypeScript call cannot be overtaken by a later one while sucrase loads.
- **No .deb rebuild or version bump.** Nothing in the app creates a lab sandbox yet.

## #6 generation orchestrator (2026-12-08)

- **PLACEHOLDER: the webview has 30 s to answer `gen://validate`.** The issue sets it as a stand-in; the check itself should take milliseconds.
- **The query is trimmed before it is checked and stored**, so a blank one counts as empty. The 500 limit counts characters, not bytes.
- **A `failed` progress event has `pct` 100.** The issue gives no figure; the run is over.
- **The lesson row keeps the query as its title.** Only the course takes the generated title, as the issue lists the writes.
- **A lesson that cannot be saved is a failed generation.** The save is one transaction, so no content or activities are left behind.
- **No .deb rebuild or version bump.** No screen starts a generation yet (#8), so nothing a user sees changed.
## #39 AI grading and learner override (2026-12-08)

- **`GradeResult.canDispute` is added to the spec'd contract.** The shell must offer Disagree for the unchecked short answer, whose grader is `deterministic`.
- **`AiGradeResponse.model` is added.** `graderModel` must be set when the grader is `ai`, and only the backend knows which model served the call.
- **`createGradeContext()` holds a real `LabRuntimeHost`**, not the issue's placeholder object, which no longer fits the type (#64). It makes no sandbox until it is used.
- **The grade must name each rubric key exactly once.** A repeated key is an error, like a missing or unknown one.
- **A failed grader call shows the "offline" wording too**, as the issue says, even with a connection (a missing API key, say). The error itself is not shown.
- **A self-grade is penalised for the hints used at Check**, not ones revealed afterwards.
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet, so nothing a user sees changed.

## #75 cost metering and estimates (2026-12-08)

- **Prices, USD per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-08** (`ai/pricing.rs`):

  | Model | Input | Output | Cache read | Cache write (5 min) |
  |---|---|---|---|---|
  | `claude-opus-5-5` | 4 | 20 | 0.20 | 5 |
  | `claude-sonnet-5-5` | 2 | 10 | 0.10 | 2.50 |
  | `claude-haiku-5-5` | 0.10 | 0.50 | 0.01 | 0.125 |

- **Haiku is priced at its tier for prompts up to 100,000 tokens.** Longer prompts cost 5 times as much; the grader's prompts are expected to be far shorter, and the issue's price shape has one tier.
- **PLACEHOLDER: the per-depth token counts**, chosen to meet the spec's estimates with the default models, not measured. Input / output per call:

  | Depth | Calls | Estimate |
  |---|---|---|
  | 1 | writer 1,000 / 900 | $0.011 |
  | 2 | planner 2,500 / 2,500 | $0.06 |
  | 3 | planner 5,000 / 9,000 | $0.20 |
  | 4 | planner 3,000 / 4,000; 4 × writer 6,000 / 11,500 | $0.60 |
  | 5 | planner 5,000 / 12,000; 20 × writer 10,000 / 12,000 | $3.06 |

- **`estimate_cost` rejects a depth outside 1–5.** An estimate of $0 would skip the confirmation.
- **No .deb rebuild or version bump.** Nothing a user sees changed; #22 adds the UI.
## #41 teach-back plugin (2026-12-08)

- **`GradeResult.misconceptions?` is added to the spec'd contract.** The spec stores misconceptions in `result_json`, which is the serialised `GradeResult`.
- **A `pending` teach-back says "Saved. It will be graded the next time Feynman is online."** The spec gives no wording. A failed grader call says the same. Saving the attempt is #8 and re-grading it is #61, so until both land the words promise more than the app does.
- **With no forbidden terms, the plainness criterion asks for plain words and defined technical terms**, since there is no list to give the grader.
- **A jargon phrase is found even when the response breaks it across lines.** Any run of whitespace matches the spaces in a term.
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet.
## #8 lesson reader and saved attempts (2026-12-08)

- **No `readerGradeContext.ts`.** The issue's stub was for the time before #39. The reader uses `createGradeContext()`, so short-answer equivalence reaches the real grader, and disposes its lab host when left.
- **PLACEHOLDER: the confidence prompt is off (`askConfidence = false`).** The spec names no settings key for it.
- **`lastAttempt` also carries `hintsUsed`**, so that a self-grade of a restored attempt keeps its hint penalty (#39). Revealed hints are not restored: the learner can reveal them again.
- **A learner's override is still not saved.** There is no command to change an attempt, so a reopened course shows the grade first saved.
- **A save failure shows at the top of the reader** and clears when the next save starts.
- **A failed lesson shows the reason only if its `failed` event was seen.** The lesson row does not keep it.
- **No .deb rebuild or version bump.** Nothing in the UI leads to the reader until Home (#73).
- **The plan file stays `status: todo`.** #73 had not merged, and the issue leaves the status to it.
## #38 simulation-lab runtime (2026-12-08)

Assumptions 1–10 are the planner's, from its comment on #38. 6, 8 and 9 are for the View and registration, in #88.

1. **Frames are drawn in the Worker** on an `OffscreenCanvas` and sent out with `sim-frame` as an `ImageBitmap`; the sandbox iframe stays hidden. Without `OffscreenCanvas`, frames carry no bitmap and the simulation still runs.
2. **The `sim-*` protocol gains fields:** `sim-frame` has `tick`, `time` and `frame?`; check results have `atTick?`, `error?` and `errorTick?` (the tick of the first throw, which validation reports); `sim-error` is new.
3. **Messages:** `load` carries the module as `model.js` and `{dt}` as `setup`; the first `sim-set` calls `init`; `sim-step` runs that many ticks, evaluates every check after each, then draws once.
4. **Validation also fails when `draw` throws**, which is stricter than the acceptance criteria. It only draws where `OffscreenCanvas` exists.
5. **300 headless ticks get 5000 ms.** Taking longer fails validation.
6. **Reset re-runs `init` with the current slider values.** Completed tasks stay ticked (#88).
7. **The observation is graded against a fixed two-criterion rubric** in `grade.ts` (met 1, partial 0.5, not met 0). Offline or on a failed call it scores 0 with Disagree offered; an empty one scores 0 with no call. The grader gets the activity's prompt with the observation prompt, and its explanation as the reference answer.
8. **`canSubmit` needs a completed task or a non-empty observation** (#88).
9. **The plugin is enabled at depths 3 and 4** (#88).
10. **Accepted risk: a module can fake task completion**, because lab code runs in the Worker that posts the results. This is a single-learner local app. Hiding `self`, `postMessage` and `globalThis` from the module only makes it harder.

- **PLACEHOLDER: `moduleSource` is at most 20,000 characters.**
- **PLACEHOLDER: a live step has 2000 ms to answer** before its sandbox is destroyed.
- **The in-process test sandbox runs the Worker source in `node:vm`**, so that a module that never returns can be interrupted in a test.
- **No .deb rebuild or version bump.** The plugin is not registered and nothing in the app runs a simulation yet.

## #25 Mermaid diagrams and KaTeX maths (2026-12-08)

- **The whitespace and digit guards apply to single `$` only.** `$$` may stand on lines of its own, which is how display maths is usually written; applying the guards to it would reject that.
- **A display formula is limited by Markdown's blocks:** no blank line, and no line that starts a block (a lone `=` or `-` makes a heading, `- ` or `+ ` a list).
- **A diagram's links lose their address.** Strict mode keeps `click … href`, sequence `link` and `<a>` in labels, and a click would navigate the app's webview away (the #72 rule for Markdown).
- **Accepted risk for now: a diagram can still fetch an image URL** (an `img:` node shape or an `<img>` in a label). Mermaid loads it while drawing, so cleaning the SVG cannot stop it; a CSP would.
- **`suppressErrorRendering` exists in the installed Mermaid (12.4.1)**, so there is no leftover element to remove.
- **No .deb rebuild or version bump.** Nothing in the UI leads to the reader until Home (#73).
## #10 teaching-quality eval (2026-12-08)

- **The lessons come from the app's own Rust generator** (the user's choice, option A on #10): `src-tauri/examples/eval.rs` calls `generate_lesson_d23`. `scripts/eval.ts` stays the entry point named by spec.md "Tooling » Test strategy" and makes no Claude call. `src-tauri/examples/` is not in spec.md's repository layout.
- **The front end's `validateLesson()` is skipped** (pass-through validator, part of option A). A lesson can show an activity the app would drop; the rating covers that.
- **The ten queries**, in `eval/queries.json`; change them there:
  - `science-1`: How do vaccines train the immune system?
  - `science-2`: Why is the sky blue, and why are sunsets red?
  - `programming-1`: How do I use SQL joins to combine data from two tables?
  - `programming-2`: Teach me to write recursive functions in Python
  - `history-1`: Why did the Western Roman Empire fall?
  - `history-2`: How did the printing press change Europe?
  - `maths-1`: How do I solve a quadratic equation by completing the square?
  - `maths-2`: How do I do long division of polynomials?
  - `practical-1`: How do I sharpen a kitchen knife on a whetstone?
  - `practical-2`: How do I make and stick to a monthly household budget?
- **The rating page renders text blocks with the app's Markdown settings** (no HTML, images or links) and shows every other block as JSON. It also shows the title, summary and objectives.
- **A failed query is still written out and still rated.**
- **The cost total counts finished responses only.** A response whose stream breaks reports no final usage, so what it cost is not in the total.
- **No .deb rebuild or version bump.** The app is unchanged.

## #38b simulation-lab view and registration (2026-12-08)

- **A `sim-step` of 0 ticks follows every load.** It draws the first picture, and shows a module that fails to load or `init` before the learner presses Play.
- **"Try again" reloads the simulation.** The Worker remembers what passed until it is loaded again, so the old tasks would otherwise tick themselves off. Slider values are kept.
- **Grading or a failure pauses it**, and it stays paused. Reset does not pause a running simulation.
- **Ticks owed past the cap of 5 are dropped**, so a slow machine runs the simulation slower rather than in bursts.
- **A slider value is rounded to the step's decimal places, or the value's own if it has more**, so an `initial` off the step's grid still moves by exactly `step`.
- **Wording:** "Drawing isn't available here" (from the issue), "The simulation failed: <message>", "The simulation stopped responding." for a timeout, "P plays or pauses; R resets.", and "Done" / "Not done" beside each task.
- **Depth 5 gets `simulation_lab` too.** The issue names depths 3–4; depth 5 shares `LESSON_TYPES` with them.
- **`npm run gen:schemas` maps `virtual:lab-sandbox` to an empty stub** (`scripts/tsconfig.gen.json`). The registry now imports a view that reaches `labs/iframe.ts`, and `tsx` has no Vite to build that module.
- **No .deb rebuild or version bump.** No screen shows an activity or starts a generation yet (#8).
## #73 Home screen and left rail (2026-12-08)

- **PLACEHOLDER: Home starts at depth 3 (Lesson).** The issue sets it as a stand-in; the choice is not remembered between visits.
- **Learn stays disabled until the keyring has answered.** The Settings link appears only once it says there is no key; if it cannot be asked, an alert says so and Learn stays disabled.
- **A recent course shows the stored status word** (`planning`, `ready`, `failed`, `archived`) as it is, and is not updated while Home stays open.
- **The rail is laid out with a few inline styles.** Theme and focus-ring styling are #11.
- **The plan file stays `status: todo`.** This issue says not to touch it, although #8 left it for this one to close.

## #9 global shortcuts and help overlay (2026-12-08)

- **J or K with focus outside every block goes to the first block.** At the first and last block they stay put. Media blocks, which show nothing yet, are not stops.
- **H needs focus inside the activity's card.** A block reached with J is outside it, so Tab into the activity first. As J and K do, H does nothing on a radio button or checkbox.
- **No shortcut acts from inside the help overlay,** which is modal: Tab stays on Close, and Escape or Close dismisses it.
- **The overlay has only the layout it needs to cover the window.** Theme and focus-ring styling are #11.

## #22 cost confirm and spend on Home and Settings (2026-12-08)

- **Learn stays disabled until the estimates and the thresholds have loaded.** A quick click could otherwise start an expensive generation unasked.
- **If either cannot be read, Learn starts with no confirm step** and an alert says why. The issue sets this for a failed estimate; unreadable settings are treated the same way.
- **Changing the query or the depth withdraws the confirm step.** The learner confirms what is on screen when they press Learn.
- **Every depth shows its estimate, also the disabled ones,** as part of the radio's description.
- **Home and Settings read the spend when they open;** it does not update while the screen stays open.
- **Ctrl+Enter takes the same path as Learn,** so it asks too, and pressing it again does not confirm. Alt and a number withdraws the confirm step when it changes the depth.

## #19 Library screen (2026-12-08)

- **Only a `ready` course can be archived**, so Restore always knows the earlier status. Failed and still-generating courses can be deleted instead.
- **The rows are not re-sorted or reloaded after Archive or Restore;** the status changes in place.
- **A failed delete leaves the confirmation open,** so it can be tried again.

## #24 lesson media, part 1: the foundation (#102) (2026-12-08)

- **A media row is linked to its block by `(lesson_id, block_index)`, and `content_json` keeps the request** (DEC-42). Saved lessons still match the block schema. Rows saved before this have no link and get no data migration (pre-1.0).
- **`read_media` returns the file's bytes, not an asset-protocol URL** (DEC-42). It serves only a `ready` row whose path resolves, after `..` and symlinks, to inside `media/<courseId>/`.
- **An image row still `pending` at startup is failed as `network`,** so it can be retried. Until something resolves media (#24c), a new or retried row stays `pending` until the next start.
- **`media://updated` carries the whole `Media` row.** Nothing emits it yet.
- **The Planner's numbered assumptions (1, 2, 8 and 10, in its comment on #24) are not copied here:** the coder of #102 could not read that comment. The points above come from the text of #102.

## #24 image search (#103, 2026-12-08)

- **PLACEHOLDER: each source is asked for 10 results** (`gsrlimit=10` on Commons, `page_size=10` on Openverse).
- **`store_url` is the file to download when it is not `thumb_url`.** Commons gives one 1024 px rendition, so it is `None`; Openverse gives its thumbnail and the original.
- **A Commons failure is returned at once,** without trying Openverse. A 200 response that is not JSON counts as `MediaError::Network`.
- **Duplicates are found by the file's URL,** treating a resized Commons URL as its original, because Openverse indexes Commons and lists originals.

## #18 depth-4/5 course plans (2026-12-08)

The first three are the Planner's assumptions 1, 7 and 8 on #18; the rest were taken while building part 1 (#99).

- **Plan rules are checked in Rust** (`gen/plan.rs::check_plan`). The structured-output schema allows only `minItems` 0 or 1, so counts and key references cannot go in it.
- **A plan that is still invalid after one repair call fails.** Nothing in a plan can be dropped the way a lesson's block can.
- **An unknown objective key in a course lesson is a warning**, not an error. Applies where lessons are saved (part 2); nothing in part 1 checks it.
- **A depth-5 plan without a `project` is accepted.** The spec's interface has it optional; the prompt asks for it.
- **`generate_lesson` also takes `on_phase`**, which the issue's signature leaves out: only it knows when validation starts.
- **A plan call reports the `Writing` and `Validating` phases.** The caller knows it is planning, so there is no new `Phase` variant.
- **KaTeX's stylesheet is imported in `main.tsx`**, not `Markdown.tsx`: `npm run gen:schemas` loads the latter in Node, which cannot load CSS.
- **No .deb rebuild or version bump.** Nothing a user sees changed.

## #24 image pick and storage (#104, 2026-12-08)

- **Values:** a thumbnail over 5 MB (5 × 1024 × 1024 bytes), the API's per-image limit, is dropped. The grader is asked at effort `low`. Up to 4 candidates (#103), 10 results from each source, 20 s per request.
- **The stored file is the thumbnail,** for Openverse too: `store_url` (the original) is not downloaded.
- **`remote_url` is the page that describes the image** (`page_url`), not the file's address, so an attribution can link to its source.
- **`no_match` means the search worked and nothing fits;** every other failure is `network`, so it can be retried. That includes a missing API key, a grader refusal and a disk error: the column allows no other reason.
- **A thumbnail's `Content-Type` and magic bytes must name the same type** (jpeg, png, gif or webp).
- **`media://updated` carries the whole row (#102) plus `mediaId`,** which covers the fields #104 lists.
- **Images are resolved in the generation's own background task,** after it reports Done.
- **No .deb rebuild or version bump.** The lesson reader shows no images until part 4.
- **The plan file for ISSUE-024 stays `status: todo`** until part 4.

## #18 just-in-time lessons (#100)

## #29 assessment scores and objective mastery (2026-12-08)

- **An `ungraded` item counts as answered, with score 0,** so a partly rated flashcard deck lowers an assessment's score. The spec does not say; #31 and #32 should expect it.
- **An answer counts in a take only once it is saved,** so the score shown matches the one after reopening.
- **A reopened lesson shows a score whenever every item has a non-pending attempt,** even if Submit was never pressed. After a half-finished retake it mixes old and new attempts.
- **Try again on an item after submitting updates the shown score** at once.
- **The pass check allows for floating-point rounding** (`1e-9`), so a score exactly at the threshold passes.
Taken with part 2 (#100). The first five are the Planner's assumptions 2 to 6 on #18.

- **Lesson 1 starts as soon as the plan is saved,** counted as an opened lesson, so lesson 2 is pre-fetched after it.
- **A pre-fetch does not chain.** Only an opened lesson pre-fetches the next one. Opening a lesson that is ready or generating makes sure the next one is pre-fetched.
- **A pre-fetch only starts a `pending` lesson.** A `failed` one waits for Retry (#20), so failures do not keep costing money.
- **Cancelling** puts a depth-4/5 lesson back to `pending`; a cancelled plan, or a cancelled depth-2/3 lesson with its course, is `failed`. Each writes a "cancelled" log row and sends a `failed` event with "Generation was cancelled".
- **A failed depth-4/5 lesson fails only that lesson.** The course stays `ready`.
- **A plan is saved only while its course is `planning`,** so a plan that arrives as it is cancelled cannot bring the course back.
- **Cancelling a course with nothing in flight does nothing:** no log row and no event.
- **The just-in-time code and the registry are in `gen/jit.rs`.**
- **No .deb rebuild or version bump.** Home still offers only depths 2 and 3.

## #30 review cards and FSRS scheduling (2026-12-08)

- **Turning Add to review on also adds the cards of answers already given** (the issue's decision). The reader reads the lesson's attempts again at that moment and uses, for each activity, the latest attempt whose outcome is correct, partial or incorrect. Turning it off keeps the cards.
- **`ts-fsrs` is pinned to 5.4.2, not 6.0.1.** 6.x needs Node 24 and this machine has Node 22; 5.4.2 needs Node 20 or later and has the same `fsrs`, `createEmptyCard` and `TypeConvert` API.
- **`list_review_session` takes no arguments;** 50 and 20 are Rust constants citing DEC-37. "Introduced today" uses the local date of a card's earliest log, as the issue says; a suspended card that was introduced today still counts.
- **A review toggle failure shows "Add to review failed" as its own alert,** so a card that could not be added is never reported as a lost answer. Cards are added only after the attempt saved.
- **The reader reads the course through a ref when an answer is saved,** so a toggle made while an AI grade is in flight is respected.
- **The toggle is in a `<header>` above the lesson and only shows once the lesson is readable** (depths 2 and 3).
- **`review_cards.fsrs_json` is a JSON string, not parsed JSON,** across IPC: only `scheduler.ts` reads it.
- **Existing depth-4/5 courses are not changed to review on:** only new courses get the default.
- **The plan file stays `status: todo`;** #77 sets it to done.
- **.deb rebuilt and version bumped to 0.1.5,** since the toggle is user-visible.

## #40 free-response plugin (2026-12-08)

- **`selfGrade` hook on `ActivityPlugin`.** `ActivityCard` keeps the generic three-way Disagree choice unless the plugin supplies `selfGrade { View, start, score }`. The card holds the plugin's marks as `unknown`, seeded by `start` when Disagree opens and cleared by Try again. `Use my grade` stays disabled while `score` returns `undefined`. The override is built field by field, as before, so it never carries `graderModel`, `canDispute` or `misconceptions`.
- **Disagree reads "Mark it myself" for a `pending` result.** Re-grading `pending` results on the next online launch stays with #61.
- **Scoring.** met = 1, partial = 0.5, not-met = 0, weighted by points. The raw score is capped at 0.5 while any required criterion is not met. A criterion the grader leaves out counts as not met.
- **Self mode.** The learner presses **Mark against the model answer**, which locks the answer, shows the model answer and the rubric checklist. Check is enabled once every criterion is marked. The grade's grader is `self` and it is not disputable.
- **Rubric size 2..6 is checked in `validate`**, like teach-back's idea count, because the structured-output allow-list takes only `minItems` 0 or 1.
- **PLACEHOLDER: `wordRange` maximum of 1000 words.** The spec sets no cap on a free response; 1000 is a guess to keep generated ranges sane. Confirm or replace.
- **Word-count warning** appears only once something is typed, and never blocks submitting.
- `free_response` is in `LESSON_TYPES` only, not `EXPLAINER_TYPES` (`minDepth` 3).

## #28 narration packaging and encoding (2026-12-08)

The first two are the user's decisions on #28; the rest were taken while building part 2 (#113).

- **Piper ships as a resource directory run with `tokio::process`** (DEC-43), not as a Tauri sidecar. Only `tauri.release.conf.json` lists it, so `make check` works without `src-tauri/binaries/`.
- **libopus is linked statically from the source bundled with `audiopus_sys`** (DEC-44); audio is resampled to 24 kHz by hand-written linear interpolation.
- **The voice download's timeouts are PLACEHOLDERs:** 20 s to connect and 30 s between reads, with no limit on the whole request.
- **The build needs `autoconf`, `automake` and `libtool`, not `cmake`:** `audiopus` 0.2 builds libopus with autotools.
- **The Piper archive has no licence file,** so the fetch script also downloads espeak-ng's `COPYING` (GPL-3.0) from its 1.52.0 tag, pinned by sha256.
- **`encode_ogg_opus` takes the voice-rate PCM and resamples it itself,** because `OpusHead` records the voice's rate.
- **Pending narration rows are queued again at startup** (when `tts.autoNarrate` is on), unlike image rows, which are failed as `network`: narration works offline once its voice is downloaded (#114).
- **tokio also has the `macros` feature** (`join!`): Piper's input is written while its output is read.

## #77 Review screen (2026-12-09)

- **The session list is fixed when the screen opens.** A card rated Again is not shown again in the same session; it comes back in a later one, when `listReviewSession()` finds it due.
- **Space, 1–4 and S are the screen's own keys,** one listener in `Review.tsx`, not rows of `shortcuts.ts` (like the keys inside an activity). They skip typing targets and any modifier. Ctrl+R is the only new row (`open-review`).
- **After revealing, focus moves to the back of the card** (not a rating button), so a second Space cannot rate. After a rating or a suspend, focus goes to the next card's Show answer button.
- **A failed due count on Home hides the link** instead of showing an error; Review stays in the rail.

## #42a project plugin (2026-12-09)

- **A code deliverable is a plain monospace `<textarea>`** with an optional "Language" text input (user decision on #42). #37 (code lab) replaces it with the shared CodeMirror editor.
- **No self-grade checklist for projects.** The plugin has no `selfGrade`, so after Disagree `ActivityCard` shows its generic three-way choice.
- **Pending message:** "Couldn't reach the grader. Your project will be graded the next time Feynman starts online." The result is `pending` with `canDispute`, and `regradePending` re-grades it; there is no "Mark it myself" offer.
- **Scoring is uncapped:** `rubricScore` in `core/scoring.ts` is Σ(points × weight) / Σpoints; free response keeps its own 0.5 cap on top of it.
- **File deliverables are stubbed:** the grader request says "(file deliverables are not supported yet)", the View says "File upload is not available yet." and `canSubmit` ignores them, until #129.
- **The milestone checklist is React state only,** so it resets when the card remounts.
- `project` is in no depth's `allowedActivityTypes` until #130.
## #24 image work is detached from generation (#104, review round 1)

- Both job kinds that save a lesson with image requests (`Job::Whole`, `Job::CourseLesson`) call `spawn_images` in `gen/jit.rs` after the lesson's `Done`. It is an untracked task: it is not in `Generations`, so `cancel_generation` neither aborts it nor reports a finished lesson as failed, and the next lesson's pre-fetch does not wait for it.
- Cancelling a course therefore does not stop image lookups already started. Whether it should is a product decision for part 4.

## #21 depth-1 quick answers (2026-12-09)

1. **Depth 1 is the writer role at effort low, plain Markdown, no schema.** The prompt is `ai/prompts/quick.md`, filled with the word range of depth 1 from the manifest (50 to 250).
2. **No repair call and no `validate_lesson` round trip.** A depth-1 lesson is built by the backend, not parsed from model JSON, so there is nothing to repair. A word count outside 50–250 is an `info` log entry, never a failure.
3. **The diagram is rendered by `DiagramBlock`, through `LessonView`.** The first fence whose info string is `mermaid` is cut out of the text and saved as a `diagram` block after the single `text` block (`narrate: true`, caption empty). A second mermaid fence and fences of other languages stay in the text.
4. **Failures:** a refusal fails like depths 2 and 3; `max_tokens` fails with "the answer was cut off"; an empty answer fails with "the answer was empty". A failed course shows "Feynman couldn't generate this: <reason>" in place of any partial text.
5. **The title is the trimmed query and the summary its first 100 words of text,** so the course gets its title and `ready` status from `save_lesson` as at depths 2 and 3. No activities and no review cards are created.
6. **Streamed text is the whole text so far** (`gen://quick-text`, `{ courseId, text }`) so a late subscriber or a dropped event never leaves a gap. All of them arrive before the `done` progress event.
7. **The quick answer runs as a `Job::Quick` in `Generations`,** so `cancel_generation` stops it like any other generation.
8. **Go deeper has four buttons (depths 2 to 5), disabled with "(coming later)" when not in `GENERATABLE_DEPTHS` (`[1, 2, 3]`)** and starts the same query at that depth with no cost dialog (#22 owns the dialog for Go deeper). A depth-1 course opened at `/course/:id` is not redirected.
## #42b project drafts (2026-12-09)

- The issue named the migration `003_activity_drafts.sql`, but `003_progress_views.sql` already exists, so the table is created by `004_activity_drafts.sql`. The spec's SQL block lists it as 004 (003 is noted there as the Progress views).
- Drafts are deleted only in Rust, inside `save_attempt`'s transaction (also for a `pending` attempt); the front end has no delete command.
- `ActivityCard` restores a draft only if it parses with the plugin's `responseSchema`; the reader passes no draft to a retaken assessment card (`take.take > 0`).
## #42c project files (2026-12-09)

- The issue named the migration `004_media_file_kind.sql`, but `004_activity_drafts.sql` exists, so the `media` rebuild is `005_media_file_kind.sql`.
- PLACEHOLDER: the spec sets no attachment size limit, so `MAX_ATTACHMENT_BYTES` is 100 MB (`media/commands.rs`). Larger files are refused before anything is read or written.
- "200 KB" for text sent to the grader is 200 × 1024 = 204,800 bytes; a larger or non-UTF-8 file is listed by name only.
- The dialog opens inside `attach_project_file` (Rust), which takes only an `activity_id`; no path crosses IPC and `capabilities/main.json` is unchanged. The command waits on the dialog callback through a `tokio::sync::oneshot` channel instead of `blocking_pick_file`.
- File rows have `lesson_id NULL`, so `list_for_lesson` never returns them; they go with the course by cascade. A replaced file's bytes stay on disk (out of scope).
- `buildRequest` in `project/grade.ts` is now async (it reads file text); a deliverable with no file is written as "(no file attached)".

## #115 narration bar

- **Playback starts at the first narration row, or where it was paused,** not at the block focused with J/K. "From the current block" is read as "from where reading stopped".
- **Space is enabled only while at least one narration row is not `failed`.** `useShortcut` calls `preventDefault()` before the handler runs, so a no-op handler would otherwise remove Space's page scroll in lessons with nothing to narrate.
- **`useShortcut` skips events already `defaultPrevented`, and Space on an activation target** (`isActivationTarget`). Flashcards Flip and ordering lift/drop keep Space; a focused button is clicked once.
- **"Reading block i of n" counts narration rows,** not all lesson blocks. When paused part-way it keeps that text.
- **Version bump, `make deb` and the manual `.deb` and offline checks are outstanding, waiting on the owner.** Do not bump on this branch: `scripts/bump-version.sh` makes its own commit, and #105 (4e47f50) already bumps to 0.2.0. Run it on main after merge. Outstanding: .deb under 80 MB; `dpkg -c` lists executable `usr/lib/feynman/piper/piper` and no `.onnx`; after install a new depth-2 lesson's narration becomes ready unaided; offline, narration plays, highlight follows and Space toggles; one file ≤ 0.3 MB/min; Ogg Opus plays from a blob URL in WebKitGTK, and `play()` is allowed after `await readMedia`. Then set ISSUE-028 to `done` (it stays `todo` until then).

## #26 generated images

- PLACEHOLDER: `IMAGE_USD_PER_IMAGE` is $0.08 (`ai/pricing.rs`) for every image model. The model is user-configured and the spec names no price; each generated image writes one `cost_events` row (provider `imagegen`, purpose `image`, units 1, zero tokens).
- PLACEHOLDER: the OpenAI Images client times out after 120 s (generation is slower than the 20 s search timeout).
- Generation runs only when the search worked and found nothing (`NoMatch`), the request is `illustrative` with `allowGenerated: true`, and `media.imageModel` is non-blank. A search or grader error stays a retryable `network` failure and never reaches the image API.
- No image key stored (`Ok(None)`) keeps `no_match`, so the "No suitable licensed image found" placeholder shows. An API failure or a response that is not png/jpeg/gif/webp is `network`, so Retry is offered; Retry on a `no_match` row searches again and may generate (and pay for) another image.
- Generated rows have `source = "imagegen"` and no licence, attribution or remote URL; `ImageBlock` shows only "AI-generated illustration" for them.
- Out of scope, as the issue says: images in `estimate_cost` and the expensive-generation confirmation.
- Not verified: a real OpenAI call (needs a key). The version bump and `make deb` are left for after merge, as in #115.
## #42d project placement (2026-12-09)

- The project goes in the **last lesson of the last module**, not in any lesson of the last module: only that lesson is known to come after everything the course teaches.
- Only depth 5 allows `project`; depths 2 to 4 have no such type in their schemas. `jit.rs` marks a lesson final only for depth 5, from the saved plan's module and lesson counts.
- A Rust check (`project_issues`) enforces it on top of the schema: exactly one inline `project` in the final lesson (error at `/blocks`), none in other lessons (error at that activity's `/type`) and none inside an assessment. The usual repair, drop and keep rules apply, so a final lesson that still has no project after one repair is kept and the error logged.
- The planner is told not to list `project` in `plannedActivityTypes`; a plan that does is still accepted by `check_plan`. A depth-5 plan without `project.brief` stays accepted (#18); the final lesson then gets its project from the course objectives.
- Lessons already written keep their content; only lessons generated after this change get a project.

## #135 reading time (2026-12-09)

- PLACEHOLDER: `TICK_MS` is 1 s (how often the reader's clock adds time).
- PLACEHOLDER: `MAX_TICK_MS` is 5 s (the most one tick may add, so a suspended machine or throttled timer adds no large jump).
- PLACEHOLDER: `FLUSH_MS` is 30 s (how often unsaved reading time is sent to the backend).
- Closing the app may lose up to the last 30 s of unsaved reading time.

## #31b remedial limits (2026-12-09)

- A remedial lesson is read with the depth-3 schema in every course (`readLesson` picks it from `lesson.kind`), so a remedial lesson can only hold depth-3 activity types (no `project` in a depth-5 course). The depth-3 and depth-4 schemas are the same; only depth 5 differs.
- Its limits are `REMEDIAL_LEVEL` (depth 3 with 3–5 inline activities, no assessment, 600–1,200 words, 0–1 worked examples, no lab, no video), passed to `checkLesson` as an optional `level`. The webview applies it when the `gen://validate` payload has `profile: "remedial"`; without `profile` the depth's limits apply. Messages still say "Depth 3 needs …".
- Depth 4 now has `adaptive: true`, matching the spec's "depth 4–5" and depth 5's row. Only #150 reads it. spec.md's depth table row 4 and DEC-49 say so.
- The remedial prompt states the lab and worked-example limits in its own words (#185), because the activity guides it includes are depth 3's and allow one lab.

## #37 code lab

### #156 shared code editor (2026-12-09)

- **Escape uses CodeMirror's tab-focus mode** (`EditorView.setTabFocusMode`), through our own `Escape` binding: CodeMirror's built-in one lasts only 2 s and is skipped when Escape collapses a selection. Ours lasts until a key other than Tab is pressed or the editor loses focus.
- `@lezer/highlight` is a direct dependency, for highlight colours from the theme tokens (DEC-50).
- Only `Mod-Enter` is removed from CodeMirror's default keymap. `Ctrl+[` and `Ctrl+]` indent inside the editor, so the reader's previous/next lesson shortcuts do not fire from there.

### #163 code_lab core (2026-12-10)

- **PLACEHOLDER: a starter or reference file is at most 20,000 characters** (`MAX_FILE_CHARS`). The spec gives no limit; this matches the simulation lab's cap on `moduleSource`.
- **PLACEHOLDER: the style rubric's two criteria are worth 1 point each.** The grader call needs a rubric, but only its `overallFeedback` is used.
- **The 1..5 files and 2..10 tests are checked in `validateCodeLab`, not the Zod schema**, because the structured-output allow-list only takes `minItems` 0 or 1.
- **No .deb rebuild or version bump.** The plugin is not registered, so nothing a user sees changed.

### #164 code_lab View (2026-12-10)

- **The reference solution is shown once an attempt has `rawScore` ≥ 0.999, or after 3 graded attempts** (spec: "never shown until after a passing attempt or 3 failed attempts"). `rawScore`, not `score`, so the hint penalty cannot hide it after a passing answer. A retaken card starts with no history, so it is hidden again.
- **No .deb rebuild or version bump.** The View cannot be reached until #37 registers the plugin.

### #37 registration and depth limits (2026-12-11)

- **PLACEHOLDER: the webview has 120 s to answer `gen://validate`** (was 30 s, #6). The spec gives no figure. A Python lab's pre-save check is two test batches of up to 10 s each, plus up to 15 s start-up for each, and a lesson holds at most one lab.
- **`checkLesson` enforces `labs`**, counting `code_lab` and `simulation_lab` activities, inline and in assessments. Like the other count errors it is reported at `/blocks`, so it gets the repair call and, if still over, the lesson is kept and the error logged.
- **The code-lab guide also states the one-lab limit**, because no prompt template does, and without it the model would only learn of it from the repair call.

## #160 Pyodide Python runtime (2026-12-10)

- **Lab timeouts exclude runtime start-up** (DEC-51; the issue calls it DEC-50, which #156 had already taken).
- Every Python run boots a fresh Worker; booting one ahead of time is part 3 of #36.
- `make lab-security` waits 180 s for the self-test's report instead of 60 s, because each Python case boots Pyodide.

## Lesson schemas the API accepts (2026-12-10)

- **Activities are sent as JSON strings.** Every lesson schema (depths 2 to 5) was rejected live with HTTP 400 "The compiled grammar is too large" on Haiku, Sonnet and Opus 5.5; probes showed the union of activity types alone is enough to trip it, while each activity schema alone passes. The user chose this option (a looser request schema, checked locally) over generating each activity in a second call.
- **A flattened activity object was ruled out**: the API refuses more than a few dozen optional properties ("too many optional parameters"), and `additionalProperties` must be `false`, so an open object is refused too.
- **`serde_json` keeps key order.** Found in the live check of this fix: sorted keys put `activity`, `caption` and `answer` before `kind`, so no lesson could contain an activity, diagram or worked example.
- **The size guard is 4,000 compact bytes** (`the_request_schema_has_activities_as_strings_and_fits_the_api`): accepted at about 3,200, rejected at 5,418. It is a tripwire, not the API's real limit.

## Charts in lessons (2026-12-10)

- **Hand-drawn SVG, no chart library.** Bar, line and scatter cover the lesson cases (comparisons, change over time, relationships); a library such as Recharts or Chart.js would add a dependency and canvas output that jsdom cannot test. Pie and area were left out: pies compare poorly, and area adds nothing a line does not at 1–4 series.
- **The chart is a JSON string in the request**, like an activity, which keeps `lesson.request.json` at about 3.3 KB, under the 4,000-byte tripwire; its fields are stated in the prompt from the manifest.
- **Series colours** are the first four slots of the dataviz default categorical palette, light and dark. The check passes CVD separation in both themes; in light, slots 2–4 are under 3:1 on the white surface, so every chart has a legend or end labels and a table of its numbers.
- **Live check**: a depth-2 lesson on world population produced a line and a bar chart, a depth-3 lesson on running speed two bar charts and a line; both passed the app's validation unchanged.

## Drawn illustrations (2026-12-10)

- **SVG through `<img>`, not inline.** Inline SVG would need a sanitiser (DOMPurify, a new direct dependency) and could still reach the page's styles; an `<img>` data URL runs no scripts and loads nothing, so the checks in `svg.ts` are for drawing quality and a clean repair loop, not the only safety line. The cost: the drawing cannot use the theme's CSS variables, so it sits on a fixed light "paper" card in dark mode too.
- **Rejected: AI image generation for these.** The image model draws text badly and cannot be told "label the cornea"; SVG gets exact labels and costs only output tokens.
- **A fixed arrow marker in the prompt.** In the first live check the model's own markers scaled with the stroke and pointed the wrong way; with the given marker, arrows came out right.
- **Request schema** grew to 3,618 bytes, still under the 4,000-byte tripwire; the live lessons (depth 2 on the eye, depth 3 on levers) were accepted and drew 1 and 2 illustrations.

## Animations (2026-12-10)

- **Stepped SVG with SMIL, not a video or a JS animation runtime.** Steps give the learner control (Previous/Next) and work as stills; SMIL adds motion inside each step with no script, so the drawing still goes through an `<img>`. Checked live in WebKitGTK 4.1, the Linux webview: SMIL inside an `<img>` data URL runs (a snapshot at 0.9 s showed the piston and crank mid-move, at 4 s at their end positions). It replaces the earlier idea of interactive lab-sandbox animations, which would need generated code.
- **Never autoplays**; reduced motion removes the SMIL and keeps the steps.
- **The prompt must ask for motion.** With "a step may move", both live lessons drew still steps only; with "in every step, animate what changes", the engine and heart lessons had 4–13 SMIL elements per step.
- **Request schema is 3,974 bytes**, 26 under the 4,000-byte tripwire (the SVG description was shortened to fit). The live requests at this size were accepted. The next block kind will need a live probe and a reasoned raise of the tripwire, or another field moved into a JSON string.

