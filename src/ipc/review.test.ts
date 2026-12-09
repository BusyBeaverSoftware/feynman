import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import * as review from "./review";
import type { NewReview, NewReviewCard } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const card: NewReviewCard = {
  itemKey: "one",
  front: "Front",
  back: "Back",
  fsrsJson: "{}",
  dueAt: "2026-01-01T00:00:00.000Z",
};
const rating: NewReview = {
  cardId: "card",
  rating: "good",
  fsrsJson: "{}",
  dueAt: "2026-01-02T00:00:00.000Z",
  elapsedMs: 1500,
};

describe("review IPC", () => {
  it("calls the backend commands by name with their arguments", async () => {
    await review.setCourseReviewEnabled("course", true);
    await review.addReviewCards("activity", [card]);
    await review.listReviewSession();
    await review.recordReview(rating);
    await review.setCardSuspended("card", true);
    await review.countDueCards();

    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["set_course_review_enabled", { id: "course", enabled: true }],
      ["add_review_cards", { activityId: "activity", cards: [card] }],
      ["list_review_session"],
      ["record_review", rating],
      ["set_card_suspended", { id: "card", suspended: true }],
      ["count_due_cards"],
    ]);
  });
});
