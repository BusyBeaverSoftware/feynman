import { describe, expect, it } from "vitest";
import plan4 from "./fixtures/course-plan.d4.json";
import plan5 from "./fixtures/course-plan.d5.json";
import d2 from "./fixtures/lesson.d2.json";
import d3 from "./fixtures/lesson.d3.json";
import d4 from "./fixtures/lesson.d4.json";
import d5 from "./fixtures/lesson.d5.json";
import { coursePlanSchemaForDepth, lessonSchemaForDepth } from "./schema";

const accepts = (lesson: unknown, depth: 1 | 2 | 3) => lessonSchemaForDepth(depth).safeParse(lesson).success;
const withBlock = (block: unknown) => ({ ...d2, blocks: [block] });

describe("lessonSchemaForDepth", () => {
  it("parses the valid fixtures without losing anything", () => {
    expect(lessonSchemaForDepth(2).parse(d2)).toEqual(d2);
    expect(lessonSchemaForDepth(3).parse(d3)).toEqual(d3);
    expect(lessonSchemaForDepth(4).parse(d4)).toEqual(d4);
    expect(lessonSchemaForDepth(5).parse(d5)).toEqual(d5);
  });

  it("limits activities to the depth's types", () => {
    const matching = d3.blocks.find((block) => block.activity?.type === "matching");
    expect(accepts(withBlock(matching), 3)).toBe(true);
    expect(accepts(withBlock(matching), 2)).toBe(false);
  });

  it("allows no activity at depth 1", () => {
    const activity = d2.blocks.find((block) => block.kind === "activity");
    expect(accepts(withBlock(activity), 1)).toBe(false);
    expect(accepts(withBlock({ kind: "text", markdown: "Hi", narrate: false }), 1)).toBe(true);
  });

  it("accepts an image block", () => {
    const request = { query: "pixels", alt: "Subpixels", purpose: "factual", allowGenerated: false };
    expect(accepts(withBlock({ kind: "image", request }), 2)).toBe(true);
    expect(accepts(withBlock({ kind: "image", request: { ...request, purpose: "decorative" } }), 2)).toBe(false);
  });

  it("rejects a bad objective key", () => {
    for (const key of ["Has Space", "", "a".repeat(41)]) {
      expect(accepts({ ...d2, objectives: [{ key, text: "t" }] }, 2)).toBe(false);
    }
  });

  it("limits the summary to 100 words", () => {
    expect(accepts({ ...d2, summary: "word ".repeat(100) }, 2)).toBe(true);
    expect(accepts({ ...d2, summary: "word ".repeat(101) }, 2)).toBe(false);
  });

  it.each([
    [0.49, false],
    [0.5, true],
    [0.9, true],
    [0.91, false],
  ])("bounds passThreshold: %f", (passThreshold, valid) => {
    expect(accepts(withBlock({ kind: "assessment", title: "t", activities: [], passThreshold }), 2)).toBe(valid);
  });

  it("rejects an unknown block kind", () => {
    expect(accepts(withBlock({ kind: "poll" }), 2)).toBe(false);
  });
});

describe("coursePlanSchemaForDepth", () => {
  const acceptsPlan = (plan: unknown, depth: 4 | 5) => coursePlanSchemaForDepth(depth).safeParse(plan).success;

  it("parses the fixtures without losing anything", () => {
    expect(coursePlanSchemaForDepth(4).parse(plan4)).toEqual(plan4);
    expect(coursePlanSchemaForDepth(5).parse(plan5)).toEqual(plan5);
  });

  it("takes only its own depth", () => {
    expect(acceptsPlan(plan4, 5)).toBe(false);
    expect(acceptsPlan(plan5, 4)).toBe(false);
  });

  it("makes the project optional at depth 5 and absent at depth 4", () => {
    expect(acceptsPlan({ ...plan5, project: undefined }, 5)).toBe(true);
    // An unknown property is stripped here and rejected by the JSON Schema.
    expect(coursePlanSchemaForDepth(4).parse({ ...plan4, project: plan5.project })).toEqual(plan4);
  });

  it("rejects an activity type the depth does not allow", () => {
    const lesson = { title: "t", objectiveKeys: [], plannedActivityTypes: ["code_lab"], estimatedMinutes: 5 };
    expect(acceptsPlan({ ...plan4, modules: [{ title: "m", lessons: [lesson] }] }, 4)).toBe(false);
  });

  it("limits the summary to 80 words", () => {
    expect(acceptsPlan({ ...plan4, summary: "word ".repeat(80) }, 4)).toBe(true);
    expect(acceptsPlan({ ...plan4, summary: "word ".repeat(81) }, 4)).toBe(false);
  });
});
