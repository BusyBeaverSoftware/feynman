import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// An outcome is an SVG icon plus a word (OutcomeMark), never a ✓ ✗ ◐ character: Linux fonts may lack them.
const ACTIVITIES = join(__dirname, "..");
const GLYPHS = /[✓✗◐]/u;
// The lab's checklist marker for finished tasks is aria-hidden decoration, not a graded outcome.
const ALLOWED = new Set(["simulation_lab"]);

describe("activity views", () => {
  const views = readdirSync(ACTIVITIES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !ALLOWED.has(entry.name))
    .map((entry) => join(ACTIVITIES, entry.name, "View.tsx"))
    .filter((file) => {
      try {
        readFileSync(file);
        return true;
      } catch {
        return false;
      }
    });

  it("finds the views to scan", () => {
    expect(views.length).toBeGreaterThanOrEqual(5);
  });

  it.each(views)("draws no outcome glyph in %s", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(GLYPHS);
  });
});
