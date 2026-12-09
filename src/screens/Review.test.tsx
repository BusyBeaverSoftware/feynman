import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listReviewSession, recordReview, setCardSuspended } from "../ipc/review";
import type { ReviewSessionCard } from "../ipc/types";
import { newCardState } from "../review/scheduler";
import { Review } from "./Review";

vi.mock("../ipc/review");

function card(id: string): ReviewSessionCard {
  const state = newCardState(new Date("2026-01-01T00:00:00Z"));
  return { id, front: `Front of ${id}`, back: `Back of ${id}`, ...state, isNew: true, courseId: "c1", lessonId: "l1" };
}

async function renderReview(cards: ReviewSessionCard[]) {
  vi.mocked(listReviewSession).mockResolvedValue(cards);
  render(
    <MemoryRouter initialEntries={["/review"]}>
      <Routes>
        <Route path="/review" element={<Review />} />
        <Route path="/" element={<p>Home screen</p>} />
      </Routes>
    </MemoryRouter>,
  );
  await act(() => Promise.resolve());
}

const press = (key: string) => fireEvent.keyDown(document.body, { key });
const flush = () => act(() => Promise.resolve());

describe("Review", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(recordReview).mockResolvedValue();
    vi.mocked(setCardSuspended).mockResolvedValue();
  });

  it("shows the front, reveals the back on Space, and rates with a number key", async () => {
    await renderReview([card("a"), card("b")]);
    expect(screen.getByText("Front of a")).toBeInTheDocument();
    expect(screen.queryByText("Back of a")).not.toBeInTheDocument();

    expect(fireEvent.keyDown(document.body, { key: " " })).toBe(false); // the page must not scroll
    expect(screen.getByText("Back of a")).toBeInTheDocument();

    press("3");
    await flush();
    expect(recordReview).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ cardId: "a", rating: "good", elapsedMs: expect.any(Number) as number }),
    );
    expect(screen.getByText("Front of b")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Show answer/ })).toHaveFocus();
  });

  it("rates with the labelled buttons", async () => {
    await renderReview([card("a")]);
    fireEvent.click(screen.getByRole("button", { name: /Show answer/ }));
    for (const name of ["Again (1)", "Hard (2)", "Good (3)", "Easy (4)"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Easy (4)" }));
    await flush();
    expect(recordReview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: "a", rating: "easy" }));
  });

  it("ignores the rating keys before the back is shown", async () => {
    await renderReview([card("a")]);
    for (const key of ["1", "2", "3", "4"]) press(key);
    await flush();
    expect(recordReview).not.toHaveBeenCalled();
    expect(screen.getByText("Front of a")).toBeInTheDocument();
  });

  it("suspends with S and moves on without a rating", async () => {
    await renderReview([card("a"), card("b")]);
    press("s");
    await flush();
    expect(setCardSuspended).toHaveBeenCalledExactlyOnceWith("a", true);
    expect(recordReview).not.toHaveBeenCalled();
    expect(screen.getByText("Front of b")).toBeInTheDocument();
  });

  it("keeps the card and shows an alert when saving fails", async () => {
    vi.mocked(recordReview).mockRejectedValue("disk full");
    await renderReview([card("a"), card("b")]);
    press(" ");
    press("1");
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("disk full");
    expect(screen.getByText("Back of a")).toBeInTheDocument();
  });

  it("does not take keys typed into a field", async () => {
    await renderReview([card("a")]);
    document.body.insertAdjacentHTML("beforeend", '<input data-testid="box" />');
    fireEvent.keyDown(screen.getByTestId("box"), { key: "s" });
    await flush();
    expect(setCardSuspended).not.toHaveBeenCalled();
  });

  it("links each card to its lesson", async () => {
    await renderReview([card("a")]);
    expect(screen.getByRole("link", { name: "Open the lesson" })).toHaveAttribute("href", "/course/c1/l1");
  });

  it("says so, and links to Home, when the session is empty", async () => {
    await renderReview([]);
    expect(screen.getByText("Nothing is due for review.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Home" })).toHaveAttribute("href", "/");
  });

  it("says so, and links to Home, when the session is finished", async () => {
    await renderReview([card("a")]);
    press(" ");
    press("4");
    await flush();
    expect(screen.getByText("Review finished. Well done.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Home" })).toBeInTheDocument();
  });
});
