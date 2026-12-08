import { describe, expect, it, vi } from "vitest";
import validFixture from "./fixtures/ordering.json";
import { initialOrder } from "./initialOrder";
import { orderingContentSchema, type OrderingContent } from "./schema";

const content = orderingContentSchema.parse(validFixture);
const correct = content.items.map((item) => item.key);

describe("initialOrder", () => {
  it("is never the correct order, for any key and any item count", () => {
    for (let count = 3; count <= 10; count++) {
      const items = Array.from({ length: count }, (_, index) => ({ key: String(index), text: String(index) }));
      const keys = items.map((item) => item.key);
      for (let seed = 0; seed < 200; seed++) {
        const order = initialOrder({ ...content, key: `seed-${String(seed)}`, items });
        expect(order).not.toEqual(keys);
        expect([...order].sort()).toEqual([...keys].sort());
      }
    }
  });

  it("rotates a shuffle that came out in the correct order", () => {
    const identity = vi.fn((keys: readonly string[]) => [...keys]);
    expect(initialOrder(content, identity)).toEqual([...correct.slice(1), correct[0]]);
    expect(identity).toHaveBeenCalledWith(correct, content.key);
  });

  it("keeps any other shuffle as it is", () => {
    const reversed = [...correct].reverse();
    expect(initialOrder(content, () => reversed)).toEqual(reversed);
  });

  it("gives the same content the same order every time", () => {
    const copy: OrderingContent = orderingContentSchema.parse(structuredClone(validFixture));
    expect(initialOrder(copy)).toEqual(initialOrder(content));
  });
});
