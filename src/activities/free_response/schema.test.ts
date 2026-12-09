import { describe, expect, it } from "vitest";
import invalidFixture from "./fixtures/free_response.invalid.json";
import validFixture from "./fixtures/free_response.json";
import {
  freeResponseContentSchema,
  freeResponseResponseSchema,
  validateFreeResponse,
  type FreeResponseContent,
} from "./schema";

const content = freeResponseContentSchema.parse(validFixture);
const criterion = (key: string, points: number, required = false) => ({ key, criterion: key, points, required });
const issues = (changes: Partial<FreeResponseContent>) => validateFreeResponse({ ...content, ...changes });
const paths = (changes: Partial<FreeResponseContent>) => issues(changes).map((issue) => issue.path);
const rubricOf = (count: number) => Array.from({ length: count }, (_, i) => criterion(`c${String(i)}`, 1, i === 0));

describe("free-response schemas", () => {
  it.each<[string, Record<string, unknown>]>([
    ["a word range of three numbers", { wordRange: [10, 20, 30] }],
    ["a word range from zero", { wordRange: [0, 20] }],
    ["an unknown grading mode", { grading: "peer" }],
    ["a fractional criterion", { rubric: [criterion("a", 1.5, true)] }],
    ["a bad criterion key", { rubric: [criterion("A B", 3, true)] }],
    ["a missing model answer", { modelAnswer: undefined }],
  ])("rejects %s", (_name, changes) => {
    expect(freeResponseContentSchema.safeParse({ ...content, ...changes }).success).toBe(false);
  });

  it("accepts a response with and without marks, and rejects an unknown level", () => {
    expect(freeResponseResponseSchema.safeParse({ text: "x" }).success).toBe(true);
    expect(freeResponseResponseSchema.safeParse({ text: "x", selfMarks: { a: "met" } }).success).toBe(true);
    expect(freeResponseResponseSchema.safeParse({ text: "x", selfMarks: { a: "maybe" } }).success).toBe(false);
  });
});

describe("validateFreeResponse", () => {
  it("accepts the valid fixture", () => {
    expect(issues({})).toEqual([]);
  });

  it("rejects the invalid fixture", () => {
    const parsed = freeResponseContentSchema.parse(invalidFixture);
    expect(validateFreeResponse(parsed).map((issue) => issue.path)).toEqual([
      "rubric",
      "rubric",
      "rubric",
      "wordRange",
    ]);
  });

  it("rejects points that do not add up", () => {
    expect(paths({ points: 7 })).toEqual(["rubric"]);
    expect(issues({ points: 7 })[0]?.message).toContain("add up to 6");
  });

  it("rejects a rubric with no required criterion", () => {
    expect(paths({ rubric: content.rubric.map((c) => ({ ...c, required: false })) })).toEqual(["rubric"]);
  });

  it.each([1, 7])("rejects %i criteria", (count) => {
    expect(paths({ rubric: rubricOf(count), points: count })).toEqual(["rubric"]);
  });

  it.each([2, 6])("accepts %i criteria", (count) => {
    expect(paths({ rubric: rubricOf(count), points: count })).toEqual([]);
  });

  it("rejects a repeated key at the later criterion", () => {
    expect(paths({ rubric: [criterion("a", 3, true), criterion("a", 3)] })).toEqual(["rubric.1.key"]);
  });

  it.each<[string, number[]]>([
    ["equal bounds", [50, 50]],
    ["reversed bounds", [200, 50]],
    ["a maximum above 1000", [50, 1001]],
  ])("rejects a word range with %s", (_name, wordRange) => {
    expect(paths({ wordRange })).toEqual(["wordRange"]);
  });

  it("accepts a maximum of 1000", () => {
    expect(paths({ wordRange: [50, 1000] })).toEqual([]);
  });

  it("rejects an empty model answer", () => {
    expect(paths({ modelAnswer: "  " })).toEqual(["modelAnswer"]);
  });
});
