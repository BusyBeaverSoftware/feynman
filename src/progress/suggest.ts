// Which objectives to suggest a review lesson for (spec: Scope & Budget » Assessments, mastery and adaptive
// suggestions).
import type { ObjectiveMastery, SuggestionDismissal } from "../ipc/types";

/** An objective is weak below this mastery. */
export const WEAK_MASTERY = 0.6;
/** ...and only once at least this many graded attempts back the number. */
export const MIN_EVIDENCE = 2;

export interface SuggestOptions {
  /** The objective keys the submitted assessment's activities test. */
  assessmentObjectiveKeys: readonly string[];
  /** The learner asked for help (depth 3): fall back to the assessment's own objectives. */
  helpRequested: boolean;
  /** Objective texts by key: the lesson's, then the course plan's. */
  texts: ReadonlyMap<string, string>;
}

export interface WeakObjective {
  key: string;
  text: string;
  mastery: number;
}

/**
 * The objectives to list on the Suggestion card. A dismissal hides an objective only while its mastery is exactly
 * the stored one: the value read back from SQLite, so no epsilon.
 */
export function weakObjectives(
  rows: readonly ObjectiveMastery[],
  dismissals: readonly SuggestionDismissal[],
  { assessmentObjectiveKeys, helpRequested, texts }: SuggestOptions,
): WeakObjective[] {
  const dismissed = new Map(dismissals.map(({ objectiveKey, mastery }) => [objectiveKey, mastery]));
  const visible = (row: ObjectiveMastery) =>
    row.mastery < WEAK_MASTERY && dismissed.get(row.objectiveKey) !== row.mastery;
  const toWeak = (row: ObjectiveMastery): WeakObjective => ({
    key: row.objectiveKey,
    text: texts.get(row.objectiveKey) ?? row.objectiveKey,
    mastery: row.mastery,
  });

  const weak = rows.filter((row) => row.evidenceCount >= MIN_EVIDENCE && visible(row));
  if (weak.length > 0 || !helpRequested) return weak.map(toWeak);
  const own = new Set(assessmentObjectiveKeys);
  return rows.filter((row) => own.has(row.objectiveKey) && visible(row)).map(toWeak);
}
