import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import type { AiGradeResponse, GradeContext } from "../core/types";
import validFixture from "./fixtures/short_answer.json";
import { gradeShortAnswer } from "./grade";
import { shortAnswerContentSchema, type ShortAnswerContent } from "./schema";

const fixture = shortAnswerContentSchema.parse(validFixture);

const text = (accepted: string[], caseSensitive = false, ignorePunctuation = false): ShortAnswerContent => ({
  ...fixture,
  accepted,
  match: { caseSensitive, ignorePunctuation },
  allowAiEquivalence: false,
});

const number = (value: string, tolerance: number, relative = false, unit?: string): ShortAnswerContent => ({
  ...fixture,
  answerKind: "number",
  accepted: [value],
  match: { tolerance, relative, unit },
  allowAiEquivalence: false,
});

const reply = (level: AiGradeResponse["criteria"][number]["level"]): AiGradeResponse => ({
  criteria: [{ key: "equivalent", level, comment: "" }],
  overallFeedback: "The grader's view.",
  misconceptions: [],
  model: "grader-model",
});

function context(online: boolean, answer: () => Promise<AiGradeResponse> = () => Promise.resolve(reply("met"))) {
  const aiGrade = vi.fn<GradeContext["aiGrade"]>(answer);
  return { aiGrade, labs: stubLabHost, online };
}

const grade = (content: ShortAnswerContent, response: string, hintsUsed = 0, ctx: GradeContext = context(false)) =>
  gradeShortAnswer(content, { text: response }, hintsUsed, ctx);

const raw = async (content: ShortAnswerContent, response: string) => (await grade(content, response)).rawScore;

const UNCHECKED = "Couldn't check alternative phrasings offline — Disagree to self-grade.";

