// Grader of the test fixture plugin (../testFixturePlugin.ts).
import { applyHintPenalty, outcomeFor } from "../scoring";
import type { FixtureContent, FixtureResponse } from "../testFixturePlugin";
import type { GradeResult } from "../types";

export function gradeFixture(content: FixtureContent, response: FixtureResponse, hintsUsed: number): GradeResult {
  const rawScore = response.text.trim() === content.answer ? 1 : 0;
  const score = applyHintPenalty(rawScore, hintsUsed);
  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    feedback: rawScore === 1 ? "That matches." : "That does not match.",
    grader: "deterministic",
    reviewSeeds: [],
  };
}
