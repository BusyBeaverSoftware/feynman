// Flashcard-deck content and response (spec: Scope & Budget » Activity: flashcards).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

export const flashcardsContentSchema = z.object({
  type: z.literal("flashcards"),
  ...baseContentShape,
  hints: z.array(z.string()).max(0), // no hints for this type, so ActivityCard shows no Hint button
  cards: z
    .array(z.object({ key: z.string(), front: z.string(), back: z.string(), mnemonic: z.string().optional() }))
    .min(3)
    .max(30),
});
// The rating names are stored and read by spaced review: do not rename them.
export const ratingSchema = z.enum(["again", "hard", "good", "easy"]);
export const flashcardsResponseSchema = z.object({ ratings: z.record(ratingSchema) });

export type FlashcardsContent = z.infer<typeof flashcardsContentSchema>;
export type FlashcardsResponse = z.infer<typeof flashcardsResponseSchema>;
export type Rating = z.infer<typeof ratingSchema>;

export function validateFlashcards(content: FlashcardsContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const keys = new Set<string>();

  content.cards.forEach((card, index) => {
    const path = `cards.${String(index)}`;
    if (keys.has(card.key)) {
      issues.push({ path: `${path}.key`, message: `The key "${card.key}" is used more than once.` });
    }
    keys.add(card.key);

    for (const side of ["front", "back"] as const) {
      if (card[side].trim() === "") {
        issues.push({ path: `${path}.${side}`, message: `The ${side} of a card must not be empty.` });
      }
    }
  });

  return issues;
}
