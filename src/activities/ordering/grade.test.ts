import { describe, expect, it } from "vitest";
import type { Outcome } from "../core/types";
import validFixture from "./fixtures/ordering.json";
import { gradeOrdering } from "./grade";
import { orderingContentSchema, type OrderingContent } from "./schema";

const content = orderingContentSchema.parse(validFixture);
const ten: OrderingContent = {
  ...content,
  items: Array.from({ length: 10 }, (_, index) => ({ key: String(index), text: `Item ${String(index)}` })),
};
const correct = ten.items.map((item) => item.key);

describe("gradeOrdering", () => {
  it.each<[string, string[], number, Outcome]>([
    ["the correct order", correct, 1, "correct"],
    ["the first item moved to the end", [...correct.slice(1), "0"], 0.9, "partial"],
    ["the last item moved to the front", ["9", ...correct.slice(0, 9)], 0.9, "partial"],
    ["the reverse order", [...correct].reverse(), 0.1, "partial"],
    ["no items", [], 0, "incorrect"],
  ])("grades %s", (_name, order, expected, outcome) => {
    expect(gradeOrdering(ten, { order }, 0)).toMatchObject({ rawScore: expected, score: expected, outcome });
  });

  it("applies the hint penalty to the score, not the raw score", () => {
    const result = gradeOrdering(ten, { order: correct }, 2);
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(0.7);
    expect(result.outcome).toBe("partial");
  });

  it("says how many items are in the right relative order", () => {
    const result = gradeOrdering(ten, { order: [...correct.slice(1), "0"] }, 0);
    expect(result.feedback).toBe("9 of 10 items are in the right relative order.");
    expect(result.grader).toBe("deterministic");
  });

  it("seeds one review card with the numbered correct order", () => {
    const result = gradeOrdering(content, { order: [] }, 0);
    expect(result.reviewSeeds).toEqual([
      {
        itemKey: content.key,
        front: content.prompt,
        back: [
          "1. Water evaporates from the sea",
          "2. Vapour condenses into clouds",
          "3. Rain falls on the land",
          "4. Rivers carry the water back to the sea",
        ].join("\n"),
      },
    ]);
  });
});
