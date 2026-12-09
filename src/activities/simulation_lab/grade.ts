// Simulation-lab grading (spec: Scope & Budget » Activity: simulation lab).
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { AiGradeResponse, GradeContext, GradeResult, ItemResult } from "../core/types";
import type { SimulationLabContent, SimulationLabResponse } from "./schema";

/** The observation's share of the score, when the lab asks for one. */
const OBSERVATION_WEIGHT = 0.2;

const OBSERVATION_RUBRIC = [
  { key: "accurate", criterion: "accurately describes what the simulation shows", points: 1 },
  { key: "explains", criterion: "explains why, using the lesson's concept", points: 1 },
];

const LEVEL_SCORE: Record<AiGradeResponse["criteria"][number]["level"], number> = {
  met: 1,
  partial: 0.5,
  "not-met": 0,
};

const UNGRADED_FEEDBACK = "Couldn't grade the observation offline — Disagree to self-grade";

interface Observation {
  score: number;
  feedback?: string;
  graded?: { model?: string };
  failed?: boolean;
}

async function gradeObservation(
  content: SimulationLabContent,
  question: string,
  learnerAnswer: string,
  ctx: GradeContext,
): Promise<Observation> {
  if (learnerAnswer.trim() === "") return { score: 0 };
  const ungraded: Observation = { score: 0, feedback: UNGRADED_FEEDBACK, failed: true };
  if (!ctx.online) return ungraded;
  try {
    const reply = await ctx.aiGrade({
      activityType: content.type,
      prompt: `${content.prompt}\n\n${question}`,
      rubric: OBSERVATION_RUBRIC,
      referenceAnswer: content.explanation,
      learnerAnswer,
    });
    const earned = OBSERVATION_RUBRIC.reduce((sum, { key, points }) => {
      const criterion = reply.criteria.find((c) => c.key === key);
      return sum + (criterion ? points * LEVEL_SCORE[criterion.level] : 0);
    }, 0);
    const possible = OBSERVATION_RUBRIC.reduce((sum, { points }) => sum + points, 0);
    return { score: earned / possible, feedback: reply.overallFeedback, graded: { model: reply.model } };
  } catch {
    return ungraded;
  }
}

export async function gradeSimulationLab(
  content: SimulationLabContent,
  response: SimulationLabResponse,
  hintsUsed: number,
  ctx: GradeContext,
): Promise<GradeResult> {
  const items: ItemResult[] = content.tasks.map(({ key }) => {
    const done = Object.hasOwn(response.completedTasks, key);
    return { itemKey: key, score: done ? 1 : 0, correct: done };
  });
  const completed = content.tasks.filter(({ key }) => Object.hasOwn(response.completedTasks, key));
  const taskScore = completed.reduce((sum, { weight }) => sum + weight, 0);
  let total = taskScore;
  let observation: Observation | undefined;

  if (content.observationPrompt !== undefined) {
    observation = await gradeObservation(content, content.observationPrompt, response.observation ?? "", ctx);
    total = (1 - OBSERVATION_WEIGHT) * taskScore + OBSERVATION_WEIGHT * observation.score;
    const { score, feedback } = observation;
    items.push({ itemKey: "observation", score, correct: score === 1, feedback });
  }

  // The weights only have to sum to 1 within a tolerance.
  const rawScore = Math.min(1, Math.max(0, total));
  const score = applyHintPenalty(rawScore, hintsUsed);
  const summary = `You completed ${String(completed.length)} of ${String(content.tasks.length)} tasks.`;

  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    items,
    feedback: observation?.feedback ?? summary,
    grader: observation?.graded ? "ai" : "runtime",
    graderModel: observation?.graded?.model,
    canDispute: observation?.failed,
    reviewSeeds: [],
  };
}
