import { describe, expect, it } from "vitest";
import { applyHintPenalty, lcsRatio, outcomeFor, rubricScore } from "./scoring";

describe("applyHintPenalty", () => {
  it.each([
    [1, 0, 1],
    [1, 2, 0.7],
    [1, 5, 0.5],
    [0.5, 2, 0.35],
    [0, 3, 0],
  ])("scores %d with %d hints as %d", (rawScore, hintsUsed, score) => {
    expect(applyHintPenalty(rawScore, hintsUsed)).toBeCloseTo(score, 10);
  });
});

describe("outcomeFor", () => {
  it.each([
    [1, 1, "correct"],
    [1, 0.999, "correct"],
    [1, 0.998, "partial"],
    [1, 0.7, "partial"],
    [0.5, 0.5, "partial"],
    [0, 0, "incorrect"],
  ])("maps rawScore %d and score %d to %s", (rawScore, score, outcome) => {
    expect(outcomeFor(rawScore, score)).toBe(outcome);
  });
});

describe("lcsRatio", () => {
  const ten = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];

  it("returns 0.9 for a ten-item order with one item misplaced", () => {
    expect(lcsRatio(ten, ["b", "c", "d", "e", "f", "g", "a", "h", "i", "j"])).toBe(0.9);
  });

  it.each([
    ["an identical order", ten, ten, 1],
    ["a reversed order", ten, [...ten].reverse(), 0.1],
    ["nothing in common", ["a", "b"], ["c", "d"], 0],
    ["a shorter answer", ["a", "b", "c", "d"], ["b", "d"], 0.5],
    ["an empty answer", ["a"], [], 0],
    ["two empty orders", [], [], 1],
    ["an answer when none is expected", [], ["a"], 0],
  ])("handles %s", (_name, expected, actual, ratio) => {
    expect(lcsRatio(expected, actual)).toBe(ratio);
  });
});

describe("rubricScore", () => {
  const rubric = [
    { key: "a", points: 3 },
    { key: "b", points: 1 },
  ];
  it("weights met, partial and not met by points", () => {
    expect(rubricScore(rubric, { a: "met", b: "met" })).toBe(1);
    expect(rubricScore(rubric, { a: "partial", b: "met" })).toBeCloseTo(2.5 / 4);
  });
  it("counts a missing level as not met", () => {
    expect(rubricScore(rubric, { a: "met" })).toBeCloseTo(3 / 4);
    expect(rubricScore(rubric, {})).toBe(0);
  });
});
