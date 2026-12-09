import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import type { AiGradeResponse, GradeContext } from "../core/types";
import validFixture from "./fixtures/project.json";
import { buildRequest, gradeProject } from "./grade";
import { projectContentSchema, type ProjectContent, type ProjectResponse } from "./schema";

const content = projectContentSchema.parse(validFixture); // income 5, fixed 8, balance 7
const response: ProjectResponse = {
  deliverables: { plan: { text: "My plan." }, calc: { code: { language: "python", content: "print(1)" } } },
};
type Level = AiGradeResponse["criteria"][number]["level"];

const reply = (levels: Record<string, Level>): AiGradeResponse => ({
  criteria: Object.entries(levels).map(([key, level]) => ({ key, level, comment: `comment on ${key}` })),
  overallFeedback: "Overall.",
  misconceptions: ["m"],
  model: "grader-model",
});
function context(online: boolean, answer: () => Promise<AiGradeResponse>) {
  return { aiGrade: vi.fn<GradeContext["aiGrade"]>(answer), labs: stubLabHost, online };
}
const replying = (levels: Record<string, Level>) => context(true, () => Promise.resolve(reply(levels)));

describe("gradeProject", () => {
  it("scores partial and missing levels with no required cap", async () => {
    const ctx = replying({ income: "met", fixed: "partial" }); // (5 + 4 + 0) / 20
    const result = await gradeProject(content, response, 0, ctx);
    expect(result.rawScore).toBeCloseTo(9 / 20);
    expect(result).toMatchObject({ outcome: "partial", grader: "ai", graderModel: "grader-model", reviewSeeds: [] });
    expect(result.items).toEqual([
      { itemKey: "income", score: 1, correct: true, feedback: "comment on income" },
      { itemKey: "fixed", score: 0.5, correct: false, feedback: "comment on fixed" },
      { itemKey: "balance", score: 0, correct: false },
    ]);
  });
  it("lists every criterion with its level word and comment", async () => {
    const { feedback } = await gradeProject(content, response, 0, replying({ income: "met", fixed: "partial" }));
    expect(feedback).toContain("Overall.");
    expect(feedback).toContain("**Lists every source of income.** — Met: comment on income");
    expect(feedback).toContain("**Separates fixed from variable costs.** — Partly met: comment on fixed");
    expect(feedback).toContain("**Shows that income covers costs.** — Not met.");
  });
  it("leaves out an empty overall feedback", async () => {
    const ctx = context(true, () => Promise.resolve({ ...reply({ income: "met" }), overallFeedback: "" }));
    const { feedback } = await gradeProject(content, response, 0, ctx);
    expect(feedback.startsWith("**Lists every source of income.**")).toBe(true);
  });
  it("applies the hint penalty", async () => {
    const result = await gradeProject(content, response, 1, replying({ income: "met", fixed: "met", balance: "met" }));
    expect(result.rawScore).toBe(1);
    expect(result.score).toBeCloseTo(0.85);
    expect(result.outcome).toBe("partial");
  });
  it("is pending and disputable offline, without calling the grader", async () => {
    const ctx = replying({});
    ctx.online = false;
    const result = await gradeProject(content, response, 0, ctx);
    expect(ctx.aiGrade).not.toHaveBeenCalled();
    expect(result).toMatchObject({ outcome: "pending", canDispute: true, grader: "ai" });
  });
  it("is pending when the grader rejects", async () => {
    const ctx = context(true, () => Promise.reject(new Error("down")));
    const result = await gradeProject(content, response, 0, ctx);
    expect(ctx.aiGrade).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ outcome: "pending", canDispute: true });
    expect(result.feedback).toContain("graded the next time Feynman starts online");
  });
});

describe("buildRequest", () => {
  it("carries the brief, deliverables, rubric and each answer, with no reference answer", async () => {
    const request = await buildRequest(content, response);
    expect(request.activityType).toBe("project");
    expect(request.prompt).toContain(content.brief);
    expect(request.prompt).toContain("plan: A written budget plan");
    expect(request.prompt).toContain("calc: A script that totals the budget");
    expect(request.rubric).toEqual(content.rubric);
    expect("referenceAnswer" in request).toBe(false);
    expect(request.learnerAnswer).toBe(
      "## A written budget plan\n\nMy plan.\n\n## A script that totals the budget\n\n```python\nprint(1)\n```",
    );
  });
  it("writes an unanswered text and code deliverable as empty", async () => {
    expect((await buildRequest(content, { deliverables: {} })).learnerAnswer).toBe(
      "## A written budget plan\n\n\n\n## A script that totals the budget\n\n```\n\n```",
    );
  });
  describe("a file deliverable", () => {
    const withFile: ProjectContent = {
      ...content,
      deliverables: [{ key: "doc", description: "A file", kind: "file" }],
    };
    const attached: ProjectResponse = { deliverables: { doc: { file: { name: "notes.txt", mediaId: "m1" } } } };
    const answer = async (ctx: Parameters<typeof buildRequest>[2]) =>
      (await buildRequest(withFile, attached, ctx)).learnerAnswer;
    const unreadable = "## A file\n\nFile: notes.txt\n(not readable as text; listed by name only)";

    it("puts a readable file's text in a fence under its name", async () => {
      const readMediaText = vi.fn().mockResolvedValue("hello\nworld");
      expect(await answer({ readMediaText })).toBe("## A file\n\nFile: notes.txt\n```\nhello\nworld\n```");
      expect(readMediaText).toHaveBeenCalledWith("m1");
    });
    it("lists an unreadable file by name only", async () => {
      expect(await answer({ readMediaText: () => Promise.resolve(null) })).toBe(unreadable);
    });
    it("treats a missing or rejecting reader as unreadable", async () => {
      expect(await answer({})).toBe(unreadable);
      expect(await answer(undefined)).toBe(unreadable);
      expect(await answer({ readMediaText: () => Promise.reject(new Error("gone")) })).toBe(unreadable);
    });
    it("says so when no file is attached", async () => {
      expect((await buildRequest(withFile, { deliverables: {} })).learnerAnswer).toBe(
        "## A file\n\n(no file attached)",
      );
    });
  });
});
