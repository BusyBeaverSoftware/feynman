import { describe, expect, it } from "vitest";
import { seededShuffle } from "./shuffle";

const items = Object.freeze(["a", "b", "c", "d", "e", "f"]);

describe("seededShuffle", () => {
  it("gives the same order for the same seed", () => {
    expect(seededShuffle(items, "lesson-1")).toEqual(seededShuffle(items, "lesson-1"));
  });

  it("gives different orders for different seeds", () => {
    const orders = new Set(["one", "two", "three", "four"].map((seed) => seededShuffle(items, seed).join("")));
    expect(orders.size).toBeGreaterThan(1);
  });

  it("returns a permutation and leaves the input alone", () => {
    const input = [...items];
    const output = seededShuffle(input, "lesson-1");
    expect(output).not.toBe(input);
    expect(input).toEqual(items);
    expect([...output].sort()).toEqual(items);
  });

  it.each([[[]], [["only"]]])("returns %j unchanged", (short) => {
    expect(seededShuffle(short, "lesson-1")).toEqual(short);
  });
});
