import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import type { AiGradeResponse, GradeContext } from "../core/types";
import validFixture from "./fixtures/simulation_lab.json";
import { gradeSimulationLab } from "./grade";
import { simulationLabContentSchema, type SimulationLabContent, type SimulationLabResponse } from "./schema";

const fixture = simulationLabContentSchema.parse(validFixture);
const task = (key: string, weight: number) => ({ key, prompt: "p", weight, check: "true" });
/** Three tasks and an observation prompt. */
const observed: SimulationLabContent = { ...fixture, tasks: [task("a", 0.5), task("b", 0.3), task("c", 0.2)] };
const plain: SimulationLabContent = { ...observed, observationPrompt: undefined };

type Level = AiGradeResponse["criteria"][number]["level"];
const reply = (accurate: Level, explains: Level): AiGradeResponse => ({
  criteria: [
    { key: "accurate", level: accurate, comment: "" },
    { key: "explains", level: explains, comment: "" },
  ],
  overallFeedback: "The grader's view.",
  misconceptions: [],
  model: "grader-model",
});

function context(online = true, answer: () => Promise<AiGradeResponse> = () => Promise.resolve(reply("met", "met"))) {
  const aiGrade = vi.fn<GradeContext["aiGrade"]>(answer);
  return { aiGrade, labs: stubLabHost, online };
}

const response = (done: string[], observation?: string): SimulationLabResponse => ({
  completedTasks: Object.fromEntries(done.map((key) => [key, { atTick: 1, params: {} }])),
  observation,
});

const UNGRADED = "Couldn't grade the observation offline — Disagree to self-grade";

describe("gradeSimulationLab without an observation prompt", () => {
  it.each<[string, string[], number, string]>([
    ["every task", ["a", "b", "c"], 1, "correct"],
    ["no task", [], 0, "incorrect"],
    ["some tasks", ["a", "c"], 0.7, "partial"],
    ["unknown keys, which count for nothing", ["b", "zzz"], 0.3, "partial"],
  ])("scores %s as the sum of the weights", async (_name, done, rawScore, outcome) => {
    const ctx = context();
    const result = await gradeSimulationLab(plain, response(done, "ignored"), 0, ctx);
    expect(result.rawScore).toBeCloseTo(rawScore);
    expect(result).toMatchObject({ outcome, grader: "runtime", reviewSeeds: [] });
    expect(result.canDispute).toBeUndefined();
    expect(result.graderModel).toBeUndefined();
    expect(ctx.aiGrade).not.toHaveBeenCalled();
  });

  it("gives one item per task, and says how many were completed", async () => {
    const result = await gradeSimulationLab(plain, response(["b"]), 0, context());
    expect(result.items).toEqual([
      { itemKey: "a", score: 0, correct: false },
      { itemKey: "b", score: 1, correct: true },
      { itemKey: "c", score: 0, correct: false },
    ]);
    expect(result.feedback).toBe("You completed 1 of 3 tasks.");
  });

  it.each([0.6, -0.6])("keeps the score in 0..1 when the weights are off by %d", async (weight) => {
    const content = { ...plain, tasks: [task("a", weight), task("b", weight)] };
    const { rawScore } = await gradeSimulationLab(content, response(["a", "b"]), 0, context());
    expect(rawScore).toBe(weight > 0 ? 1 : 0);
  });
});

describe("gradeSimulationLab with an observation prompt", () => {
  it.each<[Level, Level, number]>([
    ["met", "met", 1],
    ["met", "partial", 0.75],
    ["partial", "partial", 0.5],
    ["met", "not-met", 0.5],
    ["not-met", "not-met", 0],
  ])("scales the tasks by 0.8 and adds 0.2 of an observation graded %s and %s", async (first, second, share) => {
    const ctx = context(true, () => Promise.resolve(reply(first, second)));
    const result = await gradeSimulationLab(observed, response(["a"], "It settled."), 0, ctx);
    expect(result.rawScore).toBeCloseTo(0.8 * 0.5 + 0.2 * share);
    expect(result).toMatchObject({ grader: "ai", graderModel: "grader-model", feedback: "The grader's view." });
    expect(result.canDispute).toBeUndefined();
    expect(result.items?.at(-1)).toEqual({
      itemKey: "observation",
      score: share,
      correct: share === 1,
      feedback: "The grader's view.",
    });
  });

  it("is correct with every task and a full observation", async () => {
    const result = await gradeSimulationLab(observed, response(["a", "b", "c"], "x"), 0, context());
    expect(result).toMatchObject({ rawScore: 1, score: 1, outcome: "correct" });
  });

  it("asks the grader once, with the two-criterion rubric", async () => {
    const ctx = context();
    await gradeSimulationLab(observed, response([], "It settled."), 0, ctx);
    expect(ctx.aiGrade.mock.calls).toEqual([
      [
        {
          activityType: "simulation_lab",
          prompt: `${observed.prompt}\n\n${String(observed.observationPrompt)}`,
          rubric: [
            { key: "accurate", criterion: "accurately describes what the simulation shows", points: 1 },
            { key: "explains", criterion: "explains why, using the lesson's concept", points: 1 },
          ],
          referenceAnswer: observed.explanation,
          learnerAnswer: "It settled.",
        },
      ],
    ]);
  });

  it("counts a criterion the grader left out as not met", async () => {
    const partial = { ...reply("met", "met"), criteria: reply("met", "met").criteria.slice(0, 1) };
    const ctx = context(true, () => Promise.resolve(partial));
    const result = await gradeSimulationLab(observed, response([], "x"), 0, ctx);
    expect(result.rawScore).toBeCloseTo(0.1);
  });

  it.each([undefined, "", "  \n "])("scores the observation %j as 0 without a call", async (observation) => {
    const ctx = context();
    const result = await gradeSimulationLab(observed, response(["a", "b", "c"], observation), 0, ctx);
    expect(result.rawScore).toBeCloseTo(0.8);
    expect(result).toMatchObject({ grader: "runtime", feedback: "You completed 3 of 3 tasks." });
    expect(result.canDispute).toBeUndefined();
    expect(ctx.aiGrade).not.toHaveBeenCalled();
  });

  it.each<[string, ReturnType<typeof context>, number]>([
    ["offline", context(false), 0],
    ["when the call fails", context(true, () => Promise.reject(new Error("no key"))), 1],
  ])("offers a dispute %s", async (_name, ctx, calls) => {
    const result = await gradeSimulationLab(observed, response(["a"], "x"), 0, ctx);
    expect(result.rawScore).toBeCloseTo(0.4);
    expect(result).toMatchObject({ grader: "runtime", canDispute: true, feedback: UNGRADED });
    expect(result.graderModel).toBeUndefined();
    expect(ctx.aiGrade).toHaveBeenCalledTimes(calls);
  });

  it("applies the hint penalty", async () => {
    const result = await gradeSimulationLab(observed, response(["a", "b", "c"], "x"), 2, context());
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(0.7);
    expect(result.outcome).toBe("partial");
  });
});
