import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Attempt, PendingAttempt } from "../../ipc/types";
import { definePlugin } from "../registry";
import { regradePendingAttempts } from "./regradePending";
import { fixtureContent, fixturePlugin, type FixtureContent, type FixtureResponse } from "./testFixturePlugin";
import type { ActivityPlugin, GradeContext, GradeResult } from "./types";

const graded = (outcome: GradeResult["outcome"]): GradeResult => ({
  rawScore: 1,
  score: 1,
  outcome,
  feedback: "ok",
  grader: "ai",
  reviewSeeds: [],
});

function pending(activityId: string, attemptNumber: number, content: unknown = fixtureContent): PendingAttempt {
  const attempt: Attempt = {
    id: `${activityId}-${String(attemptNumber)}`,
    activityId,
    attemptNumber,
    responseJson: { text: "x" },
    hintsUsed: 2,
    confidence: null,
    startedAt: "2026-01-01T00:00:00.000Z",
    submittedAt: "2026-01-01T00:00:05.000Z",
    resultJson: graded("pending"),
    score: null,
    outcome: "pending",
  };
  return { attempt, contentJson: content };
}

const grade = vi.fn<(...args: unknown[]) => Promise<GradeResult>>();
const dispose = vi.fn();
const ctx = { labs: { dispose } } as unknown as GradeContext;
const list = vi.fn<() => Promise<PendingAttempt[]>>();
const update = vi.fn();

function run(online = true) {
  return regradePendingAttempts({
    listPendingAttempts: list,
    updateAttemptResult: update,
    createGradeContext: () => ctx,
    resolvePlugin: (type) =>
      type === "fixture"
        ? definePlugin<FixtureContent, FixtureResponse>({ ...fixturePlugin, grade } satisfies ActivityPlugin<
            FixtureContent,
            FixtureResponse
          >)
        : undefined,
    online: () => online,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  update.mockResolvedValue(undefined);
});

describe("regradePendingAttempts", () => {
  it("does nothing offline", async () => {
    list.mockResolvedValue([pending("a", 1)]);

    await run(false);

    expect(list).not.toHaveBeenCalled();
    expect(grade).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("stores the result of a pending attempt that now grades", async () => {
    list.mockResolvedValue([pending("a", 3)]);
    const result = graded("correct");
    grade.mockResolvedValue(result);

    await run();

    expect(grade).toHaveBeenCalledWith(fixtureContent, { text: "x" }, 2, ctx);
    expect(update).toHaveBeenCalledWith("a", 3, { resultJson: result, score: 1, outcome: "correct" });
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("leaves an attempt that is still pending, and one that fails, without stopping the others", async () => {
    list.mockResolvedValue([pending("a", 1), pending("b", 1), pending("c", 1)]);
    grade
      .mockResolvedValueOnce(graded("pending"))
      .mockRejectedValueOnce(new Error("no key"))
      .mockResolvedValueOnce(graded("partial"));

    await run();

    expect(grade).toHaveBeenCalledTimes(3);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith("c", 1, expect.objectContaining({ outcome: "partial" }));
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("skips an unknown type and content or a response that no longer parses", async () => {
    list.mockResolvedValue([
      pending("a", 1, { ...fixtureContent, type: "gone" }),
      pending("b", 1, { type: "fixture" }),
      { ...pending("c", 1), attempt: { ...pending("c", 1).attempt, responseJson: 5 } },
    ]);

    await run();

    expect(grade).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps going when storing one result fails", async () => {
    list.mockResolvedValue([pending("a", 1), pending("b", 1)]);
    grade.mockResolvedValue(graded("correct"));
    update.mockRejectedValueOnce("disk full");

    await run();

    expect(update).toHaveBeenCalledTimes(2);
  });
});
