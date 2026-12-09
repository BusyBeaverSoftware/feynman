import { describe, expect, it } from "vitest";
import type { ObjectiveMastery } from "../ipc/types";
import { weakObjectives, type SuggestOptions } from "./suggest";

const row = (objectiveKey: string, mastery: number, evidenceCount = 2): ObjectiveMastery => ({
  courseId: "c",
  objectiveKey,
  mastery,
  evidenceCount,
  updatedAt: "",
});
const options = (extra: Partial<SuggestOptions> = {}): SuggestOptions => ({
  assessmentObjectiveKeys: [],
  helpRequested: false,
  texts: new Map(),
  ...extra,
});
const keys = (list: { key: string }[]) => list.map(({ key }) => key);

describe("weakObjectives", () => {
  it("lists a mastery below 0.6 and not one at 0.6", () => {
    expect(keys(weakObjectives([row("a", 0.59), row("b", 0.6), row("c", 0.9)], [], options()))).toEqual(["a"]);
  });

  it("needs two pieces of evidence", () => {
    expect(keys(weakObjectives([row("a", 0.1, 1), row("b", 0.1, 2)], [], options()))).toEqual(["b"]);
  });

  it("hides a dismissed objective whose mastery is unchanged and shows it once it changed", () => {
    const dismissals = [{ objectiveKey: "a", mastery: 0.3 }];
    expect(weakObjectives([row("a", 0.3)], dismissals, options())).toEqual([]);
    expect(keys(weakObjectives([row("a", 0.32)], dismissals, options()))).toEqual(["a"]);
  });

  it("falls back to the assessment's own weak objectives when help is requested and the list is empty", () => {
    const rows = [row("a", 0.4, 1), row("b", 0.4, 1), row("c", 0.8, 1)];
    const own = { assessmentObjectiveKeys: ["a", "c"] };
    expect(keys(weakObjectives(rows, [], options({ ...own, helpRequested: true })))).toEqual(["a"]);
    expect(weakObjectives(rows, [], options(own))).toEqual([]);
  });

  it("does not use the fallback when the course already has weak objectives", () => {
    const rows = [row("a", 0.4), row("b", 0.4, 1)];
    expect(keys(weakObjectives(rows, [], options({ assessmentObjectiveKeys: ["b"], helpRequested: true })))).toEqual([
      "a",
    ]);
  });

  it("keeps a dismissal in force in the fallback", () => {
    const rows = [row("a", 0.4, 1)];
    const dismissals = [{ objectiveKey: "a", mastery: 0.4 }];
    expect(weakObjectives(rows, dismissals, options({ assessmentObjectiveKeys: ["a"], helpRequested: true }))).toEqual(
      [],
    );
  });

  it("names an objective by its text, and by its key when no text is known", () => {
    const [first, second] = weakObjectives(
      [row("a", 0.1), row("b", 0.1)],
      [],
      options({ texts: new Map([["a", "Alpha"]]) }),
    );
    expect(first?.text).toBe("Alpha");
    expect(second?.text).toBe("b");
  });
});
