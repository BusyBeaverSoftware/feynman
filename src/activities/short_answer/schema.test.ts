import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/short_answer.json";
import { shortAnswerContentSchema, validateShortAnswer, type ShortAnswerContent } from "./schema";

const text = shortAnswerContentSchema.parse(validFixture);
const number: ShortAnswerContent = {
  ...text,
  answerKind: "number",
  accepted: ["9.81"],
  match: { tolerance: 0.01, relative: false },
  allowAiEquivalence: false,
};

const paths = (content: ShortAnswerContent) => validateShortAnswer(content).map((issue) => issue.path);

describe("short_answer content schema", () => {
  it.each<[string, object]>([
    ["no accepted answers", { accepted: [] }],
    ["11 accepted answers", { accepted: Array.from({ length: 11 }, (_, i) => String(i)) }],
    ["maxLength 0", { maxLength: 0 }],
    ["maxLength 201", { maxLength: 201 }],
    ["a fractional maxLength", { maxLength: 1.5 }],
    ["a negative tolerance", { match: { tolerance: -1, relative: false } }],
    ["half a match rule", { match: { caseSensitive: true } }],
    ["an unknown answerKind", { answerKind: "date" }],
  ])("rejects %s", (_name, change) => {
    expect(shortAnswerContentSchema.safeParse({ ...text, ...change }).success).toBe(false);
  });

  it("keeps the unit of a number match, which is optional", () => {
    const match = { tolerance: 0, relative: false, unit: "kg" };
    expect(shortAnswerContentSchema.parse({ ...number, match }).match).toEqual(match);
    expect(shortAnswerContentSchema.parse(number).match).toEqual(number.match);
  });
});

describe("validateShortAnswer", () => {
  it.each([
    ["text", text],
    ["number", number],
  ])("accepts a valid %s question", (_kind, content) => {
    expect(validateShortAnswer(content)).toEqual([]);
  });

  it("rejects a text question with the number match rules", () => {
    expect(paths({ ...text, match: number.match })).toEqual(["match"]);
  });

  it.each(["", "   "])("rejects the empty accepted text %j", (answer) => {
    expect(paths({ ...text, accepted: ["ok", answer] })).toEqual(["accepted.1"]);
  });

  it("rejects an accepted text longer than maxLength, not counting surrounding space", () => {
    expect(paths({ ...text, maxLength: 3, accepted: [" abc ", "abcd"] })).toEqual(["accepted.1"]);
  });

  it("rejects a number question with the text match rules", () => {
    expect(paths({ ...number, match: text.match })).toEqual(["match"]);
  });

  it.each([[["1", "2"]], [[""]], [["  "]], [["ten"]], [["9.81 m"]], [["Infinity"]]])(
    "rejects the accepted numbers %j",
    (accepted) => {
      expect(paths({ ...number, accepted })).toEqual(["accepted"]);
    },
  );

  it("rejects AI equivalence on a number question", () => {
    expect(paths({ ...number, allowAiEquivalence: true })).toEqual(["allowAiEquivalence"]);
  });
});
