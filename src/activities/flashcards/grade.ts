// Flashcard grading: the learner rates themself (spec: Scope & Budget » Activity: flashcards).
import { outcomeFor } from "../core/scoring";
import type { GradeResult } from "../core/types";
import type { FlashcardsContent, FlashcardsResponse } from "./schema";

/** Takes no hint count: the type has no hints, so there is no penalty. */
export function gradeFlashcards(content: FlashcardsContent, response: FlashcardsResponse): GradeResult {
  // A Map, so a card keyed "constructor" does not read an inherited property as its rating.
  const ratings = new Map(Object.entries(response.ratings));
  const cards = content.cards.map((card) => {
    const rating = ratings.get(card.key);
    return { card, rated: rating !== undefined, known: rating === "good" || rating === "easy" };
  });
  const rated = cards.filter((entry) => entry.rated).length;
  const known = cards.filter((entry) => entry.known).length;
  const rawScore = known / cards.length;

  return {
    rawScore,
    score: rawScore,
    outcome: rated < cards.length ? "ungraded" : outcomeFor(rawScore, rawScore),
    items: cards.map((entry) => ({ itemKey: entry.card.key, score: entry.known ? 1 : 0, correct: entry.known })),
    feedback: `You rated ${String(rated)} of ${String(cards.length)} cards; ${String(known)} as good or easy.`,
    grader: "self",
    reviewSeeds: content.cards.map((card) => ({
      itemKey: card.key,
      front: card.front,
      back: card.mnemonic ? `${card.back}\n\nMnemonic: ${card.mnemonic}` : card.back,
    })),
  };
}
