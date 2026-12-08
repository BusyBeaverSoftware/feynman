import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { definePlugin, type AnyActivityPlugin } from "../registry";
import { ActivityCard } from "./ActivityCard";
import { fixtureContent, fixturePlugin } from "./testFixturePlugin";
import type { GradeContext, GradeResult, Outcome } from "./types";

type Props = ComponentProps<typeof ActivityCard>;

const gradeContext: GradeContext = {
  aiGrade: () => Promise.reject(new Error("no AI in tests")),
  labs: stubLabHost,
  online: false,
};
const plugin = definePlugin(fixturePlugin);
const STARTED = "2026-01-02T03:04:05.000Z";

function renderCard(overrides: Partial<Props> = {}) {
  const onAttempt = vi.fn<Props["onAttempt"]>();
  const props: Props = {
    activityId: "activity-1",
    content: fixtureContent,
    priorAttemptCount: 0,
    gradeContext,
    askConfidence: true,
    onAttempt,
    resolvePlugin: () => plugin,
    ...overrides,
  };
  const view = render(<ActivityCard {...props} />);
  return { onAttempt, props, ...view };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const answerBox = () => screen.getByRole("textbox", { name: "Answer" });

function type(text: string) {
  fireEvent.change(answerBox(), { target: { value: text } });
}

/** Clicks and lets the grading promise settle. */
async function click(name: string) {
  await act(async () => {
    fireEvent.click(button(name));
    await Promise.resolve();
  });
}

async function pressInAnswer(init: { ctrlKey?: boolean; shiftKey?: boolean }) {
  await act(async () => {
    fireEvent.keyDown(answerBox(), { key: "Enter", ...init });
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(STARTED));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ActivityCard", () => {
  it("renders the parts common to every activity, then the grade", async () => {
    renderCard();

    expect(screen.getByText(fixtureContent.prompt)).toBeInTheDocument();
    expect(button("Hint (2 left)")).toBeEnabled();
    expect(screen.getByRole("group", { name: "How sure are you?" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    expect(button("Check")).toBeInTheDocument();
    expect(screen.queryByText(fixtureContent.explanation)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();

    type("Paris");
    await click("Check");

    expect(screen.getByText("Correct")).toBeInTheDocument();
    expect(screen.getByText("✓")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("That matches.")).toBeInTheDocument();
    expect(screen.getByText(fixtureContent.explanation)).toBeInTheDocument();
    expect(button("Try again")).toBeEnabled();
    expect(answerBox()).toBeDisabled();
    expect(screen.getByRole("radio", { name: "1" })).toBeDisabled();
  });

  it.each<[Outcome, string, string]>([
    ["correct", "✓", "Correct"],
    ["partial", "◐", "Partly correct"],
    ["incorrect", "✗", "Not quite"],
    ["ungraded", "•", "Self-checked"],
    ["pending", "…", "Grading"],
  ])("badges a %s result with %s %s", async (outcome, icon, word) => {
    const graded: GradeResult = {
      rawScore: 0,
      score: 0,
      outcome,
      feedback: "Noted.",
      grader: "self",
      reviewSeeds: [],
    };
    renderCard({ resolvePlugin: () => ({ ...plugin, grade: () => Promise.resolve(graded) }) });
    type("x");
    await click("Check");

    expect(screen.getByText(word)).toBeInTheDocument();
    expect(screen.getByText(icon)).toHaveAttribute("aria-hidden", "true");
  });

  it("reveals hints one at a time, in order, then hides the button", () => {
    renderCard();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();

    fireEvent.click(button("Hint (2 left)"));
    expect(screen.getAllByRole("listitem").map((item) => item.textContent.trim())).toEqual(["It is on the Seine."]);

    fireEvent.click(button("Hint (1 left)"));
    expect(screen.getAllByRole("listitem").map((item) => item.textContent.trim())).toEqual(fixtureContent.hints);
    expect(screen.queryByRole("button", { name: /Hint/ })).not.toBeInTheDocument();
  });

  it("omits the confidence picker when askConfidence is false", async () => {
    const { onAttempt } = renderCard({ askConfidence: false });
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();

    type("Paris");
    await click("Check");

    expect(onAttempt.mock.calls[0]?.[0]).not.toHaveProperty("confidence");
  });

  it("enables Check only while the response can be submitted", () => {
    renderCard();
    expect(button("Check")).toBeDisabled();

    type("Paris");
    expect(button("Check")).toBeEnabled();

    type("   ");
    expect(button("Check")).toBeDisabled();
  });

  it("disables Check and the inputs while grading, and does not grade twice", async () => {
    let finish: (result: GradeResult) => void = () => undefined;
    const grade = vi.fn<AnyActivityPlugin["grade"]>(
      () =>
        new Promise<GradeResult>((resolve) => {
          finish = resolve;
        }),
    );
    const { onAttempt } = renderCard({ resolvePlugin: () => ({ ...plugin, grade }) });
    type("Paris");

    await click("Check");
    expect(button("Check")).toBeDisabled();
    expect(button("Hint (2 left)")).toBeDisabled();
    expect(answerBox()).toBeDisabled();
    await pressInAnswer({ ctrlKey: true });
    expect(grade).toHaveBeenCalledTimes(1);
    expect(onAttempt).not.toHaveBeenCalled();

    await act(async () => {
      finish({ rawScore: 1, score: 1, outcome: "correct", feedback: "Yes.", grader: "self", reviewSeeds: [] });
      await Promise.resolve();
    });
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(button("Check")).toBeDisabled();
  });

  it("submits on Ctrl+Enter exactly like Check", async () => {
    const { onAttempt } = renderCard();

    await pressInAnswer({ ctrlKey: true }); // nothing to submit yet
    type("Paris");
    await pressInAnswer({});
    await pressInAnswer({ ctrlKey: true, shiftKey: true });
    expect(onAttempt).not.toHaveBeenCalled();

    await pressInAnswer({ ctrlKey: true });
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(onAttempt.mock.calls[0]?.[0].response).toEqual({ text: "Paris" });
    expect(screen.getByText("Correct")).toBeInTheDocument();
  });

  it("reports one attempt with its envelope and grade", async () => {
    const { onAttempt } = renderCard({ priorAttemptCount: 2 });
    fireEvent.click(button("Hint (2 left)"));
    fireEvent.click(screen.getByRole("radio", { name: "4" }));
    type("Paris");
    vi.setSystemTime(new Date("2026-01-02T03:04:35.000Z"));

    await click("Check");

    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(onAttempt).toHaveBeenCalledWith(
      {
        activityId: "activity-1",
        attemptNumber: 3,
        response: { text: "Paris" },
        hintsUsed: 1,
        confidence: 4,
        startedAt: STARTED,
        submittedAt: "2026-01-02T03:04:35.000Z",
      },
      expect.objectContaining({ rawScore: 1, score: 0.85, outcome: "partial" }),
    );
  });

  it("starts a new attempt on Try again and keeps the revealed hints", async () => {
    const { onAttempt } = renderCard();
    fireEvent.click(button("Hint (2 left)"));
    fireEvent.click(screen.getByRole("radio", { name: "2" }));
    type("Lyon");
    await click("Check");

    vi.setSystemTime(new Date("2026-01-02T04:00:00.000Z"));
    fireEvent.click(button("Try again"));

    expect(answerBox()).toHaveValue("");
    expect(answerBox()).toBeEnabled();
    expect(screen.getByRole("radio", { name: "2" })).not.toBeChecked();
    expect(screen.queryByText("Not quite")).not.toBeInTheDocument();
    expect(screen.queryByText(fixtureContent.explanation)).not.toBeInTheDocument();
    expect(screen.getByText("It is on the Seine.")).toBeInTheDocument();

    type("Paris");
    await click("Check");

    expect(onAttempt).toHaveBeenCalledTimes(2);
    expect(onAttempt.mock.calls[1]?.[0]).toMatchObject({
      attemptNumber: 2,
      hintsUsed: 1,
      startedAt: "2026-01-02T04:00:00.000Z",
    });
  });

  it("shows a failed grade, reports no attempt and lets the learner retry", async () => {
    const grade = vi
      .fn<AnyActivityPlugin["grade"]>((...args) => plugin.grade(...args))
      .mockRejectedValueOnce(new Error("offline"));
    const { onAttempt } = renderCard({ resolvePlugin: () => ({ ...plugin, grade }) });
    type("Paris");

    await click("Check");

    expect(screen.getByRole("alert")).toHaveTextContent("Grading failed: offline");
    expect(onAttempt).not.toHaveBeenCalled();
    expect(button("Check")).toBeEnabled();

    await click("Check");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(onAttempt.mock.calls[0]?.[0].attemptNumber).toBe(1);
  });

  it("starts afresh when it is given a different activity", () => {
    const { props, rerender } = renderCard();
    type("Paris");
    fireEvent.click(button("Hint (2 left)"));

    rerender(<ActivityCard {...props} activityId="activity-2" />);

    expect(answerBox()).toHaveValue("");
    expect(button("Hint (2 left)")).toBeInTheDocument();
  });

  it.each([
    ["is not registered", { resolvePlugin: undefined }],
    ["has content its plugin cannot parse", { content: { ...fixtureContent, answer: 42 } }],
  ])("falls back to UnknownActivity when the type %s", (_case, overrides) => {
    const { onAttempt, container } = renderCard(overrides);

    expect(screen.getByText(fixtureContent.prompt)).toBeInTheDocument();
    expect(screen.getByText(fixtureContent.explanation)).toBeInTheDocument();
    expect(screen.getByText("This activity type is not supported by this version of Feynman.")).toBeInTheDocument();
    expect(container.querySelector("button, input")).toBeNull();
    fireEvent.keyDown(screen.getByText(fixtureContent.prompt), { key: "Enter", ctrlKey: true });
    expect(onAttempt).not.toHaveBeenCalled();
  });
});
