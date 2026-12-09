import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { ActivityViewProps, GradeContext, GradeResult } from "../core/types";
import { definePlugin } from "../registry";
import validFixture from "./fixtures/short_answer.json";
import { shortAnswerPlugin } from "./index";
import { shortAnswerContentSchema, type ShortAnswerContent, type ShortAnswerResponse } from "./schema";
import { ShortAnswerView } from "./View";

const content = shortAnswerContentSchema.parse(validFixture);
const withUnit: ShortAnswerContent = {
  ...content,
  answerKind: "number",
  accepted: ["9.81"],
  match: { tolerance: 0.01, relative: false, unit: "m/s²" },
  allowAiEquivalence: false,
};

type Props = Partial<ActivityViewProps<ShortAnswerContent, ShortAnswerResponse>>;

function renderView(props: Props = {}) {
  return render(
    <ShortAnswerView
      content={content}
      response={{ text: "" }}
      mode="answering"
      busy={false}
      onChange={vi.fn()}
      {...props}
    />,
  );
}

const input = () => screen.getByRole<HTMLInputElement>("textbox", { name: /Your answer/ });

const graded = (rawScore: number): GradeResult => ({
  rawScore,
  score: rawScore * 0.85,
  outcome: rawScore === 1 ? "partial" : "incorrect",
  feedback: "",
  grader: "deterministic",
  reviewSeeds: [],
});

describe("ShortAnswerView", () => {
  it("labels a single-line input limited to maxLength, and reports what is typed", () => {
    const onChange = vi.fn();
    renderView({ onChange });
    expect(input()).toHaveAttribute("maxlength", "40");
    fireEvent.change(input(), { target: { value: "ribosome" } });
    expect(onChange).toHaveBeenCalledWith({ text: "ribosome" });
  });

  it("shows the unit as a suffix of the input", () => {
    renderView({ content: withUnit });
    expect(input().nextElementSibling).toHaveTextContent("m/s²");
  });

  it.each<[string, ShortAnswerContent]>([
    ["a text answer", content],
    ["a number without a unit", { ...withUnit, match: { tolerance: 0, relative: false } }],
  ])("shows no suffix for %s", (_name, shown) => {
    renderView({ content: shown });
    expect(input().nextElementSibling).toBeNull();
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "is disabled with %j",
    (props) => {
      renderView(props);
      expect(input()).toBeDisabled();
    },
  );

  it.each([
    [1, "Correct"],
    [0, "Not quite"],
  ])("says in words how a rawScore of %i was graded", (rawScore, words) => {
    renderView({ mode: "graded", result: graded(rawScore) });
    const mark = screen.getByText(words).closest(".outcome-mark");
    expect(mark?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it("shows no verdict while answering", () => {
    renderView({ result: graded(1) });
    expect(screen.queryByText(/Correct|Not quite/)).not.toBeInTheDocument();
  });

  it("submits on Ctrl+Enter in an ActivityCard, once something is typed", async () => {
    const gradeContext: GradeContext = {
      aiGrade: () => Promise.reject(new Error("no AI in tests")),
      labs: stubLabHost,
      online: false,
    };
    const onAttempt = vi.fn();
    render(
      <ActivityCard
        activityId="activity-1"
        content={withUnit}
        priorAttemptCount={0}
        gradeContext={gradeContext}
        askConfidence={false}
        onAttempt={onAttempt}
        resolvePlugin={() => definePlugin(shortAnswerPlugin)}
      />,
    );
    const pressCtrlEnter = () =>
      act(async () => {
        fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true });
        await Promise.resolve();
      });

    fireEvent.change(input(), { target: { value: "   " } });
    await pressCtrlEnter();
    expect(onAttempt).not.toHaveBeenCalled();

    fireEvent.change(input(), { target: { value: "9.81" } });
    await pressCtrlEnter();
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(onAttempt.mock.calls[0]?.[0]).toMatchObject({ response: { text: "9.81" } });
    expect(screen.getAllByText("Correct")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(input()).toHaveValue("");
  });
});
