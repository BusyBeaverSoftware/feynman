import { describe, expect, it } from "vitest";
import d2 from "./fixtures/lesson.d2.json";
import d3 from "./fixtures/lesson.d3.json";
import { lessonSchemaForDepth } from "./schema";

const accepts = (lesson: unknown, depth: 1 | 2 | 3) => lessonSchemaForDepth(depth).safeParse(lesson).success;
const withBlock = (block: unknown) => ({ ...d2, blocks: [block] });

describe("lessonSchemaForDepth", () => {
  it("parses the valid fixtures without losing anything", () => {
    expect(lessonSchemaForDepth(2).parse(d2)).toEqual(d2);
    expect(lessonSchemaForDepth(3).parse(d3)).toEqual(d3);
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
