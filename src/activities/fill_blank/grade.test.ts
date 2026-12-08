import { describe, expect, it } from "vitest";
import type { Outcome } from "../core/types";
import validFixture from "./fixtures/fill_blank.json";
import { gradeFillBlank } from "./grade";
import { fillBlankContentSchema, type FillBlankContent } from "./schema";

const content = fillBlankContentSchema.parse(validFixture);
const right = { organelle: "chloroplast", gas: "carbon dioxide", product: "oxygen" };

const single = (accepted: string[], caseSensitive: boolean): FillBlankContent => ({
  ...content,
  template: "{{a}}",
  blanks: [{ key: "a", accepted, caseSensitive }],
});

describe("gradeFillBlank", () => {
  it.each([
    [false, "  Carbon \t  DIOXIDE ", 1],
    [false, "co2", 1], // any accepted answer
    [false, "carbondioxide", 0],
    [false, "", 0],
    [true, "  Carbon   dioxide ", 1],
    [true, "carbon dioxide", 0],
    [true, "co2", 0],
  ])("with caseSensitive %s grades %j as %i", (caseSensitive, value, expected) => {
    const graded = gradeFillBlank(single(["Carbon  dioxide", "CO2"], caseSensitive), { values: { a: value } }, 0);
    expect(graded.rawScore).toBe(expected);
  });

  it("counts a missing value as empty", () => {
    expect(gradeFillBlank(single(["x"], false), { values: {} }, 0).rawScore).toBe(0);
  });

  it.each<[Record<string, string>, number, Outcome, string]>([
    [right, 1, "correct", "3 of 3 blanks correct."],
    [{ ...right, product: "nitrogen" }, 2 / 3, "partial", "2 of 3 blanks correct."],
    [{ gas: "CO2" }, 1 / 3, "partial", "1 of 3 blanks correct."],
    [{}, 0, "incorrect", "0 of 3 blanks correct."],
  ])("scores %j as the mean over blanks", (values, expected, outcome, feedback) => {
    const result = gradeFillBlank(content, { values }, 0);
    expect(result.rawScore).toBeCloseTo(expected);
    expect(result.score).toBeCloseTo(expected);
    expect(result).toMatchObject({ outcome, feedback, grader: "deterministic" });
  });

  it("reports each blank", () => {
    expect(gradeFillBlank(content, { values: { ...right, gas: "helium" } }, 0).items).toEqual([
      { itemKey: "organelle", score: 1, correct: true },
      { itemKey: "gas", score: 0, correct: false },
      { itemKey: "product", score: 1, correct: true },
    ]);
  });

  it("applies the hint penalty", () => {
    const result = gradeFillBlank(content, { values: right }, 1);
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(0.85);
    expect(result.outcome).toBe("partial");
  });

  it("seeds one card per blank from its sentence, with the other blanks filled in", () => {
    expect(gradeFillBlank(content, { values: {} }, 0).reviewSeeds).toEqual([
      { itemKey: "organelle", front: "Photosynthesis happens in the ____.", back: "chloroplast" },
      { itemKey: "gas", front: "The plant takes in ____ and releases oxygen.", back: "carbon dioxide" },
      { itemKey: "product", front: "The plant takes in carbon dioxide and releases ____.", back: "oxygen" },
    ]);
  });

  it.each([
    ["Is it {{a}}? Yes! It is.", "Is it ____?"],
    ["First. Then\n{{a}} follows!\nLast.", "Then\n____ follows!"],
    ["no punctuation, only {{a}} here", "no punctuation, only ____ here"],
    ["Pi is 3.14, or {{a}}.", "Pi is 3.14, or ____."], // a full stop needs a space after it to end a sentence
  ])("takes the sentence of the blank from %j", (template, front) => {
    const result = gradeFillBlank({ ...single(["x"], false), template }, { values: {} }, 0);
    expect(result.reviewSeeds[0]?.front).toBe(front);
  });

  it("leaves content that validate() rejects readable", () => {
    const template = "{{unknown}} stays.";
    const result = gradeFillBlank({ ...single(["x"], false), template }, { values: {} }, 0);
    expect(result.reviewSeeds[0]?.front).toBe(template);
  });
});
