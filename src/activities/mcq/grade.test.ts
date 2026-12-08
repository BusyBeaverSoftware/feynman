import { describe, expect, it } from "vitest";
import type { Outcome } from "../core/types";
import validFixture from "./fixtures/mcq.json";
import { gradeMcq } from "./grade";
import { mcqContentSchema, type McqContent } from "./schema";

// Correct: red, green, blue. Wrong: yellow.
const multiple = mcqContentSchema.parse(validFixture);
const single: McqContent = {
  ...multiple,
  multipleCorrect: false,
  options: multiple.options.map((option) => ({ ...option, correct: option.key === "red" })),
};

describe("gradeMcq", () => {
  it.each<[string[], number, Outcome]>([
    [["red"], 1, "correct"],
    [["green"], 0, "incorrect"],
    [["red", "green"], 0, "incorrect"],
    [["unknown"], 0, "incorrect"],
    [["red", "unknown"], 0, "incorrect"],
    [[], 0, "incorrect"],
  ])("grades the single-answer selection %j as %d", (selected, expected, outcome) => {
    expect(gradeMcq(single, { selected }, 0)).toMatchObject({ rawScore: expected, score: expected, outcome });
  });

  it.each<[string[], number, Outcome]>([
    [["red", "green", "blue"], 1, "correct"],
    [["red", "green"], 2 / 3, "partial"],
    [["red", "green", "blue", "yellow"], 2 / 3, "partial"],
    [["red", "yellow"], 0, "incorrect"],
    [["yellow"], 0, "incorrect"], // never below 0
    [["red", "green", "unknown"], 1 / 3, "partial"],
    [["red", "red", "red"], 1 / 3, "partial"],
    [[], 0, "incorrect"],
  ])("grades the multiple-answer selection %j as %d", (selected, expected, outcome) => {
    const result = gradeMcq(multiple, { selected }, 0);
    expect(result.rawScore).toBeCloseTo(expected);
    expect(result.score).toBeCloseTo(expected);
    expect(result.outcome).toBe(outcome);
  });

  it.each<[number, number, Outcome]>([
    [1, 0.85, "partial"],
    [2, 0.7, "partial"],
    [4, 0.5, "partial"],
  ])("applies the penalty for %i hints", (hints, score, outcome) => {
    const result = gradeMcq(single, { selected: ["red"] }, hints);
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(score);
    expect(result.outcome).toBe(outcome);
  });

  it("gives each selected option's rationale and seeds one review card", () => {
    const result = gradeMcq(multiple, { selected: ["yellow", "red", "unknown"] }, 0);
    expect(result.feedback).toBe(
      "Red — Screens emit red light directly.\nYellow — Yellow light is a mix of red and green.",
    );
    expect(result.reviewSeeds).toEqual([{ itemKey: multiple.key, front: multiple.prompt, back: "Red\nGreen\nBlue" }]);
    expect(result.grader).toBe("deterministic");
  });
});
