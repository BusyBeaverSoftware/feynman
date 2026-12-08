// Zod mirrors of the AiGradeRequest and AiGradeResponse contract in ./types. The response schema becomes
// schemas/ai-grade-response.json, which the grader call sends as its structured output (src-tauri/src/ai/grade.rs).
import { z } from "zod";
import type { AiGradeRequest, AiGradeResponse } from "./types";

export const aiGradeRequestSchema = z.object({
  activityType: z.string(),
  prompt: z.string(),
  rubric: z.array(z.object({ key: z.string(), criterion: z.string(), points: z.number() })),
  referenceAnswer: z.string().optional(),
  learnerAnswer: z.string(),
}) satisfies z.ZodType<AiGradeRequest>;

/** What the model writes. `model` is not part of it: the backend adds that. */
export const aiGradeResponseSchema = z.object({
  criteria: z.array(z.object({ key: z.string(), level: z.enum(["met", "partial", "not-met"]), comment: z.string() })),
  overallFeedback: z.string(),
  misconceptions: z.array(z.string()).max(3),
}) satisfies z.ZodType<Omit<AiGradeResponse, "model">>;
