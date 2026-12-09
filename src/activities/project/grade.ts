// Project grading (spec: Scope & Budget » Activity: project). AI only; offline the result stays pending.
import { applyHintPenalty, outcomeFor, rubricScore } from "../core/scoring";
import type { AiGradeRequest, AiGradeResponse, GradeContext, GradeResult, ItemResult } from "../core/types";
import type { ProjectContent, ProjectResponse } from "./schema";

type Level = AiGradeResponse["criteria"][number]["level"];

const LEVEL_WEIGHTS: Record<Level, number> = { met: 1, partial: 0.5, "not-met": 0 };
const LEVEL_WORDS: Record<Level, string> = { met: "Met", partial: "Partly met", "not-met": "Not met" };

const PENDING_FEEDBACK = "Couldn't reach the grader. Your project will be graded the next time Feynman starts online.";

const FENCE = "```";

/** A file deliverable: its text in a fence when it can be read, else its name alone. */
async function fileSection(
  file: { name: string; mediaId: string } | undefined,
  ctx: Pick<GradeContext, "readMediaText"> | undefined,
): Promise<string> {
  if (!file) return "(no file attached)";
  let text: string | null | undefined;
  try {
    text = await ctx?.readMediaText?.(file.mediaId);
  } catch {
    text = undefined;
  }
  if (typeof text !== "string") return `File: ${file.name}\n(not readable as text; listed by name only)`;
  return `File: ${file.name}\n${FENCE}\n${text}\n${FENCE}`;
}

/** The grader's request: the brief and deliverable list as the prompt, each deliverable's answer as learnerAnswer. */
export async function buildRequest(
  content: ProjectContent,
  response: ProjectResponse,
  ctx?: Pick<GradeContext, "readMediaText">,
): Promise<AiGradeRequest> {
  const list = content.deliverables.map((d) => `- ${d.key}: ${d.description}`).join("\n");
  const sections = await Promise.all(
    content.deliverables.map(async (d) => {
      const given = response.deliverables[d.key];
      let body: string;
      if (d.kind === "file") {
        body = await fileSection(given?.file, ctx);
      } else if (d.kind === "code") {
        body = `${FENCE}${given?.code?.language.trim() ?? ""}\n${given?.code?.content ?? ""}\n${FENCE}`;
      } else {
        body = given?.text ?? "";
      }
      return `## ${d.description}\n\n${body}`;
    }),
  );
  return {
    activityType: content.type,
    prompt: `${content.brief}\n\n## Deliverables\n\n${list}`,
    rubric: content.rubric.map(({ key, criterion, points }) => ({ key, criterion, points })),
    learnerAnswer: sections.join("\n\n"),
  };
}

function itemsFor(
  rubric: ProjectContent["rubric"],
  levels: Partial<Record<string, Level>>,
  comments: Partial<Record<string, string>>,
): ItemResult[] {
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

function feedbackFor(
  rubric: ProjectContent["rubric"],
  levels: Partial<Record<string, Level>>,
  comments: Partial<Record<string, string>>,
  overall: string | undefined,
): string {
  const parts: string[] = [];
  if (overall) parts.push(overall);
  for (const criterion of rubric) {
    const word = LEVEL_WORDS[levels[criterion.key] ?? "not-met"];
    const comment = comments[criterion.key];
    parts.push(`**${criterion.criterion}** — ${word}${comment ? `: ${comment}` : "."}`);
  }
  return parts.join("\n\n");
}

export async function gradeProject(
  content: ProjectContent,
  response: ProjectResponse,
  hintsUsed: number,
  ctx: GradeContext,
): Promise<GradeResult> {
  let reply: AiGradeResponse | undefined;
  if (ctx.online) {
    try {
      reply = await ctx.aiGrade(await buildRequest(content, response, ctx));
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
  const rawScore = rubricScore(content.rubric, levels);
  const score = applyHintPenalty(rawScore, hintsUsed);
  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    items: itemsFor(content.rubric, levels, comments),
    feedback: feedbackFor(content.rubric, levels, comments, reply.overallFeedback),
    grader: "ai",
    graderModel: reply.model,
    misconceptions: reply.misconceptions,
    reviewSeeds: [],
  };
}
