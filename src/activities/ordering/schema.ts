// Ordering content and response (spec: Scope & Budget » Activity: ordering).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

export const orderingContentSchema = z.object({
  type: z.literal("ordering"),
  ...baseContentShape,
  items: z
    .array(z.object({ key: z.string(), text: z.string() }))
    .min(3)
    .max(10), // listed in the correct order
  monospace: z.boolean(), // render items as code lines
});
export const orderingResponseSchema = z.object({ order: z.array(z.string()) });

export type OrderingContent = z.infer<typeof orderingContentSchema>;
export type OrderingResponse = z.infer<typeof orderingResponseSchema>;

export function validateOrdering(content: OrderingContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const keys = new Set<string>();
  const texts = new Set<string>();

  content.items.forEach((item, index) => {
    const path = `items.${String(index)}`;
    if (keys.has(item.key)) {
      issues.push({ path: `${path}.key`, message: `The key "${item.key}" is used more than once.` });
    }
    keys.add(item.key);

    // Two items that read the same would make two orders equally right. Case is kept: code depends on it.
    const text = item.text.trim();
    if (texts.has(text)) {
      issues.push({ path: `${path}.text`, message: "Two items have the same text." });
    }
    texts.add(text);
  });

  return issues;
}
