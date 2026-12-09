import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import type { AiGradeResponse, GradeContext, GradeResult } from "../core/types";
import validFixture from "./fixtures/free_response.json";
import { feedbackFor, gradeFreeResponse, scoreLevels, selfGradeSupport } from "./grade";
import { freeResponseContentSchema, type FreeResponseContent, type MarkLevel } from "./schema";

const fixture = freeResponseContentSchema.parse(validFixture); // axis-tilt 3 (required), direct-light 2, not-distance 1
const selfFixture: FreeResponseContent = { ...fixture, grading: "self" };
const inRange = Array.from({ length: 50 }, () => "word").join(" ");
const criterionText = (index: number) => fixture.rubric[index]?.criterion ?? "";

const reply = (levels: Record<string, MarkLevel>, extra: Partial<AiGradeResponse> = {}): AiGradeResponse => ({
  criteria: Object.entries(levels).map(([key, level]) => ({ key, level, comment: `comment on ${key}` })),
  overallFeedback: "Overall feedback.",
  misconceptions: ["distance causes seasons"],
  model: "grader-model",
  ...extra,
});
const ALL_MET = reply({ "axis-tilt": "met", "direct-light": "met", "not-distance": "met" });

function context(online: boolean, answer: () => Promise<AiGradeResponse> = () => Promise.resolve(ALL_MET)) {
  const aiGrade = vi.fn<GradeContext["aiGrade"]>(answer);
  return { aiGrade, labs: stubLabHost, online };
}
const replying = (levels: Record<string, MarkLevel>) => context(true, () => Promise.resolve(reply(levels)));

const ai = (ctx: ReturnType<typeof context>, hints = 0, text = inRange) =>
  gradeFreeResponse(fixture, { text }, hints, ctx);

describe("scoreLevels", () => {
  const rubric = fixture.rubric;
  it("is 1 when everything is met", () => {
    expect(scoreLevels(rubric, { "axis-tilt": "met", "direct-light": "met", "not-distance": "met" })).toBe(1);
  });
  it("weights met, partial and not met by points: (3 + 1 + 0) / 6", () => {
    expect(
      scoreLevels(rubric, { "axis-tilt": "met", "direct-light": "partial", "not-distance": "not-met" }),
    ).toBeCloseTo(4 / 6);
  });
  it("caps at 0.5 when a required criterion is not met", () => {
    expect(scoreLevels(rubric, { "axis-tilt": "not-met", "direct-light": "met", "not-distance": "met" })).toBe(0.5);
  });
  it("keeps a lower score under the cap", () => {
    expect(
      scoreLevels(rubric, { "axis-tilt": "not-met", "direct-light": "partial", "not-distance": "not-met" }),
    ).toBeCloseTo(1 / 6);
  });
  it("does not cap for an optional criterion that is not met", () => {
    expect(scoreLevels(rubric, { "axis-tilt": "met", "direct-light": "met", "not-distance": "not-met" })).toBeCloseTo(
      5 / 6,
    );
  });
  it("counts a criterion without a level as not met, and a partial required one as uncapped", () => {
    expect(scoreLevels(rubric, {})).toBe(0);
    expect(scoreLevels(rubric, { "axis-tilt": "partial", "direct-light": "met", "not-distance": "met" })).toBeCloseTo(
      4.5 / 6,
    );
  });
});

