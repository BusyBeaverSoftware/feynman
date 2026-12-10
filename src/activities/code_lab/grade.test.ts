import { describe, expect, it, vi } from "vitest";
import type { LabRuntimeHost, LabTestResult } from "../../labs/host";
import { stubLabHost } from "../../labs/testing";
import type { AiGradeResponse, GradeContext } from "../core/types";
import validFixture from "./fixtures/code_lab.json";
import { gradeCodeLab } from "./grade";
import { codeLabContentSchema, type CodeLabContent, type CodeLabResponse } from "./schema";

const content = codeLabContentSchema.parse(validFixture);
const [main, solution] = content.files;
if (!main || !solution) throw new Error("the fixture is missing a file");

const reply: AiGradeResponse = {
  criteria: [
    { key: "style", level: "not-met", comment: "" },
    { key: "approach", level: "not-met", comment: "" },
  ],
  overallFeedback: "Prefer reduce.",
  misconceptions: [],
  model: "grader-model",
};

/** A run in which exactly the tests in `passing` pass. */
const ran = (passing: string[]): LabTestResult => ({
  results: content.tests.map(({ key }) =>
    passing.includes(key) ? { testId: key, passed: true } : { testId: key, passed: false, message: `${key} broke` },
  ),
  timedOut: false,
});

interface Options {
  run?: () => Promise<LabTestResult>;
  online?: boolean;
  answer?: () => Promise<AiGradeResponse>;
}

function context({ run, online = true, answer = () => Promise.resolve(reply) }: Options = {}) {
  const test = vi.fn<LabRuntimeHost["test"]>(run ?? (() => Promise.resolve(ran(["mixed", "empty", "from-input"]))));
  const aiGrade = vi.fn<GradeContext["aiGrade"]>(answer);
  return { aiGrade, labs: { ...stubLabHost, test }, test, online };
}
const passing = (keys: string[], options: Options = {}) =>
  context({ ...options, run: () => Promise.resolve(ran(keys)) });

const response: CodeLabResponse = { files: { "solution.js": "function sumEvens() {}" }, runs: 2 };

const grade = (ctx: GradeContext, hintsUsed = 0, lab: CodeLabContent = content) =>
  gradeCodeLab(lab, response, hintsUsed, ctx);

describe("gradeCodeLab", () => {
  it.each<[string, string[], number, string]>([
    ["every test", ["mixed", "empty", "from-input"], 1, "correct"],
    ["no test", [], 0, "incorrect"],
    ["some tests", ["mixed", "from-input"], 0.8, "partial"],
  ])("scores %s as the sum of the weights", async (_name, keys, rawScore, outcome) => {
    const result = await grade(passing(keys));
    expect(result.rawScore).toBeCloseTo(rawScore);
    expect(result).toMatchObject({ outcome, grader: "runtime", reviewSeeds: [] });
    expect(result.canDispute).toBeUndefined();
    expect(result.graderModel).toBeUndefined();
  });

  it("never scores more than 1", async () => {
    const lab = { ...content, tests: content.tests.map((test) => ({ ...test, weight: 0.3334 })) };
    await expect(grade(context(), 0, lab)).resolves.toMatchObject({ rawScore: 1 });
  });

  it("applies the hint penalty", async () => {
    const result = await grade(context(), 2);
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(0.7);
    expect(result.outcome).toBe("partial");
  });

  it("gives one item per test, with the message of a failed visible test only", async () => {
    const result = await grade(passing(["empty"], { online: false }));
    expect(result.items).toStrictEqual([
      { itemKey: "mixed", score: 0, correct: false, feedback: "mixed broke" },
      { itemKey: "empty", score: 1, correct: true },
      { itemKey: "from-input", score: 0, correct: false },
    ]);
    expect(result.feedback).toBe("1 of 3 tests passed");
  });

  it("runs the learner's editable files over the starter files, ignoring other paths", async () => {
    const ctx = context();
    const files = { "solution.js": "mine", "main.js": "tampered", "extra.js": "added" };
    await gradeCodeLab(content, { files, runs: 0 }, 0, ctx);
    expect(ctx.test.mock.calls).toMatchObject([
      [
        {
          runtime: "javascript",
          entry: "main.js",
          setup: undefined,
          tests: [{ testId: "mixed" }, { testId: "empty" }, { testId: "from-input" }],
        },
      ],
    ]);
    expect(ctx.test.mock.calls[0]?.[0].files).toEqual({ "main.js": main.content, "solution.js": "mine" });
  });

  it("runs the starter version of a file the response leaves out", async () => {
    const ctx = context();
    await gradeCodeLab(content, { files: {}, runs: 0 }, 0, ctx);
    expect(ctx.test.mock.calls[0]?.[0].files["solution.js"]).toBe(solution.content);
  });

  it.each<[string, () => Promise<LabTestResult>, string]>([
    [
      "times out",
      () => Promise.resolve({ ...ran(["mixed", "empty", "from-input"]), timedOut: true }),
      "The test run timed out.",
    ],
    ["is rejected", () => Promise.reject(new Error("lab host disposed")), "The test run failed."],
  ])("fails every test when the run %s", async (_name, run, problem) => {
    const result = await grade(context({ run, online: false }));
    expect(result).toMatchObject({ rawScore: 0, outcome: "incorrect", feedback: `${problem}\n\n0 of 3 tests passed` });
    expect(result.items?.map(({ correct }) => correct)).toEqual([false, false, false]);
  });

  it("appends the AI's notes without changing the score", async () => {
    const result = await grade(passing(["mixed"]));
    expect(result.rawScore).toBe(0.5);
    expect(result.feedback).toBe("1 of 3 tests passed\n\n### Style notes\n\nPrefer reduce.");
    expect(result.grader).toBe("runtime");
  });

  it.each<[string, Options, number]>([
    ["offline, without a call", { online: false }, 0],
    ["when the AI call is rejected", { answer: () => Promise.reject(new Error("no key")) }, 1],
  ])("gives the same score and no notes %s", async (_name, options, calls) => {
    const ctx = passing(["mixed"], options);
    const result = await grade(ctx);
    expect(result).toMatchObject({ rawScore: 0.5, score: 0.5, feedback: "1 of 3 tests passed" });
    expect(ctx.aiGrade).toHaveBeenCalledTimes(calls);
  });

  it("sends the grader the instructions and editable files, and nothing that gives away the answer", async () => {
    const secret = { code: "SECRET code", stdin: "SECRET stdin", expectedStdout: "SECRET stdout" };
    const lab: CodeLabContent = {
      ...content,
      tests: content.tests.map((test) => ({ ...test, ...secret })),
      referenceSolution: [{ path: solution.path, content: "SECRET reference" }],
    };
    const ctx = context();
    await grade(ctx, 0, lab);
    expect(ctx.aiGrade.mock.calls).toStrictEqual([
      [
        {
          activityType: "code_lab",
          prompt: content.instructions,
          rubric: [
            { key: "style", criterion: expect.any(String) as string, points: 1 },
            { key: "approach", criterion: expect.any(String) as string, points: 1 },
          ],
          learnerAnswer: "// solution.js\nfunction sumEvens() {}",
        },
      ],
    ]);
    expect(JSON.stringify(ctx.aiGrade.mock.calls)).not.toContain("SECRET");
  });
});
