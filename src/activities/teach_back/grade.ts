// Teach-back grading (spec: Scope & Budget » Activity: teach-back). The rubric is fixed here, not generated (DEC-31).
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { AiGradeRequest, AiGradeResponse, GradeContext, GradeResult } from "../core/types";
import type { TeachBackContent, TeachBackResponse } from "./schema";

export const TEACH_BACK_RUBRIC_POINTS = { accuracy: 40, coverage: 30, plainness: 15, example: 15 };

type CriterionKey = keyof typeof TEACH_BACK_RUBRIC_POINTS;
type Level = AiGradeResponse["criteria"][number]["level"];

const LEVEL_WEIGHTS: Record<Level, number> = { met: 1, partial: 0.5, "not-met": 0 };
const LEVEL_WORDS: Record<Level, string> = { met: "met", partial: "partial", "not-met": "not met" };
const CRITERION_LABELS: Record<CriterionKey, string> = {
  accuracy: "Accuracy",
  coverage: "Coverage",
  plainness: "Plainness",
  example: "Example",
};
const TOTAL_POINTS = Object.values(TEACH_BACK_RUBRIC_POINTS).reduce((sum, points) => sum + points, 0);

const PENDING_FEEDBACK = "Saved. It will be graded the next time Feynman is online.";

const bullets = (entries: readonly string[]) => entries.map((entry) => `\n- ${entry}`).join("");

export function buildRubric(content: TeachBackContent): AiGradeRequest["rubric"] {
  const jargon =
    content.forbiddenJargon.length === 0
      ? "The explanation uses plain words and defines any technical term it needs."
      : `The explanation avoids these terms, or defines them (a term is fine when the learner defines it):${bullets(content.forbiddenJargon)}`;
  const criteria: Record<CriterionKey, string> = {
    accuracy: "What the explanation says is correct.",
    coverage: `The explanation covers every one of these ideas. Begin the comment with "Missing: " followed by the ideas that are missing, or "Missing: none".${bullets(content.mustCover)}`,
    plainness: jargon,
    example: "The explanation gives a concrete example or analogy.",
  };
  return (Object.keys(TEACH_BACK_RUBRIC_POINTS) as CriterionKey[]).map((key) => ({
    key,
    criterion: criteria[key],
    points: TEACH_BACK_RUBRIC_POINTS[key],
  }));
}

/** The terms that appear in the text as a whole word or phrase, ignoring case. */
export function findJargon(text: string, terms: readonly string[]): string[] {
  return terms.filter((term) => {
    // A phrase may be broken across lines in the response.
    const pattern = term.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&").replace(/\s+/g, "\\s+");
    return new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "iu").test(text);
  });
}

/** Nothing is graded yet: offline, or the call failed. */
function pending(): GradeResult {
  return {
    rawScore: 0,
    score: 0,
    outcome: "pending",
    feedback: PENDING_FEEDBACK,
    grader: "ai",
    reviewSeeds: [],
  };
}

export async function gradeTeachBack(
  content: TeachBackContent,
  response: TeachBackResponse,
  hintsUsed: number,
  ctx: GradeContext,
): Promise<GradeResult> {
  if (!ctx.online) return pending();
  let reply: AiGradeResponse;
  try {
    reply = await ctx.aiGrade({
      activityType: content.type,
      prompt: content.prompt,
      rubric: buildRubric(content),
      referenceAnswer: undefined,
      learnerAnswer: response.text,
    });
  } catch {
    return pending();
  }

  let points = 0;
  const lines = (Object.keys(TEACH_BACK_RUBRIC_POINTS) as CriterionKey[]).map((key) => {
    // The backend rejects a reply that does not grade every criterion; this is only a guard.
    const grade = reply.criteria.find((criterion) => criterion.key === key);
    const level = grade?.level ?? "not-met";
    points += TEACH_BACK_RUBRIC_POINTS[key] * LEVEL_WEIGHTS[level];
    return `**${CRITERION_LABELS[key]}** (${LEVEL_WORDS[level]}): ${grade?.comment ?? "not graded"}`;
  });
  const rawScore = points / TOTAL_POINTS;
  const score = applyHintPenalty(rawScore, hintsUsed);

  const used = findJargon(response.text, content.forbiddenJargon);
  if (used.length > 0) lines.push(`Jargon used: ${used.map((term) => `“${term}”`).join(", ")}.`);
  lines.push(reply.overallFeedback);

  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    feedback: lines.join("\n\n"),
    grader: "ai",
    graderModel: reply.model,
    misconceptions: reply.misconceptions,
    reviewSeeds: [],
  };
}