describe("gradeFreeResponse with AI", () => {
  it("grades once with the rubric and the model answer", async () => {
    const ctx = context(true);
    const result = await ai(ctx);
    expect(ctx.aiGrade).toHaveBeenCalledTimes(1);
    expect(ctx.aiGrade).toHaveBeenCalledWith({
      activityType: "free_response",
      prompt: fixture.prompt,
      rubric: [
        { key: "axis-tilt", criterion: criterionText(0), points: 3 },
        { key: "direct-light", criterion: criterionText(1), points: 2 },
        { key: "not-distance", criterion: criterionText(2), points: 1 },
      ],
      referenceAnswer: fixture.modelAnswer,
      learnerAnswer: inRange,
    });
    expect(result).toMatchObject({
      rawScore: 1,
      score: 1,
      outcome: "correct",
      grader: "ai",
      graderModel: "grader-model",
      misconceptions: ["distance causes seasons"],
      reviewSeeds: [],
    });
    expect(result.items?.map((item) => item.itemKey)).toEqual(["axis-tilt", "direct-light", "not-distance"]);
  });

  it("scores by level and caps a missed required criterion", async () => {
    const result = await ai(replying({ "axis-tilt": "not-met", "direct-light": "met", "not-distance": "met" }));
    expect(result.rawScore).toBe(0.5);
    expect(result.outcome).toBe("partial");
    expect(result.items?.[0]).toEqual({
      itemKey: "axis-tilt",
      score: 0,
      correct: false,
      feedback: "comment on axis-tilt",
    });
  });

  it("treats criteria the grader left out as not met", async () => {
    const result = await ai(context(true, () => Promise.resolve(reply({}, { model: undefined }))));
    expect(result).toMatchObject({ rawScore: 0, outcome: "incorrect" });
    expect(result.items?.[0]).toEqual({ itemKey: "axis-tilt", score: 0, correct: false });
    expect(result.graderModel).toBeUndefined();
  });

  it("applies the hint penalty to the score only", async () => {
    const result = await ai(context(true), 2);
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(0.7);
    expect(result.outcome).toBe("partial");
  });

  it("lists the overall feedback, each criterion's level and comment, then the model answer last", async () => {
    const { feedback } = await ai(
      replying({ "axis-tilt": "met", "direct-light": "partial", "not-distance": "not-met" }),
    );
    const order = [
      "Overall feedback.",
      `**${criterionText(0)}** — Met: comment on axis-tilt`,
      `**${criterionText(1)}** — Partly met: comment on direct-light`,
      `**${criterionText(2)}** — Not met: comment on not-distance`,
      "**Model answer**",
    ].map((part) => feedback.indexOf(part));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(feedback.endsWith(fixture.modelAnswer)).toBe(true);
    expect(feedback).not.toMatch(/suggested length/);
  });

  it.each<[string, string, string]>([
    ["short", "one", "1 word"],
    ["long", Array.from({ length: 151 }, () => "w").join(" "), "151 words"],
  ])("notes a %s answer before the model answer", async (_name, text, count) => {
    const { feedback } = await ai(context(true), 0, text);
    expect(feedback).toContain(`Your answer was ${count}; the suggested length is 40–150.`);
    expect(feedback.indexOf("suggested length")).toBeLessThan(feedback.indexOf("**Model answer**"));
  });

  it.each<[string, () => ReturnType<typeof context>]>([
    ["offline", () => context(false)],
    ["when the call fails", () => context(true, () => Promise.reject(new Error("no network")))],
  ])("is pending and disputable %s", async (_name, make) => {
    const ctx = make();
    const result = await ai(ctx, 3);
    expect(result).toEqual<GradeResult>({
      rawScore: 0,
      score: 0,
      outcome: "pending",
      grader: "ai",
      canDispute: true,
      reviewSeeds: [],
      feedback: "Couldn't reach the grader — choose **Mark it myself** to grade your answer against the model answer.",
    });
    expect(ctx.aiGrade).toHaveBeenCalledTimes(ctx.online ? 1 : 0);
  });
});

describe("gradeFreeResponse in self mode", () => {
  it("scores the learner's marks without calling the grader, even online", async () => {
    const ctx = context(true);
    const result = await gradeFreeResponse(
      selfFixture,
      { text: inRange, selfMarks: { "axis-tilt": "met", "direct-light": "partial", "not-distance": "not-met" } },
      1,
      ctx,
    );
    expect(ctx.aiGrade).not.toHaveBeenCalled();
    expect(result.grader).toBe("self");
    expect(result.rawScore).toBeCloseTo(4 / 6);
    expect(result.score).toBeCloseTo((4 / 6) * 0.85);
    expect(result.misconceptions).toBeUndefined();
    expect(result.overriddenByLearner).toBeUndefined();
    expect(result.feedback.endsWith(fixture.modelAnswer)).toBe(true);
  });

  it("grades an answer with no marks as not met", async () => {
    const result = await gradeFreeResponse(selfFixture, { text: inRange }, 0, context(false));
    expect(result).toMatchObject({ rawScore: 0, outcome: "incorrect" });
  });
});

describe("feedbackFor", () => {
  it("ends a criterion with a full stop when it has no comment", () => {
    expect(feedbackFor(fixture, { "axis-tilt": "met" }, {}, undefined, inRange)).toContain("— Met.\n\n");
  });
});

describe("selfGradeSupport", () => {
  const disputed = (items: GradeResult["items"]): GradeResult => ({
    rawScore: 0,
    score: 0,
    outcome: "incorrect",
    ...(items ? { items } : {}),
    feedback: "",
    grader: "ai",
    reviewSeeds: [],
  });
  const start = (result: GradeResult) => selfGradeSupport.start(fixture, { text: "mine" }, result);

  it("seeds the marks from the grade's items", () => {
    expect(
      start(
        disputed([
          { itemKey: "axis-tilt", score: 1, correct: true },
          { itemKey: "direct-light", score: 0.5, correct: false },
          { itemKey: "not-distance", score: 0, correct: false },
        ]),
      ),
    ).toEqual({
      text: "mine",
      selfMarks: { "axis-tilt": "met", "direct-light": "partial", "not-distance": "not-met" },
    });
  });

  it("seeds nothing when the grade has no items", () => {
    expect(start(disputed(undefined))).toEqual({ text: "mine", selfMarks: {} });
  });

  it("has no score until every criterion is marked", () => {
    expect(selfGradeSupport.score(fixture, { text: "", selfMarks: {} })).toBeUndefined();
    expect(selfGradeSupport.score(fixture, { text: "" })).toBeUndefined();
    expect(
      selfGradeSupport.score(fixture, { text: "", selfMarks: { "axis-tilt": "met", "direct-light": "met" } }),
    ).toBeUndefined();
  });

  it("scores a complete set of marks", () => {
    const score = selfGradeSupport.score(fixture, {
      text: inRange,
      selfMarks: { "axis-tilt": "not-met", "direct-light": "met", "not-distance": "met" },
    });
    expect(score?.rawScore).toBe(0.5);
    expect(score?.items).toHaveLength(3);
    expect(score?.feedback.endsWith(fixture.modelAnswer)).toBe(true);
  });
});
