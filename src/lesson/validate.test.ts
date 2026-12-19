import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityContentBase, ValidationIssue } from "../activities/core/types";
import { createInProcessSimSandbox } from "../labs/testing";
import d2 from "./fixtures/lesson.d2.json";
import tooMany from "./fixtures/lesson.d2.too-many-activities.json";
import d3 from "./fixtures/lesson.d3.json";
import d4 from "./fixtures/lesson.d4.json";
import d5 from "./fixtures/lesson.d5.json";
import { validateLesson, validateLessonWithRuntime } from "./validate";

type RuntimeValidate = (content: ActivityContentBase<string>) => Promise<ValidationIssue[]>;

/** No registered plugin has a `runtimeValidate` yet, so these tests give the mcq plugin this one. */
const runtimeValidate = vi.hoisted(() => vi.fn<RuntimeValidate>());

vi.mock("../activities/registry", async (importOriginal) => {
  const registry = await importOriginal<typeof import("../activities/registry")>();
  return {
    ...registry,
    getPlugin: (type: string) => {
      const plugin = registry.getPlugin(type);
      return plugin && type === "mcq" ? { ...plugin, runtimeValidate } : plugin;
    },
  };
});

const mcq = {
  type: "mcq",
  key: "q",
  prompt: "p",
  objectiveKeys: ["o"],
  difficulty: 1,
  bloom: "remember",
  points: 1,
  hints: [],
  explanation: "e",
  estimatedSeconds: 30,
  options: [
    { key: "a", text: "Same", correct: true, rationale: "r" },
    { key: "b", text: "Other", correct: false, rationale: "r" },
    { key: "c", text: "Same", correct: false, rationale: "r" },
  ],
  multipleCorrect: false,
  shuffle: true,
};
const lesson = (...blocks: unknown[]) => ({
  title: "t",
  summary: "s",
  objectives: [{ key: "o", text: "Explain o." }],
  blocks,
});
const inline = (activity: unknown) => ({ kind: "activity", activity });
const assessment = (...activities: unknown[]) => ({ kind: "assessment", title: "t", activities, passThreshold: 0.7 });
/** The errors about particular blocks, leaving out the lesson-wide count errors these small lessons also have. */
const blockErrors = (raw: unknown) => validateLesson(raw, 3).errors.filter((issue) => issue.path !== "/blocks");

describe("validateLesson", () => {
  it("accepts the valid fixtures", () => {
    expect(validateLesson(d2, 2)).toEqual({ errors: [], warnings: [] });
    expect(validateLesson(d3, 3)).toEqual({ errors: [], warnings: [] });
    expect(validateLesson(d4, 4)).toEqual({ errors: [], warnings: [] });
    expect(validateLesson(d5, 5)).toEqual({ errors: [], warnings: [] });
  });

  it("appends the depth checks", () => {
    const { errors, warnings } = validateLesson(tooMany, 2);
    expect(errors).toEqual([
      { path: "/blocks", message: "Depth 2 needs 2 to 3 inline activities, not 5." },
      {
        path: "/blocks",
        message:
          "Depth 2 needs at least 2 visuals (diagram, illustration, animation, chart, image or video blocks), not 0.",
      },
    ]);
    expect(warnings).toHaveLength(2); // too few words and no worked example
  });

  it("reports schema failures as JSON pointers and stops there", () => {
    const raw = lesson({ kind: "text", markdown: 1, narrate: true }, inline({ ...mcq, options: [] }));
    const { errors, warnings } = validateLesson(raw, 3);
    expect(errors.map((issue) => issue.path)).toEqual(["/blocks/0/markdown", "/blocks/1/activity/options"]);
    expect(warnings).toEqual([]);
  });

  it("reports an illustration's SVG problems at its svg field", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><script/></svg>';
    const { errors } = validateLesson(lesson({ kind: "illustration", svg, alt: "a", caption: "c" }), 3);
    expect(errors).toEqual([
      { path: "/blocks/0/svg", message: "<script> is not allowed; draw with shapes, paths and text." },
    ]);
  });

  it("reports a value that is not a lesson at all", () => {
    expect(validateLesson(null, 2).errors.map((issue) => issue.path)).toEqual(["/"]);
  });

  it("rewrites plugin issue paths for inline and assessment activities", () => {
    const raw = lesson(inline(mcq), assessment({ ...mcq, key: "r" }));
    expect(blockErrors(raw)).toEqual([
      { path: "/blocks/0/activity/options/2/text", message: "Two options have the same text." },
      { path: "/blocks/1/activities/0/options/2/text", message: "Two options have the same text." },
    ]);
  });

  it("rejects an activity key used twice anywhere in the lesson", () => {
    const valid = { ...mcq, options: mcq.options.slice(0, 2) };
    expect(blockErrors(lesson(inline(valid), assessment(valid)))).toEqual([
      { path: "/blocks/1/activities/0/key", message: 'The activity key "q" is used more than once.' },
    ]);
  });

  it("rejects an objective key the lesson does not have", () => {
    const activity = { ...mcq, options: mcq.options.slice(0, 2), objectiveKeys: ["o", "missing"] };
    expect(blockErrors(lesson(inline(activity)))).toEqual([
      { path: "/blocks/0/activity/objectiveKeys/1", message: 'The lesson has no objective "missing".' },
    ]);
  });
});

