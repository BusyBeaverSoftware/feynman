import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { ActivityViewProps, GradeContext } from "../core/types";
import validFixture from "./fixtures/flashcards.json";
import { flashcardsContentSchema, type FlashcardsContent, type FlashcardsResponse } from "./schema";
import { FlashcardsView } from "./View";

const content = flashcardsContentSchema.parse(validFixture);

type Props = Partial<ActivityViewProps<FlashcardsContent, FlashcardsResponse>>;

/** The view with its response held in state, as ActivityCard holds it. */
function Harness({ response: initial, onChange, mode = "answering", busy = false }: Props) {
  const [response, setResponse] = useState<FlashcardsResponse>(initial ?? { ratings: {} });
  return (
    <FlashcardsView
      content={content}
      response={response}
      mode={mode}
      busy={busy}
      onChange={(next) => {
        onChange?.(next);
        setResponse(next);
      }}
    />
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const flipButton = () => button("Flip (Space)");
const ratingButtons = () => ["Again (1)", "Hard (2)", "Good (3)", "Easy (4)"].map(button);
const progress = () =>
  within(screen.getByRole("list", { name: "Progress" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);
const shows = (n: number) => screen.queryByText(`Card ${String(n)} of 3`) !== null;
const flipped = () => screen.queryByText(/^The /) !== null; // every back of the fixture starts with "The"

/** Presses a key on the focused button, or on Flip; returns the event. */
function press(key: string, init: KeyboardEventInit = {}) {
  const target = document.activeElement?.tagName === "BUTTON" ? document.activeElement : flipButton();
  const event = createEvent.keyDown(target, { key, ...init });
  fireEvent(target, event);
  return event;
}

describe("FlashcardsView", () => {
  it("starts on the front of the first card with nothing rated", () => {
    render(<Harness />);
    expect(shows(1)).toBe(true);
    expect(screen.getByText("SI base unit of length")).toBeInTheDocument();
    expect(flipped()).toBe(false);
    expect(progress()).toEqual(["Card 1: not rated", "Card 2: not rated", "Card 3: not rated"]);
    for (const rating of ratingButtons()) expect(rating).toBeDisabled();
    expect(button("Previous")).toBeDisabled();
  });

  it("flips with Space, without also clicking the focused button, and with the Flip button", () => {
    render(<Harness />);
    expect(press(" ").defaultPrevented).toBe(true);
    expect(screen.getByText("The metre (m)")).toBeInTheDocument();
    for (const rating of ratingButtons()) expect(rating).toBeEnabled();
    press(" ");
    expect(flipped()).toBe(false);
    fireEvent.click(flipButton());
    expect(flipped()).toBe(true);
  });

  it("shows the mnemonic only on the back", () => {
    render(<Harness />);
    press("ArrowRight");
    expect(screen.queryByText(/Mnemonic/)).not.toBeInTheDocument();
    press(" ");
    expect(screen.getByText("Mnemonic: The only base unit with a prefix in its name.")).toBeInTheDocument();
  });

  it.each([
    ["1", "again"],
    ["2", "hard"],
    ["3", "good"],
    ["4", "easy"],
  ])("rates with key %s as %s only once flipped, then shows the next card", (key, rating) => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    press(key);
    expect(onChange).not.toHaveBeenCalled();

    press(" ");
    press(key);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ratings: { length: rating } });
    expect(shows(2)).toBe(true);
    expect(flipped()).toBe(false);
    expect(progress()).toEqual([`Card 1: ${rating}`, "Card 2: not rated", "Card 3: not rated"]);
  });

  it("skips rated cards, wraps around, and stays put once every card is rated", () => {
    render(<Harness response={{ ratings: { mass: "hard" } }} />);
    press(" ");
    press("3"); // card 1: skips the rated card 2
    expect(shows(3)).toBe(true);
    press("ArrowLeft");
    press("ArrowLeft");
    press(" ");
    press("1"); // card 1 again: re-rated, and card 3 is the only unrated one
    expect(shows(3)).toBe(true);
    press(" ");
    press("4");
    expect(shows(3)).toBe(true);
    expect(flipped()).toBe(false);
    expect(progress()).toEqual(["Card 1: again", "Card 2: hard", "Card 3: easy"]);
  });

  it("wraps from the last card to an unrated earlier one", () => {
    render(<Harness />);
    press("ArrowRight");
    press("ArrowRight");
    press(" ");
    press("3");
    expect(shows(1)).toBe(true);
  });

  it("moves between cards with the arrows and the buttons, front up, stopping at the ends", () => {
    render(<Harness />);
    press("ArrowLeft");
    expect(shows(1)).toBe(true);
    press(" ");
    expect(press("ArrowRight").defaultPrevented).toBe(true);
    expect(shows(2)).toBe(true);
    expect(flipped()).toBe(false);
    press("ArrowRight");
    press("ArrowRight");
    expect(shows(3)).toBe(true);
    expect(button("Next")).toBeDisabled();
    press("ArrowLeft");
    expect(shows(2)).toBe(true);
    fireEvent.click(button("Previous"));
    expect(shows(1)).toBe(true);
    fireEvent.click(button("Next"));
    expect(shows(2)).toBe(true);
  });

  it("keeps the focus where the shortcuts work when the used button becomes disabled", () => {
    render(<Harness />);
    const click = (name: string) => {
      act(() => {
        button(name).focus();
      });
      fireEvent.click(button(name));
    };

    click("Next");
    expect(document.activeElement).toBe(button("Next")); // still enabled, so the focus stays
    click("Next");
    expect(document.activeElement).toBe(flipButton());
    click("Previous");
    click("Previous");
    expect(document.activeElement).toBe(flipButton());
    press(" ");
    click("Good (3)");
    expect(document.activeElement).toBe(flipButton());
    expect(progress()[0]).toBe("Card 1: good");
  });

  it.each([{ ctrlKey: true }, { altKey: true }, { metaKey: true }])("ignores keys pressed with %j", (modifier) => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(press(" ", modifier).defaultPrevented).toBe(false);
    expect(flipped()).toBe(false);
    press("ArrowRight", modifier);
    expect(shows(1)).toBe(true);
    press(" ");
    press("1", modifier);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "is inert with %j",
    (props) => {
      const onChange = vi.fn();
      render(<Harness {...props} onChange={onChange} />);
      for (const control of screen.getAllByRole("button")) expect(control).toBeDisabled();
      expect(press(" ").defaultPrevented).toBe(false);
      press("ArrowRight");
      press("1");
      expect(flipped()).toBe(false);
      expect(shows(1)).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  it("has no Hint button in an ActivityCard, and can be checked once a card is rated", async () => {
    const gradeContext: GradeContext = {
      aiGrade: () => Promise.reject(new Error("no AI in tests")),
      labs: stubLabHost,
      online: false,
    };
    const onAttempt = vi.fn();
    render(
      <ActivityCard
        activityId="activity-1"
        content={content}
        priorAttemptCount={0}
        gradeContext={gradeContext}
        askConfidence={false}
        onAttempt={onAttempt}
      />,
    );
    expect(screen.queryByRole("button", { name: /Hint/ })).not.toBeInTheDocument();
    expect(button("Check")).toBeDisabled();

    press(" ");
    press("3");
    await act(async () => {
      fireEvent.click(button("Check"));
      await Promise.resolve();
    });

    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Self-checked")).toBeInTheDocument();
    expect(screen.getByText("You rated 1 of 3 cards; 1 as good or easy.")).toBeInTheDocument();
  });
});
