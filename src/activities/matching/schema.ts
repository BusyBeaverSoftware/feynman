// Matching content and response (spec: Scope & Budget » Activity: matching).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

const itemSchema = z.object({ key: z.string(), text: z.string() });

export const matchingContentSchema = z.object({
  type: z.literal("matching"),
  ...baseContentShape,
  left: z.array(itemSchema).min(3).max(8),
  right: z.array(itemSchema), // left.length to left.length + 3; the extras are distractors
  // [leftKey, rightKey]. Not z.tuple: its array-form `items` is outside the structured-output allow-list.
  pairs: z.array(z.array(z.string()).length(2)),
});
export const matchingResponseSchema = z.object({ matches: z.record(z.string(), z.string().nullable()) }); // by leftKey

export type MatchingContent = z.infer<typeof matchingContentSchema>;
export type MatchingResponse = z.infer<typeof matchingResponseSchema>;

const MAX_DISTRACTORS = 3;

export function validateMatching(content: MatchingContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const side of ["left", "right"] as const) {
    const seen = new Set<string>();
    content[side].forEach((item, index) => {
      if (seen.has(item.key)) {
        issues.push({ path: `${side}.${String(index)}.key`, message: `The key "${item.key}" is used more than once.` });
      }
      seen.add(item.key);
    });
  }

  const min = content.left.length;
  const max = min + MAX_DISTRACTORS;
  if (content.right.length < min || content.right.length > max) {
    issues.push({ path: "right", message: `The right list needs ${String(min)} to ${String(max)} items.` });
  }

  const leftKeys = new Set(content.left.map((item) => item.key));
  const rightKeys = new Set(content.right.map((item) => item.key));
  const usedRight = new Set<string>();
  const pairCounts = new Map<string, number>();
  content.pairs.forEach(([left = "", right = ""], index) => {
    const path = `pairs.${String(index)}`;
    if (!leftKeys.has(left)) {
      issues.push({ path, message: `There is no left item "${left}".` });
    }
    if (!rightKeys.has(right)) {
      issues.push({ path, message: `There is no right item "${right}".` });
    }
    if (usedRight.has(right)) {
      issues.push({ path, message: `The right item "${right}" is used by more than one pair.` });
    }
    usedRight.add(right);
    pairCounts.set(left, (pairCounts.get(left) ?? 0) + 1);
  });

  content.left.forEach((item, index) => {
    if (pairCounts.get(item.key) !== 1) {
      issues.push({ path: `left.${String(index)}`, message: `The left item "${item.key}" needs exactly one pair.` });
    }
  });

  return issues;
}
