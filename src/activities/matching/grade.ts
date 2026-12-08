// Matching grading (spec: Scope & Budget » Activity: matching).
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { GradeResult, ItemResult } from "../core/types";
import type { MatchingContent, MatchingResponse } from "./schema";

export function gradeMatching(content: MatchingContent, response: MatchingResponse, hintsUsed: number): GradeResult {
  const paired = new Map(content.pairs.map(([left = "", right = ""]) => [left, right]));
  const matches = new Map(Object.entries(response.matches)); // own keys only, whatever an item is called
  const rightTexts = new Map(content.right.map((item) => [item.key, item.text]));

  const items: ItemResult[] = content.left.map(({ key }) => {
    const correct = matches.get(key) === paired.get(key);
    return { itemKey: key, score: correct ? 1 : 0, correct };
  });
  const matched = items.filter((item) => item.correct).length;
  const rawScore = matched / items.length;
  const score = applyHintPenalty(rawScore, hintsUsed);

  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    items,
    feedback: `${String(matched)} of ${String(items.length)} matched.`,
    grader: "deterministic",
    // validate() guarantees every left item a pair with a known right item.
    reviewSeeds: content.left.map((item) => ({
      itemKey: item.key,
      front: item.text,
      back: rightTexts.get(paired.get(item.key) ?? "") ?? "",
    })),
  };
}
