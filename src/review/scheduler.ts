// FSRS scheduling with ts-fsrs's default parameters and a 0.9 target retention (DEC-37). The only
// place FSRS state is computed: the backend stores the JSON and the due date as given.
import { createEmptyCard, fsrs, generatorParameters, Rating, TypeConvert, type CardInput } from "ts-fsrs";

const scheduler = fsrs(generatorParameters({ request_retention: 0.9 }));

const RATINGS = {
  1: { grade: Rating.Again, name: "again" },
  2: { grade: Rating.Hard, name: "hard" },
  3: { grade: Rating.Good, name: "good" },
  4: { grade: Rating.Easy, name: "easy" },
} as const;

export type RatingKey = keyof typeof RATINGS;
export type RatingName = (typeof RATINGS)[RatingKey]["name"];

/** A card's FSRS state as stored, with the time it is next due (ISO-8601 UTC). */
export interface CardState {
  fsrsJson: string;
  dueAt: string;
}

function stored(card: { due: Date }): CardState {
  return { fsrsJson: JSON.stringify(card), dueAt: card.due.toISOString() };
}

/** The state of a card never reviewed: due at once. */
export function newCardState(now: Date): CardState {
  return stored(createEmptyCard(now));
}

/** The state after rating a card at `now`. */
export function rateCard(card: { fsrsJson: string }, rating: RatingKey, now: Date): CardState & { rating: RatingName } {
  const { grade, name } = RATINGS[rating];
  // TypeConvert turns the dates back from the strings JSON made of them.
  const previous = TypeConvert.card(JSON.parse(card.fsrsJson) as CardInput);
  return { ...stored(scheduler.next(previous, now, grade).card), rating: name };
}