describe("validateLessonWithRuntime", () => {
  const env = { createSandbox: createInProcessSimSandbox };
  const valid = { ...mcq, options: mcq.options.slice(0, 2) };
  const errorsFor = async (raw: unknown) =>
    (await validateLessonWithRuntime(raw, 3, env)).errors.filter((issue) => issue.path !== "/blocks");

  beforeEach(() => {
    runtimeValidate.mockReset();
    runtimeValidate.mockImplementation((content) =>
      Promise.resolve([{ path: "options.1.text", message: `ran ${content.key}` }]),
    );
  });

  it("reports a plugin's runtime issues at the activity's JSON pointer", async () => {
    const raw = lesson(inline(valid), assessment({ ...valid, key: "r" }));
    await expect(errorsFor(raw)).resolves.toEqual([
      { path: "/blocks/0/activity/options/1/text", message: "ran q" },
      { path: "/blocks/1/activities/0/options/1/text", message: "ran r" },
    ]);
    expect(runtimeValidate).toHaveBeenCalledWith(valid, env);
  });

  it("skips an activity that has errors already, and only that one", async () => {
    const raw = lesson(assessment({ ...mcq, key: "bad" }, valid));
    await expect(errorsFor(raw)).resolves.toEqual([
      { path: "/blocks/0/activities/0/options/2/text", message: "Two options have the same text." },
      { path: "/blocks/0/activities/1/options/1/text", message: "ran q" },
    ]);
    expect(runtimeValidate).toHaveBeenCalledTimes(1);
  });

  it("runs one activity at a time", async () => {
    let running = 0;
    let most = 0;
    runtimeValidate.mockImplementation(async () => {
      most = Math.max(most, (running += 1));
      await new Promise((resolve) => setTimeout(resolve, 0));
      running -= 1;
      return [];
    });
    await errorsFor(lesson(inline(valid), inline({ ...valid, key: "r" })));
    expect(runtimeValidate).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it("gives validateLesson's answer for a lesson that does not parse", async () => {
    await expect(validateLessonWithRuntime(null, 3, env)).resolves.toEqual(validateLesson(null, 3));
    expect(runtimeValidate).not.toHaveBeenCalled();
  });

  it("keeps validateLesson's warnings, and adds nothing for plugins without the hook", async () => {
    await expect(validateLessonWithRuntime(tooMany, 2, env)).resolves.toMatchObject({
      warnings: validateLesson(tooMany, 2).warnings,
    });
    runtimeValidate.mockResolvedValue([]);
    await expect(validateLessonWithRuntime(d3, 3, env)).resolves.toEqual({ errors: [], warnings: [] });
  });
});
