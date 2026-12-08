// Categorize content and response (spec: Scope & Budget » Activity: categorize).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

export const categorizeContentSchema = z.object({
  type: z.literal("categorize"),
  ...baseContentShape,
  categories: z
    .array(z.object({ key: z.string(), label: z.string() }))
    .min(2)
    .max(5),
  items: z
    .array(z.object({ key: z.string(), text: z.string(), categoryKey: z.string() }))
    .min(4)
    .max(16),
});
// Item key to category key; null while the item is unsorted.
export const categorizeResponseSchema = z.object({ placement: z.record(z.string(), z.string().nullable()) });

export type CategorizeContent = z.infer<typeof categorizeContentSchema>;
export type CategorizeResponse = z.infer<typeof categorizeResponseSchema>;

export function validateCategorize(content: CategorizeContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const categoryKeys = new Set(content.categories.map((category) => category.key));
  const usedKeys = new Set(content.items.map((item) => item.categoryKey));

  const seenCategories = new Set<string>();
  content.categories.forEach((category, index) => {
    const path = `categories.${String(index)}`;
    if (seenCategories.has(category.key)) {
      issues.push({ path: `${path}.key`, message: `The key "${category.key}" is used more than once.` });
    }
    seenCategories.add(category.key);

    if (!usedKeys.has(category.key)) {
      issues.push({ path, message: `No item belongs in "${category.label}".` });
    }
  });

  const seenItems = new Set<string>();
  content.items.forEach((item, index) => {
    const path = `items.${String(index)}`;
    if (seenItems.has(item.key)) {
      issues.push({ path: `${path}.key`, message: `The key "${item.key}" is used more than once.` });
    }
    seenItems.add(item.key);

    if (!categoryKeys.has(item.categoryKey)) {
      issues.push({ path: `${path}.categoryKey`, message: `There is no category "${item.categoryKey}".` });
    }
  });

  return issues;
}
