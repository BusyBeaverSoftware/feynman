// Short-answer grading (spec: Scope & Budget » Activity: short answer).
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { GradeContext, GradeResult } from "../core/types";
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

const UNCHECKED_FEEDBACK = "Couldn't check alternative phrasings offline — Disagree to self-grade.";

type Verdict = Pick<GradeResult, "rawScore" | "feedback" | "grader" | "graderModel" | "canDispute">;

/** Asks the grader whether the response means the same as an accepted answer. */
async function checkEquivalence(
  content: ShortAnswerContent,
  learnerAnswer: string,
  ctx: GradeContext,
): Promise<Verdict> {
  const unchecked: Verdict = { rawScore: 0, feedback: UNCHECKED_FEEDBACK, grader: "deterministic", canDispute: true };
  if (!ctx.online) return unchecked;
  try {
    const reply = await ctx.aiGrade({
      activityType: content.type,
      prompt: content.prompt,
      rubric: [
        {
          key: "equivalent",
          criterion: "The learner's answer means the same as one of the accepted answers.",
          points: 1,
        },
      ],
      referenceAnswer: content.accepted.join("\n"),
      learnerAnswer,
    });
    const equivalent = reply.criteria.some(({ key, level }) => key === "equivalent" && level === "met");
    return { rawScore: equivalent ? 1 : 0, feedback: reply.overallFeedback, grader: "ai", graderModel: reply.model };
  } catch {
    return unchecked;
  }
}

export async function gradeShortAnswer(
  content: ShortAnswerContent,
  response: ShortAnswerResponse,
  hintsUsed: number,
  ctx: GradeContext,
): Promise<GradeResult> {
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

  let verdict: Verdict = {
    rawScore: matched ? 1 : 0,
    feedback: matched ? "That matches an accepted answer." : "That does not match an accepted answer.",
    grader: "deterministic",
  };
  if (!matched && content.answerKind === "text" && content.allowAiEquivalence) {
    verdict = await checkEquivalence(content, response.text, ctx);
  }
  const score = applyHintPenalty(verdict.rawScore, hintsUsed);

  // The review card shows the first accepted answer, with its unit.
  const back = [...content.accepted.slice(0, 1), ...(unit ? [unit] : [])].join(" ");

  return {
    ...verdict,
    score,
    outcome: outcomeFor(verdict.rawScore, score),
    reviewSeeds: [{ itemKey: content.key, front: content.prompt, back }],
  };
}
