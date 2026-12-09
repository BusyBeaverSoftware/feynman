import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { ActivityViewProps, GradeContext } from "../core/types";
import validFixture from "./fixtures/fill_blank.json";
import { gradeFillBlank } from "./grade";
import { fillBlankPlugin } from "./index";
import { fillBlankContentSchema, type FillBlankContent, type FillBlankResponse } from "./schema";
import { FillBlankView } from "./View";

const content = fillBlankContentSchema.parse(validFixture);

type Props = Partial<ActivityViewProps<FillBlankContent, FillBlankResponse>>;

/** The view with its response held in state, as ActivityCard holds it. */
function Harness({ content: shown = content, response: initial, onChange, mode = "answering", ...rest }: Props) {
  const [response, setResponse] = useState<FillBlankResponse>(initial ?? fillBlankPlugin.initialResponse(shown));
  return (
    <FillBlankView
      content={shown}
      response={response}
      mode={mode}
      busy={rest.busy ?? false}
      result={rest.result}
      onChange={(next) => {
        onChange?.(next);
        setResponse(next);
      }}
    />
  );
}

const blank = (n: number) => screen.getByLabelText<HTMLInputElement | HTMLSelectElement>(`Blank ${String(n)}`);
const type = (n: number, value: string) => fireEvent.change(blank(n), { target: { value } });

describe("FillBlankView", () => {
  it("renders inputs and selects inline, in template order", () => {
    const { container } = render(<Harness />);
    const paragraph = container.querySelector("p");
    const nodes = [...(paragraph?.childNodes ?? [])].map((node) =>
      node instanceof HTMLElement ? node : node.textContent,
    );
    expect(nodes).toEqual([
      "Photosynthesis happens in the ",
      blank(1),
      ". The plant takes in ",
      blank(2),
      " and releases ",
      blank(3),
      ".",
    ]);
    expect(paragraph).toHaveStyle({ whiteSpace: "pre-wrap" });
    expect([blank(1).tagName, blank(2).tagName, blank(3).tagName]).toEqual(["INPUT", "INPUT", "SELECT"]);
  });

  it("makes the blanks the only focusable controls, in DOM order, so Tab moves between them", () => {
    const { container } = render(<Harness />);
    const focusable = [...container.querySelectorAll<HTMLElement>("a, button, input, select, textarea, [tabindex]")];
    expect(focusable).toEqual([blank(1), blank(2), blank(3)]);
    for (const element of focusable) expect(element.tabIndex).toBeLessThanOrEqual(0);
  });

  it("sizes an input to its longest accepted answer, at least 4", () => {
    const short = { ...content, template: "{{a}}", blanks: [{ key: "a", accepted: ["x"], caseSensitive: false }] };
    const first = render(<Harness />);
    expect(blank(1)).toHaveAttribute("size", "12"); // "chloroplasts"
    expect(blank(2)).toHaveAttribute("size", "14"); // "carbon dioxide"
    first.unmount();
    render(<Harness content={short} />);
    expect(blank(1)).toHaveAttribute("size", "4");
  });

  it("offers the choices after an empty first option", () => {
    render(<Harness />);
    const options = [...blank(3).querySelectorAll("option")];
    expect(options.map((option) => option.value)).toEqual(["", "nitrogen", "oxygen", "hydrogen"]);
    expect(blank(3).value).toBe("");
  });

  it("reports every change with the other values kept", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    type(1, "chloroplast");
    type(3, "oxygen");
    expect(onChange).toHaveBeenLastCalledWith({ values: { organelle: "chloroplast", gas: "", product: "oxygen" } });
    expect(blank(1).value).toBe("chloroplast");
    expect(blank(3).value).toBe("oxygen");
  });

  it("shows a token that has no blank as text", () => {
    const { container } = render(<Harness content={{ ...content, template: "A {{nothing}} token." }} />);
    expect(container.textContent).toBe("A {{nothing}} token.");
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "disables the blanks with %j",
    (props) => {
      render(<Harness {...props} />);
      for (const n of [1, 2, 3]) expect(blank(n)).toBeDisabled();
    },
  );

  it("marks each blank when graded", () => {
    const response = { values: { organelle: "chloroplast", gas: "helium", product: "nitrogen" } };
    const { container } = render(
      <Harness mode="graded" response={response} result={gradeFillBlank(content, response, 0)} />,
    );
    const marks = [...container.querySelectorAll("span:not(.outcome-mark)")];
    expect(marks.map((mark) => mark.textContent.trim())).toEqual([
      "Correct",
      "Not quite (carbon dioxide)",
      "Not quite (oxygen)",
    ]);
    for (const mark of marks) expect(mark.querySelector('.outcome-mark svg[aria-hidden="true"]')).not.toBeNull();
    marks.forEach((mark, index) => {
      expect(mark.previousElementSibling).toBe(blank(index + 1));
    });
  });

  it("gives away nothing while answering", () => {
    const result = gradeFillBlank(content, { values: {} }, 0);
    const { container } = render(<Harness result={result} />);
    expect(container.querySelector("span")).toBeNull();
  });

  it("starts empty, and can be submitted once any blank has text", () => {
    expect(fillBlankPlugin.initialResponse(content)).toEqual({ values: { organelle: "", gas: "", product: "" } });
    expect(fillBlankPlugin.canSubmit(content, { values: { organelle: "", gas: "  ", product: "" } })).toBe(false);
    expect(fillBlankPlugin.canSubmit(content, { values: { organelle: "", gas: "CO2", product: "" } })).toBe(true);
  });

  it("grades in an ActivityCard and clears on Try again", async () => {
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

    type(2, "CO2");
    await act(async () => {
      fireEvent.keyDown(blank(2), { key: "Enter", ctrlKey: true });
      await Promise.resolve();
    });
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1 of 3 blanks correct.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(blank(2).value).toBe("");
  });
});
