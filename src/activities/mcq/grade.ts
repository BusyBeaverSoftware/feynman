// Multiple-choice grading (spec: Scope & Budget » Activity: multiple choice).
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { GradeResult } from "../core/types";
import type { McqContent, McqResponse } from "./schema";

export function gradeMcq(content: McqContent, response: McqResponse, hintsUsed: number): GradeResult {
  const selected = new Set(response.selected); // a repeated key counts once
  const chosen = content.options.filter((option) => selected.has(option.key));
  const correct = content.options.filter((option) => option.correct);
  const correctSelected = chosen.filter((option) => option.correct).length;
  const wrongSelected = selected.size - correctSelected; // includes keys that are not options

  let rawScore: number;
  if (content.multipleCorrect) {
    rawScore = Math.max(0, (correctSelected - wrongSelected) / correct.length);
  } else {
    rawScore = selected.size === 1 && correctSelected === 1 ? 1 : 0;
  }
  const score = applyHintPenalty(rawScore, hintsUsed);

  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    feedback: chosen.map((option) => `${option.text} — ${option.rationale}`).join("\n"),
    grader: "deterministic",
    reviewSeeds: [
      { itemKey: content.key, front: content.prompt, back: correct.map((option) => option.text).join("\n") },
    ],
  };
}
