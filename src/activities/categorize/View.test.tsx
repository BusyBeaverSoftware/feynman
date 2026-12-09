import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { ActivityViewProps, GradeContext } from "../core/types";
import validFixture from "./fixtures/categorize.json";
import { categorizeContentSchema, type CategorizeContent, type CategorizeResponse } from "./schema";
import { CategorizeView } from "./View";

// Three categories: Mammal, Bird, Fish.
const content = categorizeContentSchema.parse(validFixture);
const ALL = ["Bat", "Penguin", "Shark", "Dolphin", "Seahorse", "Ostrich"];

type Props = Partial<ActivityViewProps<CategorizeContent, CategorizeResponse>>;

/** The view with its response held in state, as ActivityCard holds it. */
function Harness({ response: initial, onChange, mode = "answering", busy = false }: Props) {
  const [response, setResponse] = useState<CategorizeResponse>(initial ?? { placement: {} });
  return (
    <CategorizeView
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

const region = (name: string) => screen.getByRole("region", { name });
const itemsIn = (name: string) =>
  within(region(name))
    .queryAllByRole("listitem")
    .map((row) => row.textContent);
const item = (name: string) => screen.getByRole("button", { name });
const putHere = (name: string) => within(region(name)).getByRole("button", { name: "Put here" });

/** Focuses an item and presses a key on it. */
function press(name: string, key: string, init: KeyboardEventInit = {}) {
  act(() => {
    item(name).focus();
  });
  fireEvent.keyDown(item(name), { key, ...init });
}

describe("CategorizeView", () => {
  it("starts with every item unsorted and the categories numbered in content order", () => {
    render(<Harness />);
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "Unsorted",
      "1. Mammal",
      "2. Bird",
      "3. Fish",
    ]);
    expect(itemsIn("Unsorted")).toEqual(ALL);
  });

  it("sends the focused item to the numbered category and keeps the focus on it", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    press("Penguin", "2");

    expect(itemsIn("2. Bird")).toEqual(["Penguin"]);
    expect(itemsIn("Unsorted")).not.toContain("Penguin");
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ placement: { penguin: "bird" } });
    expect(document.activeElement).toBe(item("Penguin"));

    press("Penguin", "3");
    expect(itemsIn("3. Fish")).toEqual(["Penguin"]);
    expect(document.activeElement).toBe(item("Penguin"));
  });

  it("returns the focused item to the pool with 0", () => {
    const onChange = vi.fn();
    render(<Harness response={{ placement: { penguin: "bird" } }} onChange={onChange} />);

    press("Penguin", "0");

    expect(itemsIn("Unsorted")).toEqual(ALL);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ placement: { penguin: null } });
    expect(document.activeElement).toBe(item("Penguin"));
  });

  it("reaches a fifth category with 5", () => {
    const categories = [1, 2, 3, 4, 5].map((n) => ({ key: String(n), label: `C${String(n)}` }));
    const onChange = vi.fn();
    render(
      <CategorizeView
        content={{ ...content, categories }}
        response={{ placement: {} }}
        mode="answering"
        busy={false}
        onChange={onChange}
      />,
    );
    press("Bat", "5");
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ placement: { bat: "5" } });
  });

  it("ignores keys that name no category", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    for (const key of ["4", "9", "a", " ", "Enter"]) press("Bat", key);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([{ ctrlKey: true }, { altKey: true }, { metaKey: true }])("ignores keys pressed with %j", (modifier) => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    press("Bat", "1", modifier);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("moves the clicked item with a Put here button", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(putHere("3. Fish")).toBeDisabled();

    fireEvent.click(item("Shark"));
    expect(item("Shark")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(putHere("3. Fish"));

    expect(itemsIn("3. Fish")).toEqual(["Shark"]);
    expect(onChange).toHaveBeenLastCalledWith({ placement: { shark: "fish" } });
    expect(item("Shark")).toHaveAttribute("aria-pressed", "false");
    expect(document.activeElement).toBe(item("Shark"));
    expect(putHere("3. Fish")).toBeDisabled();

    fireEvent.click(item("Shark"));
    fireEvent.click(putHere("Unsorted"));
    expect(itemsIn("Unsorted")).toEqual(ALL);
  });

  it("deselects an item clicked twice", () => {
    render(<Harness />);
    fireEvent.click(item("Bat"));
    fireEvent.click(item("Bat"));
    expect(item("Bat")).toHaveAttribute("aria-pressed", "false");
    expect(putHere("1. Mammal")).toBeDisabled();
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "is inert with %j",
    (props) => {
      const onChange = vi.fn();
      render(<Harness {...props} onChange={onChange} />);
      for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
      fireEvent.keyDown(item("Bat"), { key: "1" });
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  it("says in text whether each item is right, and where it belongs if not", () => {
    render(<Harness mode="graded" response={{ placement: { bat: "mammal", penguin: "fish" } }} />);
    expect(itemsIn("1. Mammal")).toEqual(["Bat  Correct"]);
    expect(itemsIn("3. Fish")).toEqual(["Penguin  Not quite (belongs in Bird)"]);
    expect(itemsIn("Unsorted")).toContain("Shark  Not quite (belongs in Fish)");
    const mark = screen.getAllByText("Not quite")[0]?.closest(".outcome-mark");
    expect(mark?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it("gives away nothing while answering", () => {
    render(<Harness response={{ placement: { bat: "mammal", penguin: "fish" } }} />);
    expect(screen.queryByText(/Correct|Not quite|belongs/)).not.toBeInTheDocument();
  });

  it("can be checked in an ActivityCard once one item is placed", async () => {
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
    const check = screen.getByRole("button", { name: "Check" });
    expect(check).toBeDisabled();

    press("Bat", "1");
    press("Bat", "0");
    expect(check).toBeDisabled();
    press("Bat", "1");
    await act(async () => {
      fireEvent.click(check);
      await Promise.resolve();
    });

    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1 of 6 items are in the right category.")).toBeInTheDocument();
  });
});