describe("gradeShortAnswer", () => {
  it.each<[string, ShortAnswerContent, string, number]>([
    ["an exact answer", text(["Paris"]), "Paris", 1],
    ["a wrong answer", text(["Paris"]), "Lyon", 0],
    ["any accepted answer", text(["colour", "color"]), "color", 1],
    ["case ignored", text(["Paris"]), "pARIS", 1],
    ["case required", text(["Paris"], true), "paris", 0],
    ["case matching", text(["Paris"], true), "Paris", 1],
    ["surrounding space", text(["Paris"]), "  Paris\n", 1],
    ["collapsed whitespace", text(["New York"]), "New \t  York", 1],
    ["whitespace in the accepted answer", text(["  New   York "]), "New York", 1],
    ["a missing space", text(["New York"]), "NewYork", 0],
    ["punctuation ignored", text(["rock n roll"], false, true), "Rock 'n' Roll!", 1],
    ["punctuation in the accepted answer", text(["e.g."], false, true), "eg", 1],
    ["space left by removed punctuation", text(["yes no"], false, true), "yes - no ?", 1],
    ["non-ASCII punctuation", text(["hola"], false, true), "¡Hola!", 1],
    ["punctuation required", text(["e.g."]), "eg", 0],
    ["punctuation ignored but case required", text(["DNA"], true, true), "d.n.a.", 0],
  ])("grades text with %s", async (_name, content, response, expected) => {
    expect(await raw(content, response)).toBe(expected);
  });

  it.each<[string, ShortAnswerContent, string, number]>([
    ["the exact value", number("10", 0), "10", 1],
    ["another spelling of the value", number("10", 0), " 1.0e1 ", 1],
    ["the lower absolute bound", number("10", 0.5), "9.5", 1],
    ["the upper absolute bound", number("10", 0.5), "10.5", 1],
    ["below the absolute tolerance", number("10", 0.5), "9.4", 0],
    ["above the absolute tolerance", number("10", 0.5), "10.6", 0],
    ["inside the relative tolerance", number("200", 0.05, true), "210", 1],
    ["outside the relative tolerance", number("200", 0.05, true), "211", 0],
    ["a relative tolerance of a negative value", number("-200", 0.05, true), "-190", 1],
    ["the wrong sign", number("-200", 0.05, true), "200", 0],
    ["a unit after a space", number("5", 0, false, "m/s"), "5 m/s", 1],
    ["a unit with no space", number("5", 0, false, "m/s"), "5m/s ", 1],
    ["the unit left out", number("5", 0, false, "m/s"), "5", 1],
    ["a different unit", number("5", 0, false, "m/s"), "5 km/h", 0],
    ["only the unit", number("0", 0, false, "kg"), "kg", 0],
    ["a unit when none is configured", number("5", 0), "5 kg", 0],
    ["an empty unit", number("5", 0, false, ""), "5", 1],
    ["nothing, where 0 is expected", number("0", 0), "   ", 0],
    ["words", number("10", 1), "ten", 0],
    ["a trailing word", number("10", 1), "10 or so", 0],
    ["infinity", number("10", 1), "Infinity", 0],
  ])("grades a number with %s", async (_name, content, response, expected) => {
    expect(await raw(content, response)).toBe(expected);
  });

  it("says that the answer matched, without asking the grader", async () => {
    const ctx = context(true);
    const result = await grade(fixture, "Mitochondria", 0, ctx);
    expect(result).toMatchObject({
      rawScore: 1,
      score: 1,
      outcome: "correct",
      feedback: "That matches an accepted answer.",
      grader: "deterministic",
    });
    expect(result.canDispute).toBeUndefined();
    expect(ctx.aiGrade).not.toHaveBeenCalled();
  });

  it.each<[string, ShortAnswerContent]>([
    ["text without AI equivalence", text(["Paris"])],
    ["a number", number("10", 0)],
    // validate() rejects this; grading still follows answerKind.
    ["a number that allows it", { ...number("10", 0), allowAiEquivalence: true }],
  ])("scores no match as 0 without asking the grader: %s", async (_name, content) => {
    const ctx = context(true);
    const result = await grade(content, "chloroplast", 0, ctx);
    expect(result).toMatchObject({
      rawScore: 0,
      score: 0,
      outcome: "incorrect",
      feedback: "That does not match an accepted answer.",
      grader: "deterministic",
    });
    expect(result.canDispute).toBeUndefined();
    expect(ctx.aiGrade).not.toHaveBeenCalled();
  });

  it("asks the grader once whether an unmatched answer is equivalent", async () => {
    const ctx = context(true);
    await grade(fixture, "the powerhouse", 0, ctx);
    expect(ctx.aiGrade.mock.calls).toEqual([
      [
        {
          activityType: "short_answer",
          prompt: fixture.prompt,
          rubric: [
            {
              key: "equivalent",
              criterion: "The learner's answer means the same as one of the accepted answers.",
              points: 1,
            },
          ],
          referenceAnswer: "mitochondrion\nmitochondria",
          learnerAnswer: "the powerhouse",
        },
      ],
    ]);
  });

  it.each<[AiGradeResponse["criteria"][number]["level"], number, string]>([
    ["met", 1, "correct"],
    ["partial", 0, "incorrect"],
    ["not-met", 0, "incorrect"],
  ])("takes the grader's %s as a rawScore of %i", async (level, rawScore, outcome) => {
    const ctx = context(true, () => Promise.resolve(reply(level)));
    const result = await grade(fixture, "the powerhouse", 0, ctx);
    expect(result).toMatchObject({
      rawScore,
      score: rawScore,
      outcome,
      feedback: "The grader's view.",
      grader: "ai",
      graderModel: "grader-model",
    });
  });

  it("makes no call offline, and offers a dispute", async () => {
    const ctx = context(false);
    const result = await grade(fixture, "the powerhouse", 0, ctx);
    expect(result).toMatchObject({
      rawScore: 0,
      score: 0,
      outcome: "incorrect",
      feedback: UNCHECKED,
      grader: "deterministic",
      canDispute: true,
    });
    expect(ctx.aiGrade).not.toHaveBeenCalled();
  });

  it("scores 0 and offers a dispute when the call fails", async () => {
    const ctx = context(true, () => Promise.reject(new Error("no key")));
    const result = await grade(fixture, "the powerhouse", 0, ctx);
    expect(result).toMatchObject({ rawScore: 0, feedback: UNCHECKED, grader: "deterministic", canDispute: true });
    expect(result.graderModel).toBeUndefined();
    expect(ctx.aiGrade).toHaveBeenCalledTimes(1);
  });

  it.each<[string, string, GradeContext]>([
    ["a match", "mitochondrion", context(false)],
    ["an equivalent answer", "the powerhouse", context(true)],
  ])("applies the hint penalty to %s", async (_name, response, ctx) => {
    const result = await grade(fixture, response, 1, ctx);
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(0.85);
    expect(result.outcome).toBe("partial");
  });

  it.each<[string, ShortAnswerContent, string]>([
    ["the first accepted answer", fixture, "mitochondrion"],
    ["the value and its unit", number("9.81", 0, false, "m/s²"), "9.81 m/s²"],
    ["a unitless value", number("42", 0), "42"],
  ])("seeds one review card with %s", async (_name, content, back) => {
    expect((await grade(content, "x")).reviewSeeds).toEqual([{ itemKey: content.key, front: content.prompt, back }]);
  });
});
