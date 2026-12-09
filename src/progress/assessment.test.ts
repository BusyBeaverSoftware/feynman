import { describe, expect, it } from "vitest";
import { assessmentScore, passed } from "./assessment";

describe("assessmentScore", () => {
  it("weighs each score by the item's points", () => {
    expect(
      assessmentScore([
        { points: 2, score: 1 },
        { points: 3, score: 0.5 },
      ]),
    ).toBe(0.7);
  });

  it("is 0 with no items", () => {
    expect(assessmentScore([])).toBe(0);
  });
});

describe("passed", () => {
  it("passes at or above the threshold", () => {
    expect(passed(0.7, 0.7)).toBe(true);
    expect(passed(0.71, 0.7)).toBe(true);
    expect(passed(0.7, 0.8)).toBe(false);
    expect(passed(0.699, 0.7)).toBe(false);
  });

  it("is not failed by rounding error", () => {
    const score = assessmentScore([1, 1, 1].map((points) => ({ points, score: 0.7 })));

    expect(passed(score, 0.7)).toBe(true);
  });
});
