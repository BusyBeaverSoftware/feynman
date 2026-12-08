// Short-answer content and response (spec: Scope & Budget » Activity: short answer).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

export const shortAnswerContentSchema = z.object({
  type: z.literal("short_answer"),
  ...baseContentShape,
  answerKind: z.enum(["text", "number"]),
  accepted: z.array(z.string()).min(1).max(10), // number: exactly one canonical value
  match: z.union([
    z.object({ caseSensitive: z.boolean(), ignorePunctuation: z.boolean() }),
    z.object({ tolerance: z.number().min(0), relative: z.boolean(), unit: z.string().optional() }),
  ]),
  maxLength: z.number().int().min(1).max(200),
  allowAiEquivalence: z.boolean(), // text only
});
export const shortAnswerResponseSchema = z.object({ text: z.string() });

export type ShortAnswerContent = z.infer<typeof shortAnswerContentSchema>;
export type ShortAnswerResponse = z.infer<typeof shortAnswerResponseSchema>;

export function validateShortAnswer(content: ShortAnswerContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const textMatch = "caseSensitive" in content.match;

  if (content.answerKind === "text") {
    if (!textMatch) {
      issues.push({ path: "match", message: "A text answer needs caseSensitive and ignorePunctuation." });
    }
    content.accepted.forEach((answer, index) => {
      const path = `accepted.${String(index)}`;
      const { length } = answer.trim();
      if (length === 0) {
        issues.push({ path, message: "An accepted answer is empty." });
      } else if (length > content.maxLength) {
        issues.push({ path, message: "An accepted answer is longer than maxLength." });
      }
    });
  } else {
    if (textMatch) {
      issues.push({ path: "match", message: "A number answer needs tolerance and relative." });
    }
    // Number("") is 0, so an empty value has to be rejected by itself.
    const [value] = content.accepted;
    if (content.accepted.length !== 1 || !value?.trim() || !Number.isFinite(Number(value))) {
      issues.push({ path: "accepted", message: "A number answer needs exactly one accepted value, a number." });
    }
    if (content.allowAiEquivalence) {
      issues.push({ path: "allowAiEquivalence", message: "Only a text answer can allow AI equivalence." });
    }
  }

  return issues;
}
