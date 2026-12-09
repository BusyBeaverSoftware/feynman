import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { ActivityViewProps, GradeContext } from "../core/types";
import validFixture from "./fixtures/matching.json";
import { gradeMatching } from "./grade";
import { matchingContentSchema, type MatchingContent, type MatchingResponse } from "./schema";
import { MatchingView } from "./View";

const content = matchingContentSchema.parse(validFixture);
const none = { newton: null, joule: null, watt: null };

type Props = Partial<ActivityViewProps<MatchingContent, MatchingResponse>>;

/** The view with its response held in state, as ActivityCard holds it. */
function Harness({ response: initial, onChange, mode = "answering", busy = false, result }: Props) {
  const [response, setResponse] = useState<MatchingResponse>(initial ?? { matches: none });
  return (
    <MatchingView
      content={content}
      response={response}
      mode={mode}
      busy={busy}
      result={result}
      onChange={(next) => {
        onChange?.(next);
        setResponse(next);
      }}
    />
  );
}

const column = (name: "Items to match" | "Matches") =>
  within(screen.getByRole("list", { name })).getAllByRole<HTMLButtonElement>("button");
const left = () => column("Items to match");
const right = () => column("Matches");
const texts = (buttons: HTMLButtonElement[]) => buttons.map((button) => button.textContent);
const lineCount = () => document.querySelectorAll("line").length;

function focus(button: HTMLButtonElement | undefined) {
  act(() => {
    button?.focus();
  });
}

/** Presses a key on the focused button. As in a browser, an Enter nobody cancelled clicks it. */
function press(key: string, init: KeyboardEventInit = {}) {
  const target = document.activeElement;
  if (!(target instanceof HTMLButtonElement)) throw new Error("no focused button");
  const notCancelled = fireEvent.keyDown(target, { key, ...init });
  if (notCancelled && key === "Enter") fireEvent.click(target);
  return !notCancelled;
}

