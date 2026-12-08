// Teach-back content and response (spec: Scope & Budget » Activity: teach-back).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

export const teachBackContentSchema = z.object({
  type: z.literal("teach_back"),
  ...baseContentShape,
  concept: z.string().min(1), // what to explain
  audience: z.string().min(1),
  // 2 to 5 ideas, checked in validate: the structured-output allow-list only takes minItems 0 or 1.
  mustCover: z.array(z.string().min(1)).min(1).max(5),
  forbiddenJargon: z.array(z.string().min(1)).max(8), // terms to avoid or define
  // [min, max] words. Not z.tuple: its array-form `items` is outside the structured-output allow-list.
  wordRange: z.array(z.number().int().min(1)).length(2),
});
export const teachBackResponseSchema = z.object({ text: z.string() });

export type TeachBackContent = z.infer<typeof teachBackContentSchema>;
export type TeachBackResponse = z.infer<typeof teachBackResponseSchema>;

const MIN_IDEAS = 2;

/** An issue for each entry that repeats an earlier one, ignoring case. */
function duplicates(path: string, entries: readonly string[]): ValidationIssue[] {
  const seen = new Set<string>();
  return entries.flatMap((entry, index) => {
    const folded = entry.toLowerCase();
    if (!seen.has(folded)) {
      seen.add(folded);
      return [];
    }
    return [{ path: `${path}.${String(index)}`, message: `"${entry}" is listed more than once.` }];
  });
}

export function validateTeachBack(content: TeachBackContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  // The schema already caps the list at 5.
  if (content.mustCover.length < MIN_IDEAS) {
    issues.push({ path: "mustCover", message: "A teach-back needs 2 to 5 ideas to cover." });
  }
  issues.push(...duplicates("mustCover", content.mustCover));
  issues.push(...duplicates("forbiddenJargon", content.forbiddenJargon));

  const [min = 0, max = 0] = content.wordRange;
  if (min >= max) {
    issues.push({ path: "wordRange", message: "The first number must be smaller than the second." });
  }

  return issues;
}
