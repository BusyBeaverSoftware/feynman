import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/categorize.json";
import { gradeCategorize } from "./grade";
import { categorizeContentSchema } from "./schema";

const content = categorizeContentSchema.parse(validFixture);
const right = Object.fromEntries(content.items.map((item) => [item.key, item.categoryKey]));

describe("gradeCategorize", () => {
  it("scores 1 when every item is in its category", () => {
    const result = gradeCategorize(content, { placement: right }, 0);
    expect(result).toMatchObject({
      rawScore: 1,
      score: 1,
      outcome: "correct",
      feedback: "6 of 6 items are in the right category.",
      grader: "deterministic",
    });
    expect(result.items).toEqual(content.items.map((item) => ({ itemKey: item.key, score: 1, correct: true })));
  });

  it("counts unplaced, missing and misplaced items as wrong", () => {
    // bat is right, penguin is misplaced, shark is unplaced and the rest are missing.
    const result = gradeCategorize(content, { placement: { bat: "mammal", penguin: "fish", shark: null } }, 0);
    expect(result.rawScore).toBeCloseTo(1 / 6);
    expect(result.outcome).toBe("partial");
    expect(result.feedback).toBe("1 of 6 items are in the right category.");
    expect(result.items?.map((item) => item.correct)).toEqual([true, false, false, false, false, false]);
  });

  it("scores 0 when nothing is placed", () => {
    expect(gradeCategorize(content, { placement: {} }, 0)).toMatchObject({ rawScore: 0, outcome: "incorrect" });
  });

  it("applies the hint penalty", () => {
    const result = gradeCategorize(content, { placement: right }, 2);
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(0.7);
    expect(result.outcome).toBe("partial");
  });

  it("seeds one review card per item, backed by the category label", () => {
    const { reviewSeeds } = gradeCategorize(content, { placement: {} }, 0);
    expect(reviewSeeds).toHaveLength(content.items.length);
    expect(reviewSeeds.slice(0, 2)).toEqual([
      { itemKey: "bat", front: "Bat", back: "Mammal" },
      { itemKey: "penguin", front: "Penguin", back: "Bird" },
    ]);
  });

  it("leaves the back empty for a category that does not exist", () => {
    const broken = { ...content, categories: [] }; // validate() rejects this content
    expect(gradeCategorize(broken, { placement: {} }, 0).reviewSeeds[0]?.back).toBe("");
  });
});
