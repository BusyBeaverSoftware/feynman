// Ordering grading (spec: Scope & Budget » Activity: ordering, DEC-32).
import { applyHintPenalty, lcsRatio, outcomeFor } from "../core/scoring";
import type { GradeResult } from "../core/types";
import type { OrderingContent, OrderingResponse } from "./schema";

export function gradeOrdering(content: OrderingContent, response: OrderingResponse, hintsUsed: number): GradeResult {
  const correct = content.items.map((item) => item.key);
  const rawScore = lcsRatio(correct, response.order);
  const score = applyHintPenalty(rawScore, hintsUsed);
  const total = content.items.length;
  const inOrder = Math.round(rawScore * total);

  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    feedback: `${String(inOrder)} of ${String(total)} items are in the right relative order.`,
    grader: "deterministic",
    reviewSeeds: [
      {
        itemKey: content.key,
        front: content.prompt,
        back: content.items.map((item, index) => `${String(index + 1)}. ${item.text}`).join("\n"),
      },
    ],
  };
}
