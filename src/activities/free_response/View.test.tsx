import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { AiGradeResponse, GradeContext, GradeResult } from "../core/types";
import { definePlugin } from "../registry";
import validFixture from "./fixtures/free_response.json";
import { freeResponsePlugin } from "./index";
import { freeResponseContentSchema, type FreeResponseContent, type FreeResponseResponse } from "./schema";
import { FreeResponseView } from "./View";
import type { ActivityViewProps } from "../core/types";

const content: FreeResponseContent = { ...freeResponseContentSchema.parse(validFixture), wordRange: [3, 5] };
const selfContent: FreeResponseContent = { ...content, grading: "self" };

type Props = Partial<ActivityViewProps<FreeResponseContent, FreeResponseResponse>>;

function view(props: Props = {}) {
  return (
    <FreeResponseView
      content={content}
      response={{ text: "" }}
      mode="answering"
      busy={false}
      onChange={vi.fn()}
      {...props}
    />
  );
}

const input = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your answer" });
const words = (count: number) => ({ text: " word\n".repeat(count) });
const warning = () => screen.queryByRole("status");
const group = (name: RegExp) => screen.getByRole("group", { name });

describe("FreeResponseView", () => {
  it("labels a textarea and reports what is typed", () => {
    const onChange = vi.fn();
    render(view({ onChange }));
    fireEvent.change(input(), { target: { value: "Tilt." } });
    expect(onChange).toHaveBeenCalledWith({ text: "Tilt." });
  });

  it("counts words live against the range, warning outside it once something is typed", () => {
    const { rerender } = render(view());
    expect(screen.getByText("0 words (aim for 3–5)")).toHaveAttribute("aria-live", "polite");
    expect(warning()).not.toBeInTheDocument();

    for (const [count, label, outside] of [
      [1, "1 word", true],
      [3, "3 words", false],
      [5, "5 words", false],
      [6, "6 words", true],
    ] as const) {
      rerender(view({ response: words(count) }));
      expect(screen.getByText(`${label} (aim for 3–5)`)).toBeInTheDocument();
      expect(warning() !== null).toBe(outside);
    }
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "is disabled with %j",
    (props) => {
      render(view(props));
      expect(input()).toBeDisabled();
    },
  );

  it("shows no model answer or checklist in AI mode", () => {
    render(view({ response: words(4) }));
    expect(screen.queryByRole("button", { name: "Mark against the model answer" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  describe("in self mode", () => {
    it("starts marking when asked, once there is an answer", () => {
      const onChange = vi.fn();
      const { rerender } = render(view({ content: selfContent, onChange }));
      const start = () => screen.getByRole("button", { name: "Mark against the model answer" });
      expect(start()).toBeDisabled();
      expect(screen.queryByText("Model answer")).not.toBeInTheDocument();

      rerender(view({ content: selfContent, onChange, response: words(4) }));
      fireEvent.click(start());
      expect(onChange).toHaveBeenCalledWith({ ...words(4), selfMarks: {} });
    });

    it("then locks the answer and shows the model answer and the checklist", () => {
      render(view({ content: selfContent, response: { ...words(4), selfMarks: {} } }));
      expect(input()).toBeDisabled();
      expect(screen.getByText("Model answer")).toBeInTheDocument();
      expect(screen.getByText(/axis is tilted about 23.5/)).toBeInTheDocument();
      expect(screen.getAllByRole("radio")).toHaveLength(9);
      expect(screen.queryByRole("button", { name: "Mark against the model answer" })).not.toBeInTheDocument();
    });

    it("marks a criterion, keeping the other marks", () => {
      const onChange = vi.fn();
      render(view({ content: selfContent, onChange, response: { ...words(4), selfMarks: { "axis-tilt": "met" } } }));
      fireEvent.click(within(group(/direct light/)).getByRole("radio", { name: "Partly met" }));
      expect(onChange).toHaveBeenCalledWith({
        ...words(4),
        selfMarks: { "axis-tilt": "met", "direct-light": "partial" },
      });
    });

    it("moves a criterion's level with the arrow keys, wrapping, and moves focus with it", () => {
      const onChange = vi.fn();
      render(view({ content: selfContent, onChange, response: { ...words(4), selfMarks: { "axis-tilt": "met" } } }));
      const radios = within(group(/tilt/)).getAllByRole("radio");
      const [met, partial, notMet] = radios;
      if (!met || !partial || !notMet) throw new Error("expected three radios");

      met.focus();
      fireEvent.keyDown(met, { key: "ArrowRight" });
      expect(onChange).toHaveBeenLastCalledWith({ ...words(4), selfMarks: { "axis-tilt": "partial" } });
      expect(partial).toHaveFocus();

      fireEvent.keyDown(met, { key: "ArrowLeft" });
      expect(onChange).toHaveBeenLastCalledWith({ ...words(4), selfMarks: { "axis-tilt": "not-met" } });
      expect(notMet).toHaveFocus();

      fireEvent.keyDown(notMet, { key: "ArrowDown" });
      expect(onChange).toHaveBeenLastCalledWith({ ...words(4), selfMarks: { "axis-tilt": "met" } });
      expect(met).toHaveFocus();
    });

    it("leaves other keys and modified arrows alone, so Ctrl+Enter reaches the card", () => {
      const onChange = vi.fn();
      render(view({ content: selfContent, onChange, response: { ...words(4), selfMarks: {} } }));
      const radio = within(group(/tilt/)).getAllByRole("radio")[0];
      if (!radio) throw new Error("expected a radio");
      fireEvent.keyDown(radio, { key: "Enter", ctrlKey: true });
      fireEvent.keyDown(radio, { key: "ArrowRight", altKey: true });
      fireEvent.keyDown(radio, { key: "a" });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("ignores the arrows while the checklist is disabled", () => {
      const onChange = vi.fn();
      render(view({ content: selfContent, onChange, mode: "graded", response: { ...words(4), selfMarks: {} } }));
      const radio = within(group(/tilt/)).getAllByRole("radio")[0];
      if (!radio) throw new Error("expected a radio");
      fireEvent.keyDown(radio, { key: "ArrowRight" });
      expect(onChange).not.toHaveBeenCalled();
      expect(radio).toBeDisabled();
    });

    it("marks a required criterion in its legend", () => {
      render(view({ content: selfContent, response: { ...words(4), selfMarks: {} } }));
      expect(group(/tilt.*\(required\)/)).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: /direct light.*\(required\)/ })).not.toBeInTheDocument();
    });
  });
});

describe("free response in an ActivityCard", () => {
  const aiReply: AiGradeResponse = {
    criteria: [
      { key: "axis-tilt", level: "met", comment: "Right." },
      { key: "direct-light", level: "partial", comment: "Half." },
      { key: "not-distance", level: "not-met", comment: "Missed." },
    ],
    overallFeedback: "Fine.",
    misconceptions: ["m"],
    model: "grader-model",
  };

  function renderCard(cardContent: FreeResponseContent, online: boolean) {
    const aiGrade = vi.fn<GradeContext["aiGrade"]>(() => Promise.resolve(aiReply));
    const onOverride = vi.fn<(attempt: number, result: GradeResult) => void>();
    render(
      <ActivityCard
        activityId="activity-1"
        content={cardContent}
        priorAttemptCount={0}
        gradeContext={{ aiGrade, labs: stubLabHost, online }}
        askConfidence={false}
        onAttempt={vi.fn()}
        onOverride={onOverride}
        resolvePlugin={() => definePlugin(freeResponsePlugin)}
      />,
    );
    return { aiGrade, onOverride };
  }

  const click = (name: string) =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
      await Promise.resolve();
    });

  it("warns outside the word range but still checks", async () => {
    const { aiGrade } = renderCard(content, true);
    fireEvent.change(input(), { target: { value: "Light." } });
    expect(warning()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check" })).toBeEnabled();
    await click("Check");
    expect(aiGrade).toHaveBeenCalledTimes(1);
  });

  it("seeds the checklist from the AI's levels after Disagree, and overrides with the learner's marks", async () => {
    const { onOverride } = renderCard(content, true);
    fireEvent.change(input(), { target: { value: "The axis is tilted." } });
    await click("Check");
    expect(screen.getByText("Partly correct")).toBeInTheDocument();

    await click("Disagree");
    expect(screen.queryByRole("group", { name: "Your grade" })).not.toBeInTheDocument();
    const checked = () =>
      screen
        .getAllByRole<HTMLInputElement>("radio", { checked: true })
        .map((radio) => radio.closest("label")?.textContent);
    expect(checked()).toEqual(["Met", "Partly met", "Not met"]);
    expect(screen.getByRole("button", { name: "Use my grade" })).toBeEnabled();

    fireEvent.click(within(group(/not blame/i)).getByRole("radio", { name: "Met" }));
    await click("Use my grade");

    const result = onOverride.mock.calls[0]?.[1];
    expect(result).toMatchObject({ grader: "self", overriddenByLearner: true, rawScore: 5 / 6 });
    expect(result).not.toHaveProperty("misconceptions");
    expect(result).not.toHaveProperty("graderModel");
  });

  it("offers Mark it myself for an offline answer, with nothing marked yet", async () => {
    const { aiGrade, onOverride } = renderCard(content, false);
    fireEvent.change(input(), { target: { value: "The axis is tilted." } });
    await click("Check");
    expect(screen.getByText("Grading")).toBeInTheDocument();
    expect(aiGrade).not.toHaveBeenCalled();

    await click("Mark it myself");
    expect(screen.queryByRole("radio", { checked: true })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use my grade" })).toBeDisabled();

    for (const name of [/tilt/, /direct light/, /not blame/i]) {
      fireEvent.click(within(group(name)).getByRole("radio", { name: "Met" }));
    }
    await click("Use my grade");
    expect(onOverride.mock.calls[0]?.[1]).toMatchObject({ grader: "self", rawScore: 1, outcome: "correct" });
  });

  it("in self mode, enables Check only once every criterion is marked", async () => {
    const { aiGrade } = renderCard(selfContent, true);
    const check = () => screen.getByRole("button", { name: "Check" });
    fireEvent.change(input(), { target: { value: "The axis is tilted." } });
    expect(check()).toBeDisabled();

    await click("Mark against the model answer");
    expect(check()).toBeDisabled();
    for (const name of [/tilt/, /direct light/, /not blame/i]) {
      expect(check()).toBeDisabled();
      fireEvent.click(within(group(name)).getByRole("radio", { name: "Met" }));
    }
    expect(check()).toBeEnabled();

    await click("Check");
    expect(aiGrade).not.toHaveBeenCalled();
    expect(screen.getByText("Correct")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Disagree" })).not.toBeInTheDocument();
  });
});
