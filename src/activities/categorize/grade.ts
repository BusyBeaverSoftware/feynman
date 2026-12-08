// Categorize grading (spec: Scope & Budget » Activity: categorize).
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { GradeResult, ItemResult } from "../core/types";
import type { CategorizeContent, CategorizeResponse } from "./schema";

export function gradeCategorize(
  content: CategorizeContent,
  response: CategorizeResponse,
  hintsUsed: number,
): GradeResult {
  const items: ItemResult[] = content.items.map((item) => {
    const correct = response.placement[item.key] === item.categoryKey; // an unplaced item is wrong
    return { itemKey: item.key, score: correct ? 1 : 0, correct };
  });
  const placed = items.filter((item) => item.correct).length;
  const rawScore = placed / items.length;
  const score = applyHintPenalty(rawScore, hintsUsed);
  const labels = new Map(content.categories.map((category) => [category.key, category.label]));

  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    items,
    feedback: `${String(placed)} of ${String(items.length)} items are in the right category.`,
    grader: "deterministic",
    reviewSeeds: content.items.map((item) => ({
      itemKey: item.key,
      front: item.text,
      back: labels.get(item.categoryKey) ?? "", // validate() guarantees the category
    })),
  };
}
