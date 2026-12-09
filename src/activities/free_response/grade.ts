// Free-response grading (spec: Scope & Budget » Activity: free response).
import { countWords } from "../../depth/levels";
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { AiGradeResponse, GradeContext, GradeResult, ItemResult, SelfGradeSupport } from "../core/types";
import type { FreeResponseContent, FreeResponseResponse, MarkLevel } from "./schema";

type Level = AiGradeResponse["criteria"][number]["level"];
type Rubric = FreeResponseContent["rubric"];
type Comments = Partial<Record<string, string>>;

const LEVEL_WEIGHTS: Record<Level, number> = { met: 1, partial: 0.5, "not-met": 0 };
const LEVEL_WORDS: Record<Level, string> = { met: "Met", partial: "Partly met", "not-met": "Not met" };
const REQUIRED_CAP = 0.5;

const PENDING_FEEDBACK =
  "Couldn't reach the grader — choose **Mark it myself** to grade your answer against the model answer.";

/** Σ(points × level weight) / Σpoints, at most 0.5 while a required criterion is not met. A missing level is not met. */
export function scoreLevels(rubric: Rubric, levels: Partial<Record<string, Level>>): number {
  const total = rubric.reduce((sum, criterion) => sum + criterion.points, 0);
  const earned = rubric.reduce(
    (sum, criterion) => sum + criterion.points * LEVEL_WEIGHTS[levels[criterion.key] ?? "not-met"],
    0,
  );
  const raw = earned / total;
  const failedRequired = rubric.some(
    (criterion) => criterion.required && (levels[criterion.key] ?? "not-met") === "not-met",
  );
  return failedRequired ? Math.min(raw, REQUIRED_CAP) : raw;
}

/** The overall feedback, a line for each criterion, a note on length, then the model answer. */
export function feedbackFor(
  content: FreeResponseContent,
  levels: Partial<Record<string, Level>>,
  comments: Comments,
  overall: string | undefined,
  text: string,
): string {
  const parts: string[] = [];
  if (overall) parts.push(overall);
  for (const criterion of content.rubric) {
    const word = LEVEL_WORDS[levels[criterion.key] ?? "not-met"];
    const comment = comments[criterion.key];
    parts.push(`**${criterion.criterion}** — ${word}${comment ? `: ${comment}` : "."}`);
  }
  const [min = 0, max = 0] = content.wordRange;
  const words = countWords(text);
  if (words < min || words > max) {
    parts.push(
      `Your answer was ${String(words)} ${words === 1 ? "word" : "words"}; the suggested length is ${String(min)}–${String(max)}.`,
    );
  }
  parts.push(`**Model answer**\n\n${content.modelAnswer}`);
  return parts.join("\n\n");
}

function itemsFor(rubric: Rubric, levels: Partial<Record<string, Level>>, comments: Comments): ItemResult[] {
  return rubric.map((criterion) => {
    const level = levels[criterion.key] ?? "not-met";
    const comment = comments[criterion.key];
    return {
      itemKey: criterion.key,
      score: LEVEL_WEIGHTS[level],
      correct: level === "met",
      ...(comment ? { feedback: comment } : {}),
    };
  });
}

export async function gradeFreeResponse(
  content: FreeResponseContent,
  response: FreeResponseResponse,
  hintsUsed: number,
  ctx: GradeContext,
): Promise<GradeResult> {
  if (content.grading === "self") {
    const marks = response.selfMarks ?? {};
    const rawScore = scoreLevels(content.rubric, marks);
    const score = applyHintPenalty(rawScore, hintsUsed);
    return {
      rawScore,
      score,
      outcome: outcomeFor(rawScore, score),
      items: itemsFor(content.rubric, marks, {}),
      feedback: feedbackFor(content, marks, {}, undefined, response.text),
      grader: "self",
      reviewSeeds: [],
    };
  }

  let reply: AiGradeResponse | undefined;
  if (ctx.online) {
    try {
      reply = await ctx.aiGrade({
        activityType: content.type,
        prompt: content.prompt,
        rubric: content.rubric.map(({ key, criterion, points }) => ({ key, criterion, points })),
        referenceAnswer: content.modelAnswer,
        learnerAnswer: response.text,
      });
    } catch {
      reply = undefined;
    }
  }
  if (!reply) {
    return {
      rawScore: 0,
      score: 0,
      outcome: "pending",
      feedback: PENDING_FEEDBACK,
      grader: "ai",
      canDispute: true,
      reviewSeeds: [],
    };
  }

  const levels: Record<string, Level> = {};
  const comments: Record<string, string> = {};
  for (const criterion of reply.criteria) {
    levels[criterion.key] = criterion.level;
    comments[criterion.key] = criterion.comment;
  }
  const rawScore = scoreLevels(content.rubric, levels);
  const score = applyHintPenalty(rawScore, hintsUsed);
  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    items: itemsFor(content.rubric, levels, comments),
    feedback: feedbackFor(content, levels, comments, reply.overallFeedback, response.text),
    grader: "ai",
    graderModel: reply.model,
    misconceptions: reply.misconceptions,
    reviewSeeds: [],
  };
}

/** The level whose weight is this score; anything else counts as not met. */
const levelForScore = (score: number): MarkLevel => (score === 1 ? "met" : score === 0.5 ? "partial" : "not-met");

/** What ActivityCard shows after Disagree (or Mark it myself): a checklist seeded from the grade being disputed. */
export const selfGradeSupport: Pick<SelfGradeSupport<FreeResponseContent, FreeResponseResponse>, "start" | "score"> = {
  start(_content, response, result) {
    const selfMarks: Record<string, MarkLevel> = {};
    for (const item of result.items ?? []) {
      selfMarks[item.itemKey] = levelForScore(item.score);
    }
    return { text: response.text, selfMarks };
  },
  score(content, response) {
    const marks = response.selfMarks ?? {};
    if (!content.rubric.every((criterion) => criterion.key in marks)) return undefined;
    return {
      rawScore: scoreLevels(content.rubric, marks),
      items: itemsFor(content.rubric, marks, {}),
      feedback: feedbackFor(content, marks, {}, undefined, response.text),
    };
  },
};
