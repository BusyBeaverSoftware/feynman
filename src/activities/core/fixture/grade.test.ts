import { describe, expect, it } from "vitest";
import { fixtureContent } from "../testFixturePlugin";
import { gradeFixture } from "./grade";

describe("gradeFixture", () => {
  it.each([
    ["an exact match", "Paris", 0, 1, 1, "correct"],
    ["a match with surrounding space", "  Paris \n", 0, 1, 1, "correct"],
    ["a match after two hints", "Paris", 2, 1, 0.7, "partial"],
    ["a wrong answer", "Lyon", 0, 0, 0, "incorrect"],
  ])("grades %s", (_name, text, hintsUsed, rawScore, score, outcome) => {
    expect(gradeFixture(fixtureContent, { text }, hintsUsed)).toMatchObject({
      rawScore,
      score,
      outcome,
      grader: "deterministic",
      reviewSeeds: [],
    });
  });
});
