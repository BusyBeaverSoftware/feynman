// Mastery per objective (spec: Scope & Budget » Assessments, mastery and adaptive suggestions).
import type { Outcome } from "../activities/core/types";
import { listObjectiveMastery, setObjectiveMastery } from "../ipc/db";

export const MASTERY_KEEP = 0.6;
export const MASTERY_EVIDENCE = 0.4;

export function nextMastery(old: number, score: number): number {
  return MASTERY_KEEP * old + MASTERY_EVIDENCE * score;
}

/** Whether an attempt says anything about mastery: `ungraded` and `pending` ones do not. */
export function isGraded(outcome: Outcome): boolean {
  return outcome === "correct" || outcome === "partial" || outcome === "incorrect";
}

// Each update reads the old value before writing the new one, so they run one after another.
let queue: Promise<unknown> = Promise.resolve();

/** Counts one graded attempt towards each of the objectives. */
export function recordMasteryEvidence(
  courseId: string,
  objectiveKeys: readonly string[],
  score: number,
): Promise<void> {
  const update = queue.then(async () => {
    const rows = new Map((await listObjectiveMastery(courseId)).map((row) => [row.objectiveKey, row]));
    for (const key of new Set(objectiveKeys)) {
      const row = rows.get(key);
      await setObjectiveMastery(courseId, key, nextMastery(row?.mastery ?? 0, score), (row?.evidenceCount ?? 0) + 1);
    }
  });
  // The caller hears of a failure; the updates after it still run.
  queue = update.catch(() => undefined);
  return update;
}

/** Resolves once every mastery update started so far has finished, failed or not. */
export function masterySettled(): Promise<void> {
  return queue.then(() => undefined);
}
