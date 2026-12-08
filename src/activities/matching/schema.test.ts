import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/matching.json";
import { matchingContentSchema, matchingResponseSchema, validateMatching, type MatchingContent } from "./schema";

const content = matchingContentSchema.parse(validFixture);
const paths = (changes: Partial<MatchingContent>) =>
  validateMatching({ ...content, ...changes }).map((issue) => issue.path);
const extra = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ key: `extra-${String(i)}`, text: `Extra ${String(i)}` }));

describe("matching schemas", () => {
  it("takes 3 to 8 left items and pairs of exactly two keys", () => {
    const parses = (changes: object) => matchingContentSchema.safeParse({ ...content, ...changes }).success;
    expect(parses({})).toBe(true);
    expect(parses({ left: content.left.slice(0, 2) })).toBe(false);
    expect(parses({ left: extra(8) })).toBe(true);
    expect(parses({ left: extra(9) })).toBe(false);
    expect(parses({ pairs: [["newton"]] })).toBe(false);
    expect(parses({ pairs: [["newton", "force", "energy"]] })).toBe(false);
  });

  it("takes a response with a right key or null per left key", () => {
    expect(matchingResponseSchema.safeParse({ matches: { newton: "force", joule: null } }).success).toBe(true);
    expect(matchingResponseSchema.safeParse({ matches: { newton: 1 } }).success).toBe(false);
  });
});

describe("validateMatching", () => {
  it("accepts the fixture", () => {
    expect(validateMatching(content)).toEqual([]);
  });

  it("rejects a repeated left key", () => {
    const left = [...content.left, { key: "watt", text: "Watt again" }];
    expect(paths({ left })).toContain("left.3.key");
  });

  it("rejects a repeated right key", () => {
    expect(paths({ right: [...content.right, { key: "force", text: "Force again" }] })).toEqual(["right.4.key"]);
  });

  it("takes a right list of left to left + 3 items", () => {
    const paired = content.right.filter((item) => item.key !== "pressure");
    expect(paths({ right: paired })).toEqual([]);
    expect(paths({ right: [...paired, ...extra(3)] })).toEqual([]);
    expect(paths({ right: [...paired, ...extra(4)] })).toEqual(["right"]);
    const pairs = [
      ["newton", "force"],
      ["joule", "power"],
    ];
    expect(paths({ right: paired.slice(0, 2), pairs })).toEqual(["right", "left.2"]);
  });

  it.each([
    ["left", ["volt", "force"]],
    ["right", ["newton", "voltage"]],
  ])("rejects a pair with an unknown %s key", (_side, pair) => {
    expect(paths({ pairs: [...content.pairs, pair] })).toContain("pairs.3");
  });

  it("rejects a left item with no pair", () => {
    expect(paths({ pairs: content.pairs.slice(0, 2) })).toEqual(["left.2"]);
  });

  it("rejects a left item with two pairs", () => {
    expect(paths({ pairs: [...content.pairs, ["watt", "pressure"]] })).toEqual(["left.2"]);
  });

  it("rejects a right item used by two pairs", () => {
    const pairs = [
      ["newton", "force"],
      ["joule", "force"],
      ["watt", "power"],
    ];
    expect(paths({ pairs })).toEqual(["pairs.1"]);
  });
});
