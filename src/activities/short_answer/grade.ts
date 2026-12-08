// Short-answer grading (spec: Scope & Budget » Activity: short answer).
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { GradeResult } from "../core/types";
import type { ShortAnswerContent, ShortAnswerResponse } from "./schema";

type TextMatch = Extract<ShortAnswerContent["match"], { caseSensitive: boolean }>;
type NumberMatch = Extract<ShortAnswerContent["match"], { tolerance: number }>;

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

function normalise(s: string, match: TextMatch): string {
  let result = collapse(s);
  if (!match.caseSensitive) result = result.toLowerCase();
  if (match.ignorePunctuation) result = collapse(result.replace(/\p{P}/gu, ""));
  return result;
}

function matchesNumber(response: string, accepted: string, match: NumberMatch): boolean {
  let text = response.trim();
  if (match.unit && text.endsWith(match.unit)) text = text.slice(0, -match.unit.length).trim();
  const given = Number(text);
  if (text === "" || !Number.isFinite(given)) return false; // Number("") is 0

  const expected = Number(accepted);
  const allowed = match.relative ? match.tolerance * Math.abs(expected) : match.tolerance;
  return Math.abs(given - expected) <= allowed;
}

export function gradeShortAnswer(
  content: ShortAnswerContent,
  response: ShortAnswerResponse,
  hintsUsed: number,
): GradeResult {
  const { match } = content;
  let matched: boolean;
  let unit: string | undefined;
  if ("caseSensitive" in match) {
    const given = normalise(response.text, match);
    matched = content.accepted.some((answer) => normalise(answer, match) === given);
  } else {
    unit = match.unit;
    matched = content.accepted.some((answer) => matchesNumber(response.text, answer, match));
  }

  const rawScore = matched ? 1 : 0;
  const score = applyHintPenalty(rawScore, hintsUsed);

  let feedback = "That matches an accepted answer.";
  if (!matched) {
    feedback =
      content.answerKind === "text" && content.allowAiEquivalence
        ? "No accepted answer matched, and Feynman couldn't check alternative phrasings."
        : "That does not match an accepted answer.";
  }

  // The review card shows the first accepted answer, with its unit.
  const back = [...content.accepted.slice(0, 1), ...(unit ? [unit] : [])].join(" ");

  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    feedback,
    grader: "deterministic",
    reviewSeeds: [{ itemKey: content.key, front: content.prompt, back }],
  };
}
