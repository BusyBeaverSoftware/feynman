import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dismissSuggestion } from "../ipc/db";
import { generateLesson, generateRemedialLesson, onProgress, type GenerationProgress } from "../ipc/gen";
import { SuggestionCard } from "./SuggestionCard";

vi.mock("../ipc/db");
vi.mock("../ipc/gen");

const objectives = [
  { key: "a", text: "Alpha", mastery: 0.3 },
  { key: "b", text: "Beta", mastery: 0.45 },
];
let emit: (progress: GenerationProgress) => void;
const unlisten = vi.fn();
const onDismissed = vi.fn();
const event = (phase: GenerationProgress["phase"], extra: Partial<GenerationProgress> = {}): GenerationProgress => ({
  courseId: "c",
  lessonId: "r1",
  phase,
  pct: 50,
  message: "",
  ...extra,
});

function renderCard() {
  return render(
    <MemoryRouter>
      <SuggestionCard courseId="c" lessonId="l1" objectives={objectives} onDismissed={onDismissed} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(onProgress).mockImplementation((callback) => {
    emit = callback;
    return Promise.resolve(unlisten);
  });
  vi.mocked(generateRemedialLesson).mockResolvedValue("r1");
  vi.mocked(generateLesson).mockResolvedValue();
  vi.mocked(dismissSuggestion).mockResolvedValue();
});

describe("SuggestionCard", () => {
  it("is a labelled region listing the objectives", () => {
    renderCard();
    const region = screen.getByRole("region", { name: "A suggestion" });
    expect(region).toHaveTextContent("You seem shaky on: Alpha, Beta. Add a 10-minute review lesson?");
  });

  it("adds the lesson once, disables the button, and offers the review lesson when done", async () => {
    renderCard();
    const add = screen.getByRole("button", { name: "Add lesson" });
    fireEvent.click(add);
    expect(add).toBeDisabled();
    expect(await screen.findByRole("status")).toBeInTheDocument();
    expect(generateRemedialLesson).toHaveBeenCalledExactlyOnceWith("c", "l1", ["a", "b"]);

    act(() => {
      emit(event("writing"));
    });
    expect(screen.getByRole("status")).toHaveTextContent("writing (50%)");
    act(() => {
      emit(event("done", { pct: 100 }));
    });
    expect(screen.getByRole("link", { name: "Open review lesson" })).toHaveAttribute("href", "/course/c/r1");
  });

  it("ignores events of other lessons", async () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Add lesson" }));
    await screen.findByRole("status");
    act(() => {
      emit(event("done", { lessonId: "other" }));
    });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows Failed with Retry, which generates the lesson again", async () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Add lesson" }));
    await screen.findByRole("status");
    act(() => {
      emit(event("failed", { message: "no network" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Failed no network");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(generateLesson).toHaveBeenCalledExactlyOnceWith("r1");
    await waitFor(() => {
      expect(screen.getByRole("status")).toBeInTheDocument();
    });
  });

  it("reports a failed command and lets the learner try again", async () => {
    vi.mocked(generateRemedialLesson).mockRejectedValueOnce(new Error("offline"));
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Add lesson" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("offline");
    expect(screen.getByRole("button", { name: "Add lesson" })).toBeEnabled();
  });

  it("dismisses every listed objective with its mastery on Not now", async () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => {
      expect(onDismissed).toHaveBeenCalledOnce();
    });
    expect(dismissSuggestion).toHaveBeenCalledWith("c", "a", 0.3);
    expect(dismissSuggestion).toHaveBeenCalledWith("c", "b", 0.45);
    expect(generateRemedialLesson).not.toHaveBeenCalled();
  });

  it("keeps the card when a dismissal fails", async () => {
    vi.mocked(dismissSuggestion).mockRejectedValue(new Error("disk full"));
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
    expect(onDismissed).not.toHaveBeenCalled();
  });

  it("unlistens on unmount", async () => {
    const { unmount } = renderCard();
    await waitFor(() => {
      expect(onProgress).toHaveBeenCalled();
    });
    await act(async () => {
      await Promise.resolve();
    });
    unmount();
    expect(unlisten).toHaveBeenCalled();
  });
});
