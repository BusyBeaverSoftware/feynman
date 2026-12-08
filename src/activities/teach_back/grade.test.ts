import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import type { AiGradeResponse, GradeContext } from "../core/types";
import validFixture from "./fixtures/teach_back.json";
import { buildRubric, findJargon, gradeTeachBack, TEACH_BACK_RUBRIC_POINTS } from "./grade";
import { teachBackContentSchema, type TeachBackContent } from "./schema";

const content = teachBackContentSchema.parse(validFixture);
const other: TeachBackContent = {
  ...content,
  prompt: "Explain tides.",
  concept: "tides",
  mustCover: ["the moon pulls the sea", "there are two bulges"],
  forbiddenJargon: [],
};

type Level = AiGradeResponse["criteria"][number]["level"];
const KEYS = ["accuracy", "coverage", "plainness", "example"];

const reply = (levels: Level[]): AiGradeResponse => ({
  criteria: levels.map((level, i) => ({ key: KEYS[i] ?? "", level, comment: `Comment ${String(i)}.` })),
  overallFeedback: "A good start.",
  misconceptions: ["Plants eat soil."],
  model: "grader-model",
});

const allMet = reply(["met", "met", "met", "met"]);

function context(online: boolean, answer: () => Promise<AiGradeResponse> = () => Promise.resolve(allMet)) {
  const aiGrade = vi.fn<GradeContext["aiGrade"]>(answer);
  return { aiGrade, labs: stubLabHost, online };
}

const replying = (response: AiGradeResponse) => context(true, () => Promise.resolve(response));

const grade = (text: string, ctx: GradeContext, hintsUsed = 0, graded: TeachBackContent = content) =>
  gradeTeachBack(graded, { text }, hintsUsed, ctx);

describe("buildRubric", () => {
  it.each([content, other])("has the four fixed criteria and points for $concept", (graded) => {
    expect(buildRubric(graded).map(({ key, points }) => [key, points])).toEqual([
      ["accuracy", 40],
      ["coverage", 30],
      ["plainness", 15],
      ["example", 15],
    ]);
    expect(Object.values(TEACH_BACK_RUBRIC_POINTS).reduce((sum, points) => sum + points)).toBe(100);
  });

  it("takes only the two lists from the content", () => {
    const [accuracy, coverage, plainness, example] = buildRubric(content);
    const [otherAccuracy, , , otherExample] = buildRubric(other);
    expect(accuracy).toEqual(otherAccuracy);
    expect(example).toEqual(otherExample);
    for (const idea of content.mustCover) expect(coverage?.criterion).toContain(`- ${idea}`);
    expect(coverage?.criterion).toContain('Begin the comment with "Missing: "');
    expect(coverage?.criterion).toContain('"Missing: none"');
    for (const term of content.forbiddenJargon) expect(plainness?.criterion).toContain(`- ${term}`);
    expect(plainness?.criterion).toContain("a term is fine when the learner defines it");
  });

  it("asks for plain words when no term is forbidden", () => {
    expect(buildRubric(other)[2]?.criterion).toBe(
      "The explanation uses plain words and defines any technical term it needs.",
    );
  });
});

describe("findJargon", () => {
  it.each<[string, string, string, boolean]>([
    ["a word", "The chloroplast does it.", "chloroplast", true],
    ["another case", "atp is made", "ATP", true],
    ["a word in punctuation", "(ATP), then", "ATP", true],
    ["a phrase", "the light-dependent reaction starts", "light-dependent reaction", true],
    ["a phrase broken across lines", "the light-dependent\n reaction", "light-dependent reaction", true],
    ["part of a longer word", "chloroplasts are green", "chloroplast", false],
    ["the end of a longer word", "a flatpack", "atp", false],
    ["followed by a digit", "ATP2 is a gene", "ATP", false],
    ["next to a non-ASCII letter", "éATP", "ATP", false],
    ["a term with symbols", "written in C++, mostly", "C++", true],
    ["a dot that is not a wildcard", "eXg", "e.g", false],
    ["a non-ASCII term", "Such NAÏVETÉ.", "naïveté", true],
  ])("handles %s", (_name, text, term, found) => {
    expect(findJargon(text, [term])).toEqual(found ? [term] : []);
  });
});

describe("gradeTeachBack", () => {
  it.each([content, other])("sends the fixed rubric and the response for $concept", async (graded) => {
    const ctx = context(true);
    await grade("My explanation.", ctx, 0, graded);
    expect(ctx.aiGrade.mock.calls).toEqual([
      [
        {
          activityType: "teach_back",
          prompt: graded.prompt,
          rubric: buildRubric(graded),
          referenceAnswer: undefined,
          learnerAnswer: "My explanation.",
        },
      ],
    ]);
  });

  it.each<[Level[], number, string]>([
    [["met", "met", "met", "met"], 1, "correct"],
    [["not-met", "not-met", "not-met", "not-met"], 0, "incorrect"],
    [["partial", "partial", "partial", "partial"], 0.5, "partial"],
    [["met", "partial", "not-met", "met"], 0.7, "partial"],
    [["not-met", "met", "partial", "not-met"], 0.375, "partial"],
  ])("weighs the levels %j as %f", async (levels, rawScore, outcome) => {
    const result = await grade("x", replying(reply(levels)));
    expect(result).toMatchObject({ rawScore, score: rawScore, outcome, grader: "ai", graderModel: "grader-model" });
    expect(result.reviewSeeds).toEqual([]);
  });

  it("applies the hint penalty", async () => {
    const result = await grade("x", context(true), 2);
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(0.7);
    expect(result.outcome).toBe("partial");
  });

  it("counts a criterion the reply leaves out as not met", async () => {
    const result = await grade("x", replying(reply(["met"])));
    expect(result.rawScore).toBe(0.4);
    expect(result.feedback).toContain("**Coverage** (not met): not graded");
  });

  it("lists each criterion, the missing ideas and the jargon found, then the overall feedback", async () => {
    const response = reply(["met", "partial", "not-met", "met"]);
    response.criteria[1] = {
      key: "coverage",
      level: "partial",
      comment: "Missing: light supplies the energy.",
    };
    const result = await grade("Inside the Chloroplast, atp is made.", replying(response));
    expect(result.feedback).toBe(
      [
        "**Accuracy** (met): Comment 0.",
        "**Coverage** (partial): Missing: light supplies the energy.",
        "**Plainness** (not met): Comment 2.",
        "**Example** (met): Comment 3.",
        "Jargon used: “chloroplast”, “ATP”.",
        "A good start.",
      ].join("\n\n"),
    );
  });

  it("says nothing about jargon when none is used", async () => {
    const result = await grade("Leaves catch sunlight.", context(true));
    expect(result.feedback).not.toContain("Jargon used");
  });

  it("carries the grader's misconceptions", async () => {
    const result = await grade("x", context(true));
    expect(result.misconceptions).toEqual(["Plants eat soil."]);
  });

  it.each<[string, ReturnType<typeof context>, number]>([
    ["offline, without calling the grader", context(false), 0],
    ["when the call fails", context(true, () => Promise.reject(new Error("no key"))), 1],
  ])("is pending %s", async (_name, ctx, calls) => {
    const result = await grade("the ATP", ctx, 1);
    expect(result).toEqual({
      rawScore: 0,
      score: 0,
      outcome: "pending",
      feedback: "Saved. It will be graded the next time Feynman is online.",
      grader: "ai",
      reviewSeeds: [],
    });
    expect(ctx.aiGrade).toHaveBeenCalledTimes(calls);
  });
});
