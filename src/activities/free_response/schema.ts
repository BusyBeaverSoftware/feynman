// Free-response content and response (spec: Scope & Budget » Activity: free response).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

export const freeResponseContentSchema = z.object({
  type: z.literal("free_response"),
  ...baseContentShape,
  modelAnswer: z.string(), // shown after grading, and the reference for the AI grader
  // 2 to 6 criteria, checked in validate: the structured-output allow-list only takes minItems 0 or 1.
  rubric: z.array(
    z.object({
      key: z.string().regex(/^[a-z0-9-]{1,40}$/),
      criterion: z.string(),
      points: z.number().int().min(1),
      required: z.boolean(), // a required criterion that is not met caps the score at half
    }),
  ),
  // [min, max] words. Not z.tuple: its array-form `items` is outside the structured-output allow-list.
  wordRange: z.array(z.number().int().min(1)).length(2),
  grading: z.enum(["ai", "self"]),
});

export const markLevelSchema = z.enum(["met", "partial", "not-met"]);
export const freeResponseResponseSchema = z.object({
  text: z.string(),
  // Self mode: the learner's mark for each rubric key. Present once they start marking.
  selfMarks: z.record(z.string(), markLevelSchema).optional(),
});

export type FreeResponseContent = z.infer<typeof freeResponseContentSchema>;
export type FreeResponseResponse = z.infer<typeof freeResponseResponseSchema>;
export type MarkLevel = z.infer<typeof markLevelSchema>;

const MIN_CRITERIA = 2;
const MAX_CRITERIA = 6;
// PLACEHOLDER: the spec does not cap a free response's length. Logged in DECISIONS.md (#40).
export const MAX_WORDS = 1000;

export function validateFreeResponse(content: FreeResponseContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { rubric } = content;

  const total = rubric.reduce((sum, criterion) => sum + criterion.points, 0);
  if (total !== content.points) {
    issues.push({
      path: "rubric",
      message: `The rubric's points add up to ${String(total)}, but the activity is worth ${String(content.points)}.`,
    });
  }
  if (!rubric.some((criterion) => criterion.required)) {
    issues.push({ path: "rubric", message: "At least one criterion must be required." });
  }
  if (rubric.length < MIN_CRITERIA || rubric.length > MAX_CRITERIA) {
    issues.push({ path: "rubric", message: "A free response needs 2 to 6 criteria." });
  }
  const seen = new Set<string>();
  rubric.forEach((criterion, index) => {
    if (seen.has(criterion.key)) {
      issues.push({ path: `rubric.${String(index)}.key`, message: `"${criterion.key}" is used more than once.` });
    }
    seen.add(criterion.key);
  });

  const [min = 0, max = 0] = content.wordRange;
  if (min >= max || max > MAX_WORDS) {
    issues.push({
      path: "wordRange",
      message: `The first number must be smaller than the second, which is at most ${String(MAX_WORDS)}.`,
    });
  }

  if (content.modelAnswer.trim() === "") {
    issues.push({ path: "modelAnswer", message: "The model answer must not be empty." });
  }
  return issues;
}
