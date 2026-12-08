import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { ActivityViewProps, GradeContext } from "../core/types";
import validFixture from "./fixtures/ordering.json";
import { orderingPlugin } from "./index";
import { initialOrder } from "./initialOrder";
import { orderingContentSchema, type OrderingContent, type OrderingResponse } from "./schema";
import { OrderingView } from "./View";

const content = orderingContentSchema.parse(validFixture);
const [evaporation, condensation, precipitation, runoff] = content.items.map((item) => item.text);
const keys = content.items.map((item) => item.key);

type Props = Partial<ActivityViewProps<OrderingContent, OrderingResponse>>;

/** The view with its response held in state, as ActivityCard holds it. */
function Harness({ content: shown = content, response: initial, onChange, mode = "answering", busy = false }: Props) {
  const [response, setResponse] = useState<OrderingResponse>(initial ?? { order: keys });
  return (
    <OrderingView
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

const buttons = () => screen.getAllByRole("button").filter((button) => button.hasAttribute("aria-pressed"));
const texts = () => buttons().map((button) => button.querySelector("span:not([aria-hidden]), code")?.textContent);
const pressed = () => buttons().map((button) => button.getAttribute("aria-pressed") === "true");

function focus(index: number) {
  act(() => {
    buttons()[index]?.focus();
  });
}

/** Presses a key on the focused item; returns the event. */
function press(key: string, init: KeyboardEventInit = {}) {
  const target = document.activeElement;
  if (!target) throw new Error("nothing is focused");
  const event = createEvent.keyDown(target, { key, ...init });
  fireEvent(target, event);
  return event;
}

describe("OrderingView", () => {
  it("lists the items in the response's order, each a button named by its text", () => {
    render(<Harness response={{ order: [...keys].reverse() }} />);
    expect(texts()).toEqual([runoff, precipitation, condensation, evaporation]);
    expect(screen.getByRole("button", { name: runoff })).toHaveAttribute("aria-pressed", "false");
  });

  it("lifts with Space, moves with the arrows and drops with Space, focus following the item", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    focus(0);

    expect(press(" ").defaultPrevented).toBe(true);
    expect(pressed()).toEqual([true, false, false, false]);
    expect(screen.getByRole("button", { name: evaporation })).toHaveAttribute("aria-pressed", "true");

    expect(press("ArrowDown").defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith({ order: [keys[1], keys[0], keys[2], keys[3]] });
    expect(document.activeElement).toBe(buttons()[1]);
    expect(document.activeElement).toHaveTextContent(evaporation ?? "");
    expect(screen.getByText(`Moved ${evaporation ?? ""} to position 2 of 4`)).toHaveAttribute("aria-live", "polite");

    press("ArrowRight");
    expect(texts()).toEqual([condensation, precipitation, evaporation, runoff]);
    press("ArrowUp");
    press("ArrowLeft");
    expect(texts()).toEqual([evaporation, condensation, precipitation, runoff]);
    expect(document.activeElement).toBe(buttons()[0]);

    press(" ");
    expect(pressed()).toEqual([false, false, false, false]);
    onChange.mockClear();
    press("ArrowDown");
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(buttons()[1]);
  });

  it("does not move a lifted item past either end", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    focus(0);
    press(" ");
    press("ArrowUp");
    press(" ");
    focus(3);
    press(" ");
    press("ArrowDown");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("moves focus with the arrows while nothing is lifted, wrapping around", () => {
    render(<Harness />);
    focus(0);
    press("ArrowUp");
    expect(document.activeElement).toBe(buttons()[3]);
    press("ArrowDown");
    expect(document.activeElement).toBe(buttons()[0]);
  });

  it("toggles by mouse click, with one item lifted at a time", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: evaporation }));
    fireEvent.click(screen.getByRole("button", { name: precipitation }));
    expect(pressed()).toEqual([false, false, true, false]);
    fireEvent.click(screen.getByRole("button", { name: precipitation }));
    expect(pressed()).toEqual([false, false, false, false]);
  });

  it("drops the item with Escape", () => {
    render(<Harness />);
    focus(1);
    press(" ");
    press("Escape");
    expect(pressed()).toEqual([false, false, false, false]);
  });

  it.each([{ ctrlKey: true }, { altKey: true }, { metaKey: true }])("ignores keys pressed with %j", (modifier) => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    focus(0);
    expect(press(" ", modifier).defaultPrevented).toBe(false);
    expect(pressed()).toEqual([false, false, false, false]);
    press(" ");
    expect(press("ArrowDown", modifier).defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "is inert with %j",
    (props) => {
      render(<Harness {...props} />);
      for (const button of buttons()) expect(button).toBeDisabled();
    },
  );

  it("shows the correct order only when graded", () => {
    const response = { order: [...keys].reverse() };
    const answering = render(<Harness response={response} />);
    expect(screen.queryByRole("list", { name: "Correct order" })).not.toBeInTheDocument();
    answering.unmount();

    render(<Harness response={response} mode="graded" />);
    const list = screen.getByRole("list", { name: "Correct order" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([evaporation, condensation, precipitation, runoff]);
  });

  it("renders code lines with their indentation when monospace", () => {
    const items = [
      { key: "a", text: "for n in numbers:" },
      { key: "b", text: "    total += n" },
      { key: "c", text: "print(total)" },
    ];
    render(<Harness content={{ ...content, monospace: true, items }} response={{ order: ["b", "c", "a"] }} />);
    const code = buttons()[0]?.querySelector("code");
    expect(code?.textContent).toBe("    total += n");
    expect(code).toHaveStyle({ whiteSpace: "pre" });
  });

  it("renders no <code> when not monospace", () => {
    render(<Harness />);
    expect(document.querySelector("code")).toBeNull();
  });

  it("starts shuffled in an ActivityCard, submits on Ctrl+Enter and resets on Try again", async () => {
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
    const start = texts();
    expect(start).not.toEqual([evaporation, condensation, precipitation, runoff]);

    focus(0);
    press(" ");
    press("ArrowDown");
    const submitted = texts();
    await act(async () => {
      press("Enter", { ctrlKey: true });
      await Promise.resolve();
    });
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(texts()).toEqual(submitted);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(texts()).toEqual(start);
    expect(pressed()).toEqual([false, false, false, false]);
  });

  it("can submit only a permutation of the item keys", () => {
    expect(orderingPlugin.initialResponse(content)).toEqual({ order: initialOrder(content) });
    expect(orderingPlugin.canSubmit(content, { order: [...keys].reverse() })).toBe(true);
    expect(orderingPlugin.canSubmit(content, { order: keys.slice(1) })).toBe(false);
    expect(orderingPlugin.canSubmit(content, { order: [...keys.slice(1), keys[1] ?? ""] })).toBe(false);
    expect(orderingPlugin.canSubmit(content, { order: [...keys, "extra"] })).toBe(false);
  });
});
