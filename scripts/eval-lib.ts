// Pure helpers of the teaching-quality eval (`npm run eval`, DEC-02).
import MarkdownIt from "markdown-it";

/** One `<id>.json` of a run, as src-tauri/examples/eval.rs writes it. */
export type EvalEntry = { id: string; category: string; query: string } & (
  { outcome: "ready"; lesson: EvalLesson } | { outcome: "failed" | "error"; reason: string }
);

/** What the page reads of a lesson; the generator has already checked it against its JSON Schema. */
export interface EvalLesson {
  title: string;
  summary: string;
  objectives: { text: string }[];
  blocks: { kind: string; markdown?: string }[];
}

export type Ratings = Record<string, number>;

export type ParsedRatings = { ok: true; ratings: Ratings } | { ok: false; error: string };

/** How many ratings of 4 or 5 a run of 10 needs to pass (DEC-02). */
const PASSING_HIGH_RATINGS = 8;

/** The run folder's name: the UTC time as `YYYYMMDDTHHMMSSZ`. */
export function runDirName(date: Date): string {
  return date.toISOString().replace(/[-:]|\.\d{3}/g, "");
}

/** The posted ratings: a JSON object holding a whole number from 1 to 5 for every id. */
export function parseRatings(body: string, ids: readonly string[]): ParsedRatings {
  let posted: unknown;
  try {
    posted = JSON.parse(body);
  } catch {
    return { ok: false, error: "the ratings are not JSON" };
  }
  if (typeof posted !== "object" || posted === null) return { ok: false, error: "the ratings are not an object" };

  const values = new Map<string, unknown>(Object.entries(posted));
  const ratings: Ratings = {};
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const id of ids) {
    const value = values.get(id);
    if (value === undefined) missing.push(id);
    else if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5) ratings[id] = value;
    else invalid.push(id);
  }

  const problems = [
    ...(missing.length > 0 ? [`missing ratings: ${missing.join(", ")}`] : []),
    ...(invalid.length > 0 ? [`ratings that are not 1 to 5: ${invalid.join(", ")}`] : []),
  ];
  return problems.length > 0 ? { ok: false, error: problems.join("; ") } : { ok: true, ratings };
}

export function verdict(ratings: Ratings): { pass: boolean; high: number; total: number } {
  const values = Object.values(ratings);
  const high = values.filter((rating) => rating >= 4).length;
  return { pass: high >= PASSING_HIGH_RATINGS, high, total: values.length };
}

// As in src/lesson/Markdown.tsx, so the rater sees what the app would show.
const md = new MarkdownIt("default", { html: false, linkify: false, typographer: false });
md.disable(["image"]);
md.renderer.rules.link_open = () => "";
md.renderer.rules.link_close = () => "";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

function renderBlock(block: EvalLesson["blocks"][number]): string {
  if (block.kind === "text") return md.render(block.markdown ?? "");
  const json = escapeHtml(JSON.stringify(block, null, 2));
  return `<details><summary>${escapeHtml(block.kind)} block</summary><pre>${json}</pre></details>`;
}

function renderLesson(lesson: EvalLesson): string {
  const objectives = lesson.objectives.map((objective) => `<li>${escapeHtml(objective.text)}</li>`).join("");
  return [
    `<h3>${escapeHtml(lesson.title)}</h3>`,
    `<p>${escapeHtml(lesson.summary)}</p>`,
    `<ul>${objectives}</ul>`,
    ...lesson.blocks.map(renderBlock),
  ].join("\n");
}

function renderEntry(entry: EvalEntry): string {
  const id = escapeHtml(entry.id);
  const body =
    entry.outcome === "ready" ? renderLesson(entry.lesson) : `<p class="reason">${escapeHtml(entry.reason)}</p>`;
  const radios = [1, 2, 3, 4, 5]
    .map((n) => `<label><input type="radio" name="${id}" value="${String(n)}"> ${String(n)}</label>`)
    .join(" ");
  return `<section>
<h2>${id}</h2>
<p><strong>${escapeHtml(entry.query)}</strong> (${entry.outcome})</p>
${body}
<fieldset><legend>Rating for ${id} (5 is best)</legend>${radios}</fieldset>
</section>`;
}

export function renderPage(entries: readonly EvalEntry[]): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Feynman teaching-quality eval</title>
<style>
body { max-width: 48rem; margin: 2rem auto; padding: 0 1rem; font-family: system-ui, sans-serif; line-height: 1.5; }
section { border-top: 2px solid; margin-top: 2rem; }
pre { white-space: pre-wrap; }
fieldset label { margin-right: 1rem; }
</style>
</head>
<body>
<h1>Feynman teaching-quality eval</h1>
<form>
${entries.map(renderEntry).join("\n")}
<p><button type="submit">Save ratings</button></p>
<p role="status" id="status"></p>
</form>
<script>
document.querySelector("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = document.getElementById("status");
  const ratings = {};
  for (const [id, value] of new FormData(event.target)) ratings[id] = Number(value);
  try {
    const response = await fetch("/ratings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ratings),
    });
    status.textContent = await response.text();
  } catch (error) {
    status.textContent = "Not saved: " + error.message;
  }
});
</script>
</body>
</html>
`;
}
