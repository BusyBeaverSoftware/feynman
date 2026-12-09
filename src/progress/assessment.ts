// How an assessment is scored (spec: Scope & Budget » Assessments, mastery and adaptive suggestions).

// Absorbs rounding error: three items scored 0.7 average to 0.6999999999999998.
const ROUNDING = 1e-9;

/** Σ(score×points)/Σpoints, or 0 with no items. */
export function assessmentScore(items: readonly { points: number; score: number }[]): number {
  const total = items.reduce((sum, item) => sum + item.points, 0);
  return total === 0 ? 0 : items.reduce((sum, item) => sum + item.score * item.points, 0) / total;
}

export function passed(score: number, threshold: number): boolean {
  return score >= threshold - ROUNDING;
}
