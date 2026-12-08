import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/ordering.json";
import { orderingContentSchema, validateOrdering, type OrderingContent } from "./schema";

const content = orderingContentSchema.parse(validFixture);

const withTexts = (...texts: string[]): OrderingContent => ({
  ...content,
  items: texts.map((text, index) => ({ key: String(index), text })),
});

describe("orderingContentSchema", () => {
  it.each([
    [2, false],
    [3, true],
    [10, true],
    [11, false],
  ])("accepts %i items: %s", (count, accepted) => {
    const texts = Array.from({ length: count }, (_, index) => String(index));
    expect(orderingContentSchema.safeParse(withTexts(...texts)).success).toBe(accepted);
  });
});

describe("validateOrdering", () => {
  it("accepts the fixture", () => {
    expect(validateOrdering(content)).toEqual([]);
  });

  it("reports a repeated key", () => {
    const items = content.items.map((item) => ({ ...item, key: "same" })).slice(0, 2);
    expect(validateOrdering({ ...content, items })).toEqual([
      { path: "items.1.key", message: 'The key "same" is used more than once.' },
    ]);
  });

  it("reports texts that differ only in surrounding space", () => {
    expect(validateOrdering(withTexts("a = 1", "b = 2", "  a = 1 "))).toEqual([
      { path: "items.2.text", message: "Two items have the same text." },
    ]);
  });

  it("tells texts apart by case", () => {
    expect(validateOrdering(withTexts("x", "X", "y"))).toEqual([]);
  });
});