describe("MatchingView", () => {
  it("shows both columns in content order, unconnected", () => {
    render(<Harness />);
    expect(texts(left())).toEqual(["Newton", "Joule", "Watt"]);
    expect(texts(right())).toEqual(["Power", "Force", "Pressure", "Energy"]);
    expect(lineCount()).toBe(0);
    expect(document.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("connects with Enter, ArrowDown, Enter and returns to the left item", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    focus(left()[0]);

    press("Enter");
    expect(left()[0]).toHaveAttribute("aria-pressed", "true");
    expect(document.activeElement).toBe(right()[0]);
    expect(press("ArrowDown")).toBe(true);
    press("Enter");

    expect(onChange).toHaveBeenCalledExactlyOnceWith({ matches: { ...none, newton: "force" } });
    expect(document.activeElement).toBe(left()[0]);
    expect(left()[0]).toHaveAttribute("aria-pressed", "false");
  });

  it("shows the same number on both ends, a description of the match and one line per pair", () => {
    render(<Harness />);
    fireEvent.click(left()[2] as HTMLElement);
    fireEvent.click(right()[0] as HTMLElement);
    fireEvent.click(left()[1] as HTMLElement);
    fireEvent.click(right()[3] as HTMLElement);

    expect(texts(left())).toEqual(["Newton", "2Joule", "3Watt"]);
    expect(texts(right())).toEqual(["3Power", "Force", "Pressure", "2Energy"]);
    expect(left()[2]).toHaveAccessibleDescription("matched with Power");
    expect(right()[0]).toHaveAccessibleDescription("matched with Watt");
    expect(left()[0]).not.toHaveAccessibleDescription();
    expect(lineCount()).toBe(2);
  });

  it("takes a re-used right item from its previous left item", () => {
    const onChange = vi.fn();
    render(<Harness response={{ matches: { ...none, newton: "force" } }} onChange={onChange} />);
    fireEvent.click(left()[1] as HTMLElement);
    fireEvent.click(right()[1] as HTMLElement);

    expect(onChange).toHaveBeenLastCalledWith({ matches: { ...none, joule: "force" } });
    expect(texts(left())).toEqual(["Newton", "2Joule", "Watt"]);
    expect(lineCount()).toBe(1);
  });

  it("moves focus to the current match when a connected left item is picked", () => {
    render(<Harness response={{ matches: { ...none, watt: "energy" } }} />);
    fireEvent.click(left()[2] as HTMLElement);
    expect(document.activeElement).toBe(right()[3]);
  });

  it("moves focus within a column with the up and down arrows, wrapping around", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    for (const buttons of [left(), right()]) {
      focus(buttons[0]);
      press("ArrowUp");
      expect(document.activeElement).toBe(buttons.at(-1));
      press("ArrowDown");
      expect(document.activeElement).toBe(buttons[0]);
      press("ArrowDown");
      expect(document.activeElement).toBe(buttons[1]);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(["Delete", "Backspace"])("clears a match with %s from either end", (key) => {
    const onChange = vi.fn();
    render(<Harness response={{ matches: { newton: "force", joule: "energy", watt: null } }} onChange={onChange} />);

    focus(left()[0]);
    press(key);
    expect(onChange).toHaveBeenLastCalledWith({ matches: { ...none, joule: "energy" } });

    focus(right()[3]);
    press(key);
    expect(onChange).toHaveBeenLastCalledWith({ matches: none });
    expect(lineCount()).toBe(0);

    press(key); // nothing left to clear
    focus(left()[2]);
    press(key);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("does nothing on a right item with no left item picked, also after Escape", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    focus(right()[0]);
    press("Enter");

    focus(left()[0]);
    press("Enter");
    press("Escape");
    expect(left()[0]).toHaveAttribute("aria-pressed", "false");
    press("Enter");
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([{ ctrlKey: true }, { altKey: true }, { metaKey: true }])("ignores keys pressed with %j", (modifier) => {
    const onChange = vi.fn();
    render(<Harness response={{ matches: { ...none, newton: "force" } }} onChange={onChange} />);
    focus(left()[0]);
    expect(press("ArrowDown", modifier)).toBe(false);
    press("Delete", modifier);
    expect(document.activeElement).toBe(left()[0]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "is inert with %j",
    (props) => {
      render(<Harness {...props} />);
      for (const button of [...left(), ...right()]) expect(button).toBeDisabled();
    },
  );

  it("marks each left item and names the right answer when graded", () => {
    const response = { matches: { newton: "force", joule: "pressure", watt: null } };
    render(<Harness mode="graded" response={response} result={gradeMatching(content, response, 0)} />);

    const rows = left().map((button) => button.closest("li")?.lastElementChild?.textContent);
    expect(rows.map((row) => row?.trim())).toEqual([
      "Correct",
      "Not quite (correct: Energy)",
      "Not quite (correct: Power)",
    ]);
    for (const button of left()) {
      expect(button.closest("li")?.querySelector('.outcome-mark svg[aria-hidden="true"]')).not.toBeNull();
    }
    expect(lineCount()).toBe(2);
  });

  it("gives away nothing while answering", () => {
    render(<Harness response={{ matches: { ...none, newton: "power" } }} />);
    expect(screen.queryByText(/Correct|Not quite|correct:/)).not.toBeInTheDocument();
  });

  it("measures the lines again when the window is resized, and stops once unmounted", () => {
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    const { unmount } = render(<Harness response={{ matches: { ...none, newton: "force" } }} />);

    measured.mockClear();
    fireEvent(window, new Event("resize"));
    expect(measured).toHaveBeenCalled();

    unmount();
    measured.mockClear();
    fireEvent(window, new Event("resize"));
    expect(measured).not.toHaveBeenCalled();
    measured.mockRestore();
  });

  it("is graded inside an ActivityCard and starts over on Try again", async () => {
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

    focus(left()[0]);
    press("Enter");
    press("ArrowDown");
    press("Enter");
    await act(async () => {
      press("Enter", { ctrlKey: true });
      await Promise.resolve();
    });
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1 of 3 matched.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(texts(left())).toEqual(["Newton", "Joule", "Watt"]);
    expect(lineCount()).toBe(0);
  });
});
