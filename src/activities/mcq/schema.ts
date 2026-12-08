// Multiple-choice content and response (spec: Scope & Budget » Activity: multiple choice).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

export const mcqContentSchema = z.object({
  type: z.literal("mcq"),
  ...baseContentShape,
  options: z
    .array(z.object({ key: z.string(), text: z.string(), correct: z.boolean(), rationale: z.string() }))
    .min(2)
    .max(6),
  multipleCorrect: z.boolean(),
  shuffle: z.boolean(), // false when the options have a natural order
});
export const mcqResponseSchema = z.object({ selected: z.array(z.string()) });

export type McqContent = z.infer<typeof mcqContentSchema>;
export type McqResponse = z.infer<typeof mcqResponseSchema>;

const FORBIDDEN_OPTION = /\b(all|none) of the above\b/i;

export function validateMcq(content: McqContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const keys = new Set<string>();
  const texts = new Set<string>();

  content.options.forEach((option, index) => {
    const path = `options.${String(index)}`;
    if (keys.has(option.key)) {
      issues.push({ path: `${path}.key`, message: `The key "${option.key}" is used more than once.` });
    }
    keys.add(option.key);

    const text = option.text.trim().toLowerCase();
    if (texts.has(text)) {
      issues.push({ path: `${path}.text`, message: "Two options have the same text." });
    }
    texts.add(text);

    if (FORBIDDEN_OPTION.test(option.text)) {
      issues.push({ path: `${path}.text`, message: '"All of the above" and "none of the above" are not allowed.' });
    }
  });

  const correct = content.options.filter((option) => option.correct).length;
  if (!content.multipleCorrect && correct !== 1) {
    issues.push({ path: "options", message: "A single-answer question needs exactly one correct option." });
  } else if (content.multipleCorrect && (correct === 0 || correct === content.options.length)) {
    issues.push({ path: "options", message: "A multiple-answer question needs 1 to n−1 correct options." });
  }

  return issues;
}
