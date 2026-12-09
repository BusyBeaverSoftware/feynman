// Scoring rules shared by every activity type.
import type { Outcome } from "./types";

/** Each hint costs 15% of the score, and the penalty never takes more than half. */
export function applyHintPenalty(rawScore: number, hintsUsed: number): number {
  return rawScore * Math.max(0.5, 1 - 0.15 * hintsUsed);
}

export function outcomeFor(rawScore: number, score: number): Outcome {
  if (score >= 0.999) return "correct";
  if (rawScore === 0) return "incorrect";
  return "partial";
}

const LEVEL_WEIGHTS = { met: 1, partial: 0.5, "not-met": 0 } as const;

/** Σ(points × level weight) / Σpoints, uncapped. A criterion without a level counts as not met. */
export function rubricScore(
  rubric: { key: string; points: number }[],
  levels: Partial<Record<string, "met" | "partial" | "not-met">>,
): number {
  const total = rubric.reduce((sum, criterion) => sum + criterion.points, 0);
  const earned = rubric.reduce(
    (sum, criterion) => sum + criterion.points * LEVEL_WEIGHTS[levels[criterion.key] ?? "not-met"],
    0,
  );
  return earned / total;
}

/** Length of the longest common subsequence of the two orders, over the expected length (DEC-32). */
export function lcsRatio(expected: readonly string[], actual: readonly string[]): number {
  if (expected.length === 0) return actual.length === 0 ? 1 : 0;
  // row[j] is the LCS length of the expected items seen so far and the first j actual items.
  let row = new Array<number>(actual.length + 1).fill(0);
  for (const item of expected) {
    const next = [0];
    actual.forEach((other, j) => {
      next.push(item === other ? (row[j] ?? 0) + 1 : Math.max(row[j + 1] ?? 0, next[j] ?? 0));
    });
    row = next;
  }
  return (row[actual.length] ?? 0) / expected.length;
}
