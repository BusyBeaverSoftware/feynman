import { describe, expect, it } from "vitest";
import d2 from "./fixtures/lesson.d2.json";
import tooMany from "./fixtures/lesson.d2.too-many-activities.json";
import d3 from "./fixtures/lesson.d3.json";
import { validateLesson } from "./validate";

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
  });

  it("appends the depth checks", () => {
    const { errors, warnings } = validateLesson(tooMany, 2);
    expect(errors).toEqual([{ path: "/blocks", message: "Depth 2 needs 2 to 3 inline activities, not 5." }]);
    expect(warnings).toHaveLength(2); // too few words and no worked example
  });

  it("reports schema failures as JSON pointers and stops there", () => {
    const raw = lesson({ kind: "text", markdown: 1, narrate: true }, inline({ ...mcq, options: [] }));
    const { errors, warnings } = validateLesson(raw, 3);
    expect(errors.map((issue) => issue.path)).toEqual(["/blocks/0/markdown", "/blocks/1/activity/options"]);
    expect(warnings).toEqual([]);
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
