// Fill-in-the-blank content and response (spec: Scope & Budget » Activity: fill in the blank).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

export const fillBlankContentSchema = z.object({
  type: z.literal("fill_blank"),
  ...baseContentShape,
  template: z.string(), // holds the {{key}} tokens
  blanks: z
    .array(
      z.object({
        key: z.string(),
        accepted: z.array(z.string()).min(1),
        caseSensitive: z.boolean(),
        choices: z.array(z.string()).optional(), // present: a dropdown
      }),
    )
    .min(1)
    .max(8),
});
export const fillBlankResponseSchema = z.object({ values: z.record(z.string(), z.string()) });

export type FillBlankContent = z.infer<typeof fillBlankContentSchema>;
export type FillBlankResponse = z.infer<typeof fillBlankResponseSchema>;

/** A blank in the template. Splitting on it puts the keys at the odd indices. */
export const TOKEN = /\{\{([^{}]+)\}\}/g;

const MAX_TOKENS = 8;

export function validateFillBlank(content: FillBlankContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const tokens = content.template.split(TOKEN).filter((_, index) => index % 2 === 1);
  const tokenKeys = new Set(tokens);
  const blankKeys = new Set(content.blanks.map((blank) => blank.key));

  if (tokens.length === 0 || tokens.length > MAX_TOKENS) {
    issues.push({ path: "template", message: `The template needs 1 to ${String(MAX_TOKENS)} {{key}} tokens.` });
  }
  for (const key of tokenKeys) {
    if (!blankKeys.has(key)) {
      issues.push({ path: "template", message: `The token {{${key}}} has no blank.` });
    }
    if (tokens.indexOf(key) !== tokens.lastIndexOf(key)) {
      issues.push({ path: "template", message: `The token {{${key}}} appears more than once.` });
    }
  }

  const seen = new Set<string>();
  content.blanks.forEach((blank, index) => {
    const path = `blanks.${String(index)}`;
    if (seen.has(blank.key)) {
      issues.push({ path: `${path}.key`, message: `The key "${blank.key}" is used more than once.` });
    } else if (!tokenKeys.has(blank.key)) {
      issues.push({ path: `${path}.key`, message: `The template has no {{${blank.key}}} token.` });
    }
    seen.add(blank.key);

    const { choices } = blank;
    if (choices && !blank.accepted.every((answer) => choices.includes(answer))) {
      issues.push({ path: `${path}.choices`, message: "The choices must include every accepted answer." });
    }
  });

  return issues;
}
