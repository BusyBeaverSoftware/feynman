import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/fill_blank.json";
import { fillBlankContentSchema, validateFillBlank, type FillBlankContent } from "./schema";

const content = fillBlankContentSchema.parse(validFixture);

type Blank = FillBlankContent["blanks"][number];
const blank = (key: string, extra: Partial<Blank> = {}): Blank => ({
  key,
  accepted: ["yes"],
  caseSensitive: false,
  ...extra,
});

const paths = (template: string, blanks: Blank[]) =>
  validateFillBlank({ ...content, template, blanks }).map((issue) => issue.path);

const keys = (count: number) => Array.from({ length: count }, (_, i) => `k${String(i)}`);
const tokens = (count: number) =>
  keys(count)
    .map((key) => `{{${key}}}`)
    .join(" ");

describe("fill_blank content schema", () => {
  it.each([0, 9])("rejects %i blanks", (count) => {
    const blanks = keys(count).map((key) => blank(key));
    expect(fillBlankContentSchema.safeParse({ ...content, blanks }).success).toBe(false);
  });

  it("rejects a blank with no accepted answer", () => {
    const blanks = [blank("a", { accepted: [] })];
    expect(fillBlankContentSchema.safeParse({ ...content, blanks }).success).toBe(false);
  });
});

describe("validateFillBlank", () => {
  it("accepts the fixture, and gives the same answer when asked again", () => {
    expect(validateFillBlank(content)).toEqual([]);
    expect(validateFillBlank(content)).toEqual([]);
  });

  it("accepts 8 tokens", () => {
    expect(
      paths(
        tokens(8),
        keys(8).map((key) => blank(key)),
      ),
    ).toEqual([]);
  });

  it("rejects 9 tokens", () => {
    expect(
      paths(
        tokens(9),
        keys(9).map((key) => blank(key)),
      ),
    ).toEqual(["template"]);
  });

  it("rejects a template with no token", () => {
    expect(paths("No blanks here.", [blank("a")])).toEqual(["template", "blanks.0.key"]);
  });

  it("rejects a token without a blank", () => {
    expect(paths("{{a}} and {{b}}", [blank("a")])).toEqual(["template"]);
  });

  it("rejects a token used twice", () => {
    expect(paths("{{a}} and {{a}}", [blank("a")])).toEqual(["template"]);
  });

  it("rejects a blank without a token", () => {
    expect(paths("{{a}}", [blank("a"), blank("b")])).toEqual(["blanks.1.key"]);
  });

  it("rejects a duplicate blank key", () => {
    expect(paths("{{a}}", [blank("a"), blank("a")])).toEqual(["blanks.1.key"]);
  });

  it.each([
    [["yes", "no"], []],
    [["no"], ["blanks.0.choices"]],
    [["Yes", "no"], ["blanks.0.choices"]], // compared exactly
    [[], ["blanks.0.choices"]],
  ])("with choices %j for the answer 'yes' reports %j", (choices, expected) => {
    expect(paths("{{a}}", [blank("a", { choices })])).toEqual(expected);
  });

  it("needs every accepted answer among the choices", () => {
    const blanks = [blank("a", { accepted: ["yes", "yep"], choices: ["yes", "no"] })];
    expect(paths("{{a}}", blanks)).toEqual(["blanks.0.choices"]);
  });
});
