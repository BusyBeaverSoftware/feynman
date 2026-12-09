import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/teach_back.json";
import { teachBackContentSchema, teachBackResponseSchema, validateTeachBack, type TeachBackContent } from "./schema";

const content = teachBackContentSchema.parse(validFixture);

const ideas = (count: number) => Array.from({ length: count }, (_, i) => `idea ${String(i)}`);
const paths = (changes: Partial<TeachBackContent>) =>
  validateTeachBack({ ...content, ...changes }).map((issue) => issue.path);

describe("teach-back schemas", () => {
  it.each<[string, Record<string, unknown>]>([
    ["no concept", { concept: "" }],
    ["no audience", { audience: "" }],
    ["no ideas", { mustCover: [] }],
    ["6 ideas", { mustCover: ideas(6) }],
    ["an empty idea", { mustCover: ["a", ""] }],
    ["9 jargon terms", { forbiddenJargon: ideas(9) }],
    ["an empty jargon term", { forbiddenJargon: [""] }],
    ["a word range of one number", { wordRange: [10] }],
    ["a word range of three numbers", { wordRange: [10, 20, 30] }],
    ["a word range from zero", { wordRange: [0, 20] }],
    ["a fractional word range", { wordRange: [1.5, 20] }],
  ])("rejects %s", (_name, changes) => {
    expect(teachBackContentSchema.safeParse({ ...content, ...changes }).success).toBe(false);
  });

  it("accepts a text response", () => {
    expect(teachBackResponseSchema.safeParse({ text: "Plants eat light." }).success).toBe(true);
  });
});

describe("validateTeachBack", () => {
  it("accepts a valid activity", () => {
    expect(validateTeachBack(content)).toEqual([]);
  });

  it.each([2, 5])("accepts %i ideas", (count) => {
    expect(paths({ mustCover: ideas(count) })).toEqual([]);
  });

  it("accepts no forbidden terms", () => {
    expect(paths({ forbiddenJargon: [] })).toEqual([]);
  });

  it("rejects a single idea", () => {
    expect(paths({ mustCover: ideas(1) })).toEqual(["mustCover"]);
  });

  it("rejects a repeated idea, ignoring case", () => {
    expect(paths({ mustCover: ["Light", "water", "light"] })).toEqual(["mustCover.2"]);
  });

  it("rejects a repeated jargon term, ignoring case", () => {
    expect(paths({ forbiddenJargon: ["ATP", "atp"] })).toEqual(["forbiddenJargon.1"]);
  });

  it.each([
    [100, 100],
    [200, 50],
  ])("rejects the word range [%i, %i]", (min, max) => {
    expect(paths({ wordRange: [min, max] })).toEqual(["wordRange"]);
  });
});
