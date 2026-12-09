/** The spaced-review commands (src-tauri/src/db/commands.rs). */
import { invoke } from "@tauri-apps/api/core";
import type { NewReview, NewReviewCard, ReviewSessionCard } from "./types";

export function setCourseReviewEnabled(id: string, enabled: boolean): Promise<void> {
  return invoke("set_course_review_enabled", { id, enabled });
}

/** Skips the cards the activity already has; resolves to the number added. */
export function addReviewCards(activityId: string, cards: NewReviewCard[]): Promise<number> {
  return invoke("add_review_cards", { activityId, cards });
}

/** The due cards to review now, within the session and new-card limits. */
export function listReviewSession(): Promise<ReviewSessionCard[]> {
  return invoke("list_review_session");
}

export function recordReview(review: NewReview): Promise<void> {
  return invoke("record_review", { ...review });
}

export function setCardSuspended(id: string, suspended: boolean): Promise<void> {
  return invoke("set_card_suspended", { id, suspended });
}

export function countDueCards(): Promise<number> {
  return invoke("count_due_cards");
}
