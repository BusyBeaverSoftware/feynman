// Turns a grade's review seeds into review cards (spec: Scope & Budget » Spaced review).
import type { GradeResult, Outcome } from "../activities/core/types";
import { addReviewCards } from "../ipc/review";
import type { Attempt, Course } from "../ipc/types";
import { newCardState } from "./scheduler";

type ReviewCourse = Pick<Course, "depth" | "reviewEnabled">;

// An `ungraded` or `pending` answer has not been graded yet.
const GRADED: readonly string[] = ["correct", "partial", "incorrect"] satisfies Outcome[];

/** Adds the cards for a graded activity, if its course takes them. Adding a card again does nothing. */
export async function seedReviewCards(course: ReviewCourse, activityId: string, result: GradeResult): Promise<void> {
  // Depth 1 never adds cards, whatever the course row says.
  if (!course.reviewEnabled || course.depth < 2) return;
  if (!GRADED.includes(result.outcome) || result.reviewSeeds.length === 0) return;
  const state = newCardState(new Date());
  await addReviewCards(
    activityId,
    result.reviewSeeds.map(({ itemKey, front, back }) => ({ itemKey, front, back, ...state })),
  );
}

/** The same for an answer given earlier: the latest of the activity's attempts that was graded. */
export async function seedFromAttempts(
  course: ReviewCourse,
  activityId: string,
  attempts: readonly Attempt[], // first to latest
): Promise<void> {
  const latest = [...attempts].reverse().find((attempt) => GRADED.includes(attempt.outcome));
  // resultJson is the GradeResult this app wrote.
  if (latest) await seedReviewCards(course, activityId, latest.resultJson as GradeResult);
}
