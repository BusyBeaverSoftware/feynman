import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { ActivityViewProps, GradeContext } from "../core/types";
import validFixture from "./fixtures/mcq.json";
import { mcqContentSchema, type McqContent, type McqResponse } from "./schema";
import { McqView } from "./View";

const content = mcqContentSchema.parse(validFixture);
const ordered: McqContent = { ...content, shuffle: false };

type Props = Partial<ActivityViewProps<McqContent, McqResponse>>;

/** The view with its response held in state, as ActivityCard holds it. */
function Harness({ content: shown = ordered, response: initial, onChange, mode = "answering", busy = false }: Props) {
  const [response, setResponse] = useState<McqResponse>(initial ?? { selected: [] });
  return (
    <McqView
      content={shown}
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

const inputs = (role: "checkbox" | "radio" = "checkbox") => screen.getAllByRole<HTMLInputElement>(role);
const checked = (role?: "checkbox" | "radio") => inputs(role).map((input) => input.checked);
const labels = () => inputs().map((input) => input.closest("label")?.textContent);

/** Presses a key on the focused input, or on the first one; returns the event. */
function press(key: string, init: KeyboardEventInit = {}) {
  const target = document.activeElement?.tagName === "INPUT" ? document.activeElement : document.querySelector("input");
  if (!target) throw new Error("no input");
  const event = createEvent.keyDown(target, { key, ...init });
  fireEvent(target, event);
  return event;
}

describe("McqView", () => {
  it("numbers the options in a fieldset that says how many to choose", () => {
    render(<Harness />);
    expect(screen.getByRole("group", { name: "Select all that apply" })).toBeInTheDocument();
    expect(labels()).toEqual(["1.Red", "2.Green", "3.Blue", "4.Yellow"]);
  });

  it("toggles checkboxes by click and by number key", () => {
    render(<Harness />);
    press("2");
    press("4");
    expect(checked()).toEqual([false, true, false, true]);
    press("2");
    expect(checked()).toEqual([false, false, false, true]);
    fireEvent.click(screen.getByRole("checkbox", { name: /Red/ }));
    expect(checked()).toEqual([true, false, false, true]);
  });

  it("toggles all of six options with keys 1 to 6", () => {
    const options = [1, 2, 3, 4, 5, 6].map((n) => ({
      key: String(n),
      text: `Option ${String(n)}`,
      correct: n === 1,
      rationale: "Because.",
    }));
    render(<Harness content={{ ...ordered, options }} />);
    for (const key of ["1", "2", "3", "4", "5", "6"]) press(key);
    expect(checked()).toEqual([true, true, true, true, true, true]);
  });

  it("selects one radio at a time", () => {
    render(<Harness content={{ ...ordered, multipleCorrect: false }} />);
    expect(screen.getByRole("group", { name: "Choose one answer" })).toBeInTheDocument();
    press("2");
    press("3");
    press("3");
    expect(checked("radio")).toEqual([false, false, true, false]);
    fireEvent.click(screen.getByRole("radio", { name: /Red/ }));
    expect(checked("radio")).toEqual([true, false, false, false]);
  });

  it.each(["checkbox", "radio"] as const)("moves focus between %s inputs with the arrows, wrapping around", (role) => {
    const onChange = vi.fn();
    render(<Harness content={{ ...ordered, multipleCorrect: role === "checkbox" }} onChange={onChange} />);
    const all = inputs(role);
    act(() => {
      all[0]?.focus();
    });

    for (const [key, index] of [
      ["ArrowDown", 1],
      ["ArrowRight", 2],
      ["ArrowUp", 1],
      ["ArrowLeft", 0],
      ["ArrowUp", 3],
      ["ArrowDown", 0],
    ] as const) {
      expect(press(key).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(all[index]);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([{ ctrlKey: true }, { altKey: true }, { metaKey: true }])("ignores keys pressed with %j", (modifier) => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    press("1", modifier);
    expect(press("ArrowDown", modifier).defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ignores keys that name no option", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    for (const key of ["0", "5", "7", "a", " ", "Enter"]) press(key);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "is inert with %j",
    (props) => {
      const onChange = vi.fn();
      render(<Harness {...props} onChange={onChange} />);
      for (const input of inputs()) expect(input).toBeDisabled();
      press("1");
      expect(press("ArrowDown").defaultPrevented).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  it("shows each selected option's rationale and the missed answers when graded", () => {
    render(<Harness mode="graded" response={{ selected: ["red", "yellow"] }} />);
    const rows = inputs().map((input) => input.closest("label")?.parentElement?.textContent);
    expect(rows).toEqual([
      "1.Red CorrectScreens emit red light directly.",
      "2.GreenCorrect answer",
      "3.BlueCorrect answer",
      "4.Yellow Not quiteYellow light is a mix of red and green.",
    ]);
    for (const word of ["Correct", "Not quite"]) {
      const mark = screen.getByText(word).closest(".outcome-mark");
      expect(mark?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it("gives away nothing while answering", () => {
    render(<Harness response={{ selected: ["red"] }} />);
    expect(screen.queryByText(/correct|rationale|Screens emit/i)).not.toBeInTheDocument();
  });

  it("shuffles by the content key, the same way on every render", () => {
    const first = render(<Harness content={content} />);
    const order = labels();
    first.unmount();
    render(<Harness content={content} />);

    expect(labels()).toEqual(order);
    expect(order).not.toEqual(["1.Red", "2.Green", "3.Blue", "4.Yellow"]);

    press("1"); // the number refers to the displayed position
    expect(checked()).toEqual([true, false, false, false]);
  });

  it("keeps its order in an ActivityCard after Try again, and submits on Ctrl+Enter", async () => {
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
    const order = labels();

    press("1");
    await act(async () => {
      press("Enter", { ctrlKey: true });
      await Promise.resolve();
    });
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(labels()).toEqual(order);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(labels()).toEqual(order);
    expect(checked()).toEqual([false, false, false, false]);
  });
});
