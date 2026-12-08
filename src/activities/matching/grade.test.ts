import { describe, expect, it } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { matchingPlugin } from ".";
import validFixture from "./fixtures/matching.json";
import { gradeMatching } from "./grade";
import { matchingContentSchema } from "./schema";

const content = matchingContentSchema.parse(validFixture);
const allRight = { newton: "force", joule: "energy", watt: "power" };

describe("gradeMatching", () => {
  it("scores every pair right as correct", () => {
    expect(gradeMatching(content, { matches: allRight }, 0)).toMatchObject({
      rawScore: 1,
      score: 1,
      outcome: "correct",
      feedback: "3 of 3 matched.",
      grader: "deterministic",
      items: [
        { itemKey: "newton", score: 1, correct: true },
        { itemKey: "joule", score: 1, correct: true },
        { itemKey: "watt", score: 1, correct: true },
      ],
    });
  });

  it("scores the share of left items matched correctly", () => {
    const result = gradeMatching(content, { matches: { newton: "force", joule: "pressure", watt: null } }, 0);
    expect(result).toMatchObject({ rawScore: 1 / 3, outcome: "partial", feedback: "1 of 3 matched." });
    expect(result.items?.map((item) => item.correct)).toEqual([true, false, false]);
  });

  it("scores distractors and missing matches as wrong", () => {
    expect(gradeMatching(content, { matches: { newton: "pressure" } }, 0)).toMatchObject({
      rawScore: 0,
      outcome: "incorrect",
      feedback: "0 of 3 matched.",
    });
  });

  it("applies the hint penalty", () => {
    expect(gradeMatching(content, { matches: allRight }, 1)).toMatchObject({
      rawScore: 1,
      score: 0.85,
      outcome: "partial",
    });
  });

  it("seeds one review card per pair, whatever the response", () => {
    expect(gradeMatching(content, { matches: {} }, 0).reviewSeeds).toEqual([
      { itemKey: "newton", front: "Newton", back: "Force" },
      { itemKey: "joule", front: "Joule", back: "Energy" },
      { itemKey: "watt", front: "Watt", back: "Power" },
    ]);
  });

  it("does not fail on a left item without a pair", () => {
    const result = gradeMatching({ ...content, pairs: content.pairs.slice(0, 2) }, { matches: allRight }, 0);
    expect(result.items?.map((item) => item.correct)).toEqual([true, true, false]);
    expect(result.reviewSeeds[2]).toEqual({ itemKey: "watt", front: "Watt", back: "" });
  });
});

describe("matchingPlugin", () => {
  it("starts unmatched and can be submitted from the first match", async () => {
    const initial = matchingPlugin.initialResponse(content);
    expect(initial).toEqual({ matches: { newton: null, joule: null, watt: null } });
    expect(matchingPlugin.canSubmit(content, initial)).toBe(false);

    const one = { matches: { ...initial.matches, joule: "energy" } };
    expect(matchingPlugin.canSubmit(content, one)).toBe(true);
    const context = {
      aiGrade: () => Promise.reject(new Error("no AI in tests")),
      labs: stubLabHost,
      online: false,
    };
    await expect(matchingPlugin.grade(content, one, 0, context)).resolves.toEqual(gradeMatching(content, one, 0));
  });
});
