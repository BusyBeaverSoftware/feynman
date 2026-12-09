import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Outcome } from "../activities/core/types";
import { listObjectiveMastery, setObjectiveMastery } from "../ipc/db";
import type { ObjectiveMastery } from "../ipc/types";
import { isGraded, nextMastery, recordMasteryEvidence } from "./mastery";

vi.mock("../ipc/db");

/** The table behind the two mocked commands. */
let table: Map<string, ObjectiveMastery>;

beforeEach(() => {
  vi.resetAllMocks();
  table = new Map();
  vi.mocked(listObjectiveMastery).mockImplementation((courseId) =>
    Promise.resolve([...table.values()].filter((row) => row.courseId === courseId)),
  );
  vi.mocked(setObjectiveMastery).mockImplementation((courseId, objectiveKey, mastery, evidenceCount) => {
    table.set(objectiveKey, { courseId, objectiveKey, mastery, evidenceCount, updatedAt: "" });
    return Promise.resolve();
  });
});

describe("nextMastery", () => {
  it("keeps 0.6 of the old value and adds 0.4 of the score", () => {
    expect(nextMastery(0, 1)).toBeCloseTo(0.4);
    expect(nextMastery(0.4, 0.5)).toBeCloseTo(0.44);
  });
});

describe("isGraded", () => {
  it.each<[Outcome, boolean]>([
    ["correct", true],
    ["partial", true],
    ["incorrect", true],
    ["ungraded", false],
    ["pending", false],
  ])("%s: %s", (outcome, graded) => {
    expect(isGraded(outcome)).toBe(graded);
  });
});

describe("recordMasteryEvidence", () => {
  it("updates every objective of the attempt and counts it once for each", async () => {
    await recordMasteryEvidence("course", ["a", "b", "a"], 1);

    expect(table.get("a")).toMatchObject({ mastery: 0.4, evidenceCount: 1 });
    expect(table.get("b")).toMatchObject({ mastery: 0.4, evidenceCount: 1 });
    expect(setObjectiveMastery).toHaveBeenCalledTimes(2);

    await recordMasteryEvidence("course", ["a"], 0.5);

    expect(table.get("a")?.mastery).toBeCloseTo(0.44);
    expect(table.get("a")?.evidenceCount).toBe(2);
    expect(table.get("b")).toMatchObject({ mastery: 0.4, evidenceCount: 1 });
  });

  it("does not let two quick attempts read the same old value", async () => {
    await Promise.all([recordMasteryEvidence("course", ["a"], 1), recordMasteryEvidence("course", ["a"], 1)]);

    expect(table.get("a")?.mastery).toBeCloseTo(0.64);
    expect(table.get("a")?.evidenceCount).toBe(2);
  });

  it("reports a failure and carries on with the next update", async () => {
    vi.mocked(listObjectiveMastery).mockRejectedValueOnce("disk full");
    const failed = recordMasteryEvidence("course", ["a"], 1);
    const next = recordMasteryEvidence("course", ["a"], 1);

    await expect(failed).rejects.toBe("disk full");
    await next;
    expect(table.get("a")).toMatchObject({ mastery: 0.4, evidenceCount: 1 });
  });
});
