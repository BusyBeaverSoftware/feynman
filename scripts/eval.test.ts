// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ratingServer } from "./eval";
import { parseRatings, renderPage, runDirName, verdict, type EvalEntry, type Ratings } from "./eval-lib";

const IDS = Array.from({ length: 10 }, (_, index) => `q-${String(index + 1)}`);

/** Ratings for the ten ids, of which the first `high` are 4 or 5 and the rest 3. */
function ratings(high: number): Ratings {
  return Object.fromEntries(IDS.map((id, index) => [id, index < high ? 4 + (index % 2) : 3]));
}

const READY: EvalEntry = {
  id: "q-1",
  category: "science",
  query: "What is <b>light</b>?",
  outcome: "ready",
  lesson: {
    title: "Light & colour",
    summary: "A <script>alert(1)</script> summary.",
    objectives: [{ text: "Explain <i>light</i>." }],
    blocks: [
      {
        kind: "text",
        markdown: "## Waves\n\n**Bold** <img src=x> ![pic](https://example.invalid/a.png) [a link](https://a.invalid)",
      },
      { kind: "callout", markdown: "<em>careful</em>" },
    ],
  },
};

const FAILED: EvalEntry = {
  id: "q-2",
  category: "science",
  query: "Why?",
  outcome: "error",
  reason: "the model refused the request: <none>",
};

describe("runDirName", () => {
  it("is the UTC time without punctuation or milliseconds", () => {
    expect(runDirName(new Date("2026-12-08T23:04:09.123+01:00"))).toBe("20261208T220409Z");
  });
});

describe("parseRatings", () => {
  it("accepts a 1 to 5 rating for every id and drops other keys", () => {
    const posted = { ...ratings(8), "q-1": 1, "q-2": 5, other: 3 };

    const parsed = parseRatings(JSON.stringify(posted), IDS);

    expect(parsed).toEqual({ ok: true, ratings: { ...ratings(8), "q-1": 1, "q-2": 5 } });
  });

  it("lists the missing and the out-of-range ids", () => {
    const posted = { ...ratings(8), "q-1": undefined, "q-2": 0, "q-3": 6, "q-4": 4.5, "q-5": "4", "q-6": null };

    expect(parseRatings(JSON.stringify(posted), IDS)).toEqual({
      ok: false,
      error: "missing ratings: q-1; ratings that are not 1 to 5: q-2, q-3, q-4, q-5, q-6",
    });
  });

  it.each(["", "{", "null", "4"])("rejects the body %j", (body) => {
    expect(parseRatings(body, IDS).ok).toBe(false);
  });
});

describe("verdict", () => {
  it("passes with 8 of 10 rated 4 or 5", () => {
    expect(verdict(ratings(8))).toEqual({ pass: true, high: 8, total: 10 });
  });

  it("fails with 7", () => {
    expect(verdict(ratings(7))).toEqual({ pass: false, high: 7, total: 10 });
  });
});

describe("renderPage", () => {
  const html = renderPage([READY, FAILED]);

  it("renders text blocks as the app's Markdown and everything else escaped", () => {
    expect(html).toContain("<h2>Waves</h2>");
    expect(html).toContain("<strong>Bold</strong>");
    for (const raw of ["<script>alert", "<img", "<a ", "<em>careful", "<b>light", "<i>light", "<none>"]) {
      expect(html).not.toContain(raw);
    }
    expect(html).toContain("Light &amp; colour");
    expect(html).toContain("<details><summary>callout block</summary><pre>{");
    expect(html).toContain("the model refused the request: &lt;none&gt;");
  });

  it("gives every query a labelled group of five radios", () => {
    for (const id of ["q-1", "q-2"]) {
      expect(html).toContain(`<fieldset><legend>Rating for ${id} (5 is best)</legend>`);
      expect(html.split(`<input type="radio" name="${id}"`)).toHaveLength(6);
    }
  });

  it("posts the chosen ratings as numbers to /ratings and shows the answer", async () => {
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
    const status = { textContent: "" };
    let submit: (event: unknown) => Promise<void> = () => Promise.reject(new Error("no submit listener"));
    const fetchStub = vi.fn().mockResolvedValue({ text: () => Promise.resolve("Saved.") });
    class FormDataStub {
      *[Symbol.iterator]() {
        yield ["q-1", "4"];
        yield ["q-2", "2"];
      }
    }
    runInNewContext(script, {
      document: {
        querySelector: () => ({ addEventListener: (_: string, listener: typeof submit) => (submit = listener) }),
        getElementById: () => status,
      },
      FormData: FormDataStub,
      fetch: fetchStub,
    });

    await submit({ preventDefault: () => undefined });

    expect(fetchStub).toHaveBeenCalledWith("/ratings", expect.objectContaining({ body: '{"q-1":4,"q-2":2}' }));
    expect(status.textContent).toBe("Saved.");
  });
});

describe("ratingServer", () => {
  let dir: string;
  let server: Server;
  let url: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "feynman-eval-"));
    for (const id of IDS) writeFileSync(join(dir, `${id}.json`), JSON.stringify({ ...FAILED, id }));
    writeFileSync(join(dir, "run.json"), JSON.stringify({ usd: 2.971 }));
    server = ratingServer(dir, IDS);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    url = `http://127.0.0.1:${String(address.port)}`;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const post = (body: unknown) => fetch(`${url}/ratings`, { method: "POST", body: JSON.stringify(body) });

  it("serves the page and refuses incomplete ratings without writing them", async () => {
    const page = await fetch(url);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Rating for q-10");

    const refused = await post({ ...ratings(8), "q-10": 9 });

    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("q-10");
    expect(existsSync(join(dir, "ratings.json"))).toBe(false);
    expect(server.listening).toBe(true);
  });

  it("writes the ratings, prints the verdict and the cost, and closes", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const closed = new Promise((resolve) => server.once("close", resolve));

    const saved = await post(ratings(7));

    expect(saved.status).toBe(200);
    await closed;
    const written = JSON.parse(readFileSync(join(dir, "ratings.json"), "utf8")) as Record<string, unknown>;
    expect(written.ratings).toEqual(ratings(7));
    expect(written.ratedAt).toEqual(expect.any(String));
    expect(log.mock.calls).toEqual([["Verdict: FAIL (7 of 10 rated 4 or 5)"], ["Total API cost: $2.97"]]);
  });
});
