import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/mcq.json";
import { mcqContentSchema, validateMcq, type McqContent } from "./schema";

const content = mcqContentSchema.parse(validFixture);

type Option = McqContent["options"][number];
const option = (key: string, correct = false, text = `Option ${key}`): Option => ({
  key,
  text,
  correct,
  rationale: `About ${key}.`,
});

const paths = (options: Option[], multipleCorrect = false) =>
  validateMcq({ ...content, options, multipleCorrect }).map((issue) => issue.path);

describe("mcq content schema", () => {
  it.each([1, 7])("rejects %i options", (count) => {
    const options = Array.from({ length: count }, (_, i) => option(String(i), i === 0));
    expect(mcqContentSchema.safeParse({ ...content, options }).success).toBe(false);
  });
});

describe("validateMcq", () => {
  it("accepts a valid question", () => {
    expect(validateMcq(content)).toEqual([]);
  });

  it("rejects a duplicate key", () => {
    expect(paths([option("a", true), option("b"), option("a", false, "Other")])).toEqual(["options.2.key"]);
  });

  it("rejects a duplicate text, ignoring case and surrounding space", () => {
    expect(paths([option("a", true, "Paris"), option("b", false, "  paris ")])).toEqual(["options.1.text"]);
  });

  it.each(["All of the above", "none of the above.", "NONE OF THE ABOVE", "All of the above are true"])(
    "rejects the option %j",
    (text) => {
      expect(paths([option("a", true), option("b", false, text)])).toEqual(["options.1.text"]);
    },
  );

  it.each([
    [false, 0, ["options"]],
    [false, 1, []],
    [false, 2, ["options"]],
    [true, 0, ["options"]],
    [true, 1, []],
    [true, 2, []],
    [true, 3, ["options"]],
  ])("with multipleCorrect %s and %i of 3 correct reports %j", (multipleCorrect, correct, expected) => {
    const options = ["a", "b", "c"].map((key, i) => option(key, i < correct));
    expect(paths(options, multipleCorrect)).toEqual(expected);
  });
});
