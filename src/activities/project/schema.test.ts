import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/project.json";
import { projectContentSchema, projectResponseSchema, validateProject, type ProjectContent } from "./schema";

const content = projectContentSchema.parse(validFixture); // rubric 5 + 8 + 7 = 20 points
const [text] = content.deliverables;
const [criterion] = content.rubric;
if (!text || !criterion) throw new Error("the fixture has no deliverable or criterion");

const paths = (change: Partial<ProjectContent>) => validateProject({ ...content, ...change }).map((i) => i.path);
const deliverables = (n: number) => Array.from({ length: n }, (_, i) => ({ ...text, key: `d${String(i)}` }));
const rubric = (n: number, points: number) =>
  Array.from({ length: n }, (_, i) => ({ ...criterion, key: `c${String(i)}`, points }));
const milestones = (n: number) => Array.from({ length: n }, (_, i) => `step ${String(i)}`);

describe("project schemas", () => {
  it("accepts the fixture", () => {
    expect(validateProject(content)).toEqual([]);
  });
  it("bounds points to 5..50 and estimatedSeconds to 10..14400", () => {
    const parse = (change: object) => projectContentSchema.safeParse({ ...validFixture, ...change }).success;
    expect(parse({ points: 4 })).toBe(false);
    expect(parse({ points: 51 })).toBe(false);
    expect(parse({ points: 50 })).toBe(true);
    expect(parse({ estimatedSeconds: 9 })).toBe(false);
    expect(parse({ estimatedSeconds: 14400 })).toBe(true);
    expect(parse({ estimatedSeconds: 14401 })).toBe(false);
  });
  it("needs 1 to 4 deliverables", () => {
    expect(paths({ deliverables: [] })).toContain("deliverables");
    expect(paths({ deliverables: deliverables(5) })).toContain("deliverables");
    expect(paths({ deliverables: deliverables(4) })).toEqual([]);
  });
  it("needs 3 to 8 criteria", () => {
    expect(paths({ rubric: rubric(2, 10) })).toEqual(["rubric"]);
    expect(paths({ rubric: rubric(9, 1), points: 9 })).toEqual(["rubric"]);
    expect(paths({ rubric: rubric(8, 1), points: 8 })).toEqual([]);
  });
  it("needs 2 to 5 milestones", () => {
    expect(paths({ milestones: milestones(1) })).toEqual(["milestones"]);
    expect(paths({ milestones: milestones(6) })).toEqual(["milestones"]);
    expect(paths({ milestones: milestones(5) })).toEqual([]);
  });
  it("needs rubric points to add up to points", () => {
    expect(paths({ points: 21 })).toEqual(["rubric"]);
  });
  it("rejects a repeated deliverable or rubric key", () => {
    expect(paths({ deliverables: [text, text] })).toEqual(["deliverables.1.key"]);
    expect(paths({ rubric: rubric(3, 1).map((c) => ({ ...c, key: "same" })), points: 3 })).toEqual([
      "rubric.1.key",
      "rubric.2.key",
    ]);
  });
  it("parses the spec's response shape", () => {
    expect(
      projectResponseSchema.safeParse({
        deliverables: {
          a: { text: "x" },
          b: { code: { language: "ts", content: "x" } },
          c: { file: { name: "f", mediaId: "m" } },
        },
      }).success,
    ).toBe(true);
  });
});
