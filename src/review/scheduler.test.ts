import { describe, expect, it } from "vitest";
import { newCardState, rateCard } from "./scheduler";

const now = new Date("2026-03-01T12:00:00.000Z");
const state = (json: string) => JSON.parse(json) as { reps: number; due: string; last_review?: string };

describe("review scheduler", () => {
  it("makes a new card that is due at once", () => {
    const card = newCardState(now);

    expect(card.dueAt).toBe(now.toISOString());
    expect(state(card.fsrsJson)).toMatchObject({ reps: 0, due: now.toISOString() });
  });

  it("moves a new card rated Good into the future with one rep", () => {
    const rated = rateCard(newCardState(now), 3, now);

    expect(rated.rating).toBe("good");
    expect(new Date(rated.dueAt).getTime()).toBeGreaterThan(now.getTime());
    expect(state(rated.fsrsJson)).toMatchObject({ reps: 1, due: rated.dueAt, last_review: now.toISOString() });
  });

  it("carries on from the stored state", () => {
    const first = rateCard(newCardState(now), 3, now);
    const later = new Date(first.dueAt);

    const second = rateCard(first, 3, later);

    expect(state(second.fsrsJson).reps).toBe(2);
    expect(new Date(second.dueAt).getTime() - later.getTime()).toBeGreaterThan(24 * 60 * 60 * 1000);
  });

  it("names each rating and schedules a harder one no later than an easier one", () => {
    const card = newCardState(now);

    const rated = ([1, 2, 3, 4] as const).map((rating) => rateCard(card, rating, now));

    expect(rated.map(({ rating }) => rating)).toEqual(["again", "hard", "good", "easy"]);
    const due = rated.map(({ dueAt }) => dueAt);
    expect(due).toEqual([...due].sort());
  });
});
