import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GradeResult, Outcome } from "../activities/core/types";
import { addReviewCards } from "../ipc/review";
import type { Attempt } from "../ipc/types";
import { seedFromAttempts, seedReviewCards } from "./seed";

vi.mock("../ipc/review");

const course = { depth: 4, reviewEnabled: true };

function graded(outcome: Outcome, ...itemKeys: string[]): GradeResult {
  return {
    rawScore: 1,
    score: 1,
    outcome,
    feedback: "",
    grader: "self",
    reviewSeeds: itemKeys.map((itemKey) => ({ itemKey, front: `front ${itemKey}`, back: `back ${itemKey}` })),
  };
}

function attempt(attemptNumber: number, result: GradeResult): Attempt {
  return {
    id: `attempt-${String(attemptNumber)}`,
    activityId: "activity",
    attemptNumber,
    responseJson: {},
    hintsUsed: 0,
    confidence: null,
    startedAt: "2026-01-01T00:00:00.000Z",
    submittedAt: "2026-01-01T00:00:05.000Z",
    resultJson: result,
    score: result.score,
    outcome: result.outcome,
  };
}

const card = (itemKey: string) => ({
  itemKey,
  front: `front ${itemKey}`,
  back: `back ${itemKey}`,
  fsrsJson: expect.any(String) as string,
  dueAt: expect.any(String) as string,
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe("seedReviewCards", () => {
  it.each(["correct", "partial", "incorrect"] as const)("adds one card per seed of a %s answer", async (outcome) => {
    await seedReviewCards(course, "activity", graded(outcome, "one", "two"));

    expect(addReviewCards).toHaveBeenCalledExactlyOnceWith("activity", [card("one"), card("two")]);
  });

  it.each(["ungraded", "pending"] as const)("adds nothing for a %s answer", async (outcome) => {
    await seedReviewCards(course, "activity", graded(outcome, "one"));

    expect(addReviewCards).not.toHaveBeenCalled();
  });

  it("adds nothing without seeds", async () => {
    await seedReviewCards(course, "activity", graded("correct"));

    expect(addReviewCards).not.toHaveBeenCalled();
  });

  it("adds nothing while review is off", async () => {
    await seedReviewCards({ depth: 2, reviewEnabled: false }, "activity", graded("correct", "one"));

    expect(addReviewCards).not.toHaveBeenCalled();
  });

  it("never adds cards for a depth-1 course", async () => {
    const depthOne = { depth: 1, reviewEnabled: true };

    await seedReviewCards(depthOne, "activity", graded("correct", "one"));
    await seedFromAttempts(depthOne, "activity", [attempt(1, graded("correct", "one"))]);

    expect(addReviewCards).not.toHaveBeenCalled();
  });
});

describe("seedFromAttempts", () => {
  it("uses the latest graded attempt", async () => {
    await seedFromAttempts(course, "activity", [
      attempt(1, graded("incorrect", "old")),
      attempt(2, graded("correct", "latest")),
      attempt(3, graded("pending", "waiting")),
    ]);

    expect(addReviewCards).toHaveBeenCalledExactlyOnceWith("activity", [card("latest")]);
  });

  it("adds nothing when no attempt was graded", async () => {
    await seedFromAttempts(course, "activity", []);
    await seedFromAttempts(course, "activity", [attempt(1, graded("ungraded", "one"))]);

    expect(addReviewCards).not.toHaveBeenCalled();
  });
});
