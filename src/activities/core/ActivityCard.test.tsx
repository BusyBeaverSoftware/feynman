import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { definePlugin, type AnyActivityPlugin } from "../registry";
import { ActivityCard } from "./ActivityCard";
import { fixtureContent, fixturePlugin } from "./testFixturePlugin";
import type { ActivityViewProps, GradeContext, GradeResult, Outcome, SelfGradeSupport } from "./types";

type Props = ComponentProps<typeof ActivityCard>;

const gradeContext: GradeContext = {
  aiGrade: () => Promise.reject(new Error("no AI in tests")),
  labs: stubLabHost,
  online: false,
};
const plugin = definePlugin(fixturePlugin);
const STARTED = "2026-01-02T03:04:05.000Z";

/** The name of the outcome badge's icon (OutcomeBadge.tsx), if a badge is shown. */
const badgeIcon = () => document.querySelector(".outcome-badge svg")?.getAttribute("data-icon");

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
    expect(badgeIcon()).toBe("check");
    expect(screen.getByText("That matches.")).toBeInTheDocument();
    expect(screen.getByText(fixtureContent.explanation)).toBeInTheDocument();
    expect(button("Try again")).toBeEnabled();
    expect(answerBox()).toBeDisabled();
    expect(screen.getByRole("radio", { name: "1" })).toBeDisabled();
  });

  it.each<[Outcome, string, string]>([
    ["correct", "check", "Correct"],
    ["partial", "half-circle", "Partly correct"],
    ["incorrect", "cross", "Not quite"],
    ["ungraded", "dot", "Self-checked"],
    ["pending", "ellipsis", "Grading"],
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
    expect(badgeIcon()).toBe(icon);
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

  it("reveals the next hint on H while focus is inside the card", () => {
    renderCard();
    expect(fireEvent.keyDown(button("Check"), { key: "h" })).toBe(false);
    expect(button("Hint (1 left)")).toBeEnabled();

    fireEvent.keyDown(screen.getByText(fixtureContent.prompt), { key: "h" });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    // Nothing left to reveal.
    expect(fireEvent.keyDown(button("Check"), { key: "h" })).toBe(true);
  });

  it("ignores H with a modifier, in a text input, and outside the card", () => {
    renderCard();
    fireEvent.keyDown(button("Check"), { key: "h", ctrlKey: true });
    fireEvent.keyDown(button("Check"), { key: "h", altKey: true });
    expect(fireEvent.keyDown(answerBox(), { key: "h" })).toBe(true);
    fireEvent.keyDown(screen.getByRole("radio", { name: "1" }), { key: "h" });
    fireEvent.keyDown(document.body, { key: "h" });

    expect(button("Hint (2 left)")).toBeEnabled();
  });

  it("ignores H while grading", async () => {
    renderCard({
      resolvePlugin: () => definePlugin({ ...fixturePlugin, grade: () => new Promise<GradeResult>(() => undefined) }),
    });
    type("Paris");
    await click("Check");
    fireEvent.keyDown(screen.getByText(fixtureContent.prompt), { key: "h" });

    expect(button("Hint (2 left)")).toBeDisabled();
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

describe("ActivityCard Disagree", () => {
  const aiResult: GradeResult = {
    rawScore: 0,
    score: 0,
    outcome: "incorrect",
    items: [{ itemKey: "one", score: 0, correct: false }],
    feedback: "The grader says no.",
    grader: "ai",
    graderModel: "grader-model",
    reviewSeeds: [{ itemKey: "one", front: "Front", back: "Back" }],
  };

  async function renderGraded(result: GradeResult, overrides: Partial<Props> = {}) {
    const onOverride = vi.fn<NonNullable<Props["onOverride"]>>();
    const view = renderCard({
      resolvePlugin: () => ({ ...plugin, grade: () => Promise.resolve(result) }),
      askConfidence: false,
      onOverride,
      ...overrides,
    });
    type("x");
    await click("Check");
    return { onOverride, ...view };
  }

  const choose = (name: string) => {
    fireEvent.click(screen.getByRole("radio", { name }));
  };
  const disagree = () => screen.queryByRole("button", { name: "Disagree" });

  it.each<[string, Partial<GradeResult>, boolean]>([
    ["an AI grade", { grader: "ai" }, true],
    ["a disputable grade", { grader: "deterministic", canDispute: true }, true],
    ["a deterministic grade", { grader: "deterministic" }, false],
    ["a runtime grade", { grader: "runtime", canDispute: false }, false],
    ["a self grade", { grader: "self" }, false],
    ["an overridden grade", { grader: "ai", overriddenByLearner: true }, false],
  ])("is offered for %s: %o", async (_name, change, offered) => {
    await renderGraded({ ...aiResult, ...change });

    expect(disagree() !== null).toBe(offered);
  });

  it("is not offered before grading", () => {
    renderCard();

    expect(disagree()).not.toBeInTheDocument();
  });

  it("opens a choice of three grades, and applies none until one is chosen", async () => {
    const { onOverride } = await renderGraded(aiResult);
    expect(screen.queryByRole("group", { name: "Your grade" })).not.toBeInTheDocument();
    expect(disagree()).toHaveAttribute("aria-expanded", "false");

    await click("Disagree");

    expect(disagree()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: "Your grade" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual([
      "Correct",
      "Partly correct",
      "Not quite",
    ]);
    expect(button("Use my grade")).toBeDisabled();
    expect(onOverride).not.toHaveBeenCalled();
  });

  it.each<[string, number, number, Outcome]>([
    ["Correct", 1, 0.85, "partial"],
    ["Partly correct", 0.5, 0.425, "partial"],
    ["Not quite", 0, 0, "incorrect"],
  ])("replaces the grade with a self-grade of %s", async (word, rawScore, score, outcome) => {
    const onOverride = vi.fn<NonNullable<Props["onOverride"]>>();
    renderCard({
      resolvePlugin: () => ({ ...plugin, grade: () => Promise.resolve(aiResult) }),
      priorAttemptCount: 2,
      onOverride,
    });
    fireEvent.click(button("Hint (2 left)"));
    type("x");
    await click("Check");
    fireEvent.click(button("Hint (1 left)")); // after grading, so it costs nothing

    await click("Disagree");
    choose(word);
    await click("Use my grade");

    expect(onOverride).toHaveBeenCalledTimes(1);
    const [attemptNumber, result] = onOverride.mock.calls[0] ?? [];
    expect(attemptNumber).toBe(3);
    expect(result).toStrictEqual({
      rawScore,
      score: expect.closeTo(score) as number,
      outcome,
      items: aiResult.items,
      feedback: aiResult.feedback,
      grader: "self",
      overriddenByLearner: true,
      reviewSeeds: aiResult.reviewSeeds,
    });
    expect(badgeIcon()).toBe(outcome === "partial" ? "half-circle" : "cross");
    expect(screen.getByText("The grader says no.")).toBeInTheDocument();
    expect(disagree()).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Your grade" })).not.toBeInTheDocument();
  });

  it("shows the new grade without an onOverride callback", async () => {
    await renderGraded(aiResult, { onOverride: undefined });

    await click("Disagree");
    choose("Correct");
    await click("Use my grade");

    expect(badgeIcon()).toBe("check");
  });

  it("starts closed and unchosen on the next attempt", async () => {
    await renderGraded(aiResult);
    await click("Disagree");
    choose("Correct");

    fireEvent.click(button("Try again"));
    type("x");
    await click("Check");

    expect(screen.queryByRole("group", { name: "Your grade" })).not.toBeInTheDocument();
    await click("Disagree");
    expect(button("Use my grade")).toBeDisabled();
  });
});

describe("ActivityCard with a saved attempt", () => {
  const saved: GradeResult = {
    rawScore: 0,
    score: 0,
    outcome: "incorrect",
    feedback: "Saved feedback.",
    grader: "ai",
    reviewSeeds: [],
  };
  const lastAttempt = { response: { text: "Lyon" }, result: saved, hintsUsed: 1 };

  it("opens graded with the saved response, then counts on from it", async () => {
    const { onAttempt } = renderCard({ priorAttemptCount: 2, lastAttempt });

    expect(answerBox()).toHaveValue("Lyon");
    expect(answerBox()).toBeDisabled();
    expect(screen.getByText("Not quite")).toBeInTheDocument();
    expect(screen.getByText("Saved feedback.")).toBeInTheDocument();
    expect(screen.getByText(fixtureContent.explanation)).toBeInTheDocument();
    expect(button("Check")).toBeDisabled();
    expect(onAttempt).not.toHaveBeenCalled();

    fireEvent.click(button("Try again"));
    expect(answerBox()).toHaveValue("");
    type("Paris");
    await click("Check");

    expect(onAttempt.mock.calls[0]?.[0].attemptNumber).toBe(3);
  });

  it("self-grades the saved attempt with the hints it used", async () => {
    const onOverride = vi.fn<NonNullable<Props["onOverride"]>>();
    renderCard({ priorAttemptCount: 2, lastAttempt, onOverride });

    await click("Disagree");
    fireEvent.click(screen.getByRole("radio", { name: "Correct" }));
    await click("Use my grade");

    expect(onOverride).toHaveBeenCalledWith(2, expect.objectContaining({ score: 0.85, outcome: "partial" }));
  });

  it("starts fresh when the saved response no longer parses", async () => {
    const { onAttempt } = renderCard({ priorAttemptCount: 2, lastAttempt: { ...lastAttempt, response: 42 } });

    expect(answerBox()).toHaveValue("");
    expect(answerBox()).toBeEnabled();
    expect(screen.queryByText("Saved feedback.")).not.toBeInTheDocument();

    type("Paris");
    await click("Check");

    expect(onAttempt.mock.calls[0]?.[0].attemptNumber).toBe(3);
  });
});

describe("ActivityCard with a plugin self-grade", () => {
  type Marks = { text: string; mark?: "yes" | "no" };
  const aiResult: GradeResult = {
    rawScore: 0,
    score: 0,
    outcome: "incorrect",
    items: [{ itemKey: "one", score: 0, correct: false }],
    feedback: "The grader says no.",
    grader: "ai",
    graderModel: "grader-model",
    misconceptions: ["a mix-up"],
    canDispute: true,
    reviewSeeds: [],
  };
  const selfGrade: SelfGradeSupport<unknown, Marks> = {
    View: ({ response, onChange }) => (
      <label>
        Marked yes
        <input
          type="checkbox"
          checked={response.mark === "yes"}
          onChange={() => {
            onChange({ ...response, mark: "yes" });
          }}
        />
      </label>
    ),
    start: (_content, response) => ({ text: response.text }),
    score: (_content, response) =>
      response.mark === undefined ? undefined : { rawScore: 0.5, items: [], feedback: "Marked by you." },
  };

  async function renderGraded(result: GradeResult) {
    const onOverride = vi.fn<NonNullable<Props["onOverride"]>>();
    const withHook = { ...plugin, grade: () => Promise.resolve(result), selfGrade } as unknown as AnyActivityPlugin;
    renderCard({ resolvePlugin: () => withHook, askConfidence: false, onOverride });
    type("x");
    await click("Check");
    return { onOverride };
  }

  it("shows the plugin's View instead of the three grades, and applies nothing until it is complete", async () => {
    const { onOverride } = await renderGraded(aiResult);

    await click("Disagree");

    expect(screen.queryByRole("group", { name: "Your grade" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Marked yes" })).toBeInTheDocument();
    expect(button("Use my grade")).toBeDisabled();
    expect(onOverride).not.toHaveBeenCalled();
  });

  it("overrides with the plugin's score, as a self grade without the AI's extras", async () => {
    const { onOverride } = await renderGraded(aiResult);
    await click("Disagree");
    fireEvent.click(screen.getByRole("checkbox", { name: "Marked yes" }));
    await click("Use my grade");

    expect(onOverride).toHaveBeenCalledTimes(1);
    expect(onOverride.mock.calls[0]?.[1]).toStrictEqual({
      rawScore: 0.5,
      score: 0.5,
      outcome: "partial",
      items: [],
      feedback: "Marked by you.",
      grader: "self",
      overriddenByLearner: true,
      reviewSeeds: [],
    });
    expect(screen.getByText("Marked by you.")).toBeInTheDocument();
  });

  it("offers Mark it myself for a pending result", async () => {
    await renderGraded({ ...aiResult, outcome: "pending" });

    expect(screen.queryByRole("button", { name: "Disagree" })).not.toBeInTheDocument();
    await click("Mark it myself");
    expect(screen.getByRole("checkbox", { name: "Marked yes" })).toBeInTheDocument();
  });

  it("starts the next attempt with the marks cleared", async () => {
    await renderGraded(aiResult);
    await click("Disagree");
    fireEvent.click(screen.getByRole("checkbox", { name: "Marked yes" }));

    fireEvent.click(button("Try again"));
    type("x");
    await click("Check");
    await click("Disagree");

    expect(screen.getByRole("checkbox", { name: "Marked yes" })).not.toBeChecked();
    expect(button("Use my grade")).toBeDisabled();
  });
});

describe("ActivityCard drafts", () => {
  const draftPlugin = definePlugin({ ...fixturePlugin, savesDrafts: true });
  const graded: GradeResult = {
    rawScore: 0,
    score: 0,
    outcome: "incorrect",
    feedback: "Saved feedback.",
    grader: "ai",
    reviewSeeds: [],
  };

  it("shows Save draft only for a plugin that saves drafts", () => {
    const onSaveDraft = vi.fn<NonNullable<Props["onSaveDraft"]>>();
    const plain = renderCard({ onSaveDraft });
    expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
    plain.unmount();

    renderCard({ onSaveDraft, resolvePlugin: () => draftPlugin });
    expect(button("Save draft")).toBeEnabled();
  });

  it("saves the current response and says so, without grading", async () => {
    const onSaveDraft = vi.fn<NonNullable<Props["onSaveDraft"]>>().mockResolvedValue();
    const { onAttempt } = renderCard({ onSaveDraft, resolvePlugin: () => draftPlugin });

    type("Par");
    await click("Save draft");

    expect(onSaveDraft).toHaveBeenCalledWith({ text: "Par" });
    expect(screen.getByRole("status")).toHaveTextContent("Draft saved");
    expect(onAttempt).not.toHaveBeenCalled();
    expect(answerBox()).toBeEnabled();
  });

  it("drops the draft message on edit, and after Check then Try again", async () => {
    const onSaveDraft = vi.fn<NonNullable<Props["onSaveDraft"]>>().mockResolvedValue();
    renderCard({ onSaveDraft, resolvePlugin: () => draftPlugin });

    type("Par");
    await click("Save draft");
    type("Pari");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await click("Save draft");
    await click("Check");
    fireEvent.click(button("Try again"));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows the error when saving fails", async () => {
    const onSaveDraft = vi.fn<NonNullable<Props["onSaveDraft"]>>().mockRejectedValue(new Error("disk full"));
    renderCard({ onSaveDraft, resolvePlugin: () => draftPlugin });

    await click("Save draft");

    expect(screen.getByRole("alert")).toHaveTextContent("disk full");
    expect(screen.queryByText("Draft saved")).not.toBeInTheDocument();
  });

  it("opens answering with a draft, even over a graded last attempt, as the next attempt", async () => {
    const { onAttempt } = renderCard({
      priorAttemptCount: 2,
      lastAttempt: { response: { text: "Lyon" }, result: graded, hintsUsed: 1 },
      draft: { text: "Par" },
      resolvePlugin: () => draftPlugin,
    });

    expect(answerBox()).toHaveValue("Par");
    expect(answerBox()).toBeEnabled();
    expect(screen.queryByText("Saved feedback.")).not.toBeInTheDocument();

    await click("Check");

    expect(onAttempt.mock.calls[0]?.[0].attemptNumber).toBe(3);
  });

  it("ignores a draft that does not parse", () => {
    renderCard({
      priorAttemptCount: 2,
      lastAttempt: { response: { text: "Lyon" }, result: graded, hintsUsed: 1 },
      draft: 42,
      resolvePlugin: () => draftPlugin,
    });

    expect(answerBox()).toHaveValue("Lyon");
    expect(answerBox()).toBeDisabled();
  });
});

describe("ActivityCard lab props", () => {
  /** The fixture plugin with a View that records what the card passes it. */
  function spyingPlugin(overrides: Partial<AnyActivityPlugin> = {}) {
    const seen: ActivityViewProps<unknown, unknown>[] = [];
    const View: AnyActivityPlugin["View"] = (props) => {
      seen.push(props);
      return <plugin.View {...props} />;
    };
    const spying: AnyActivityPlugin = { ...plugin, ...overrides, View };
    return { resolvePlugin: () => spying, latest: () => seen.at(-1) };
  }

  it("passes the grade context's lab host to the View", () => {
    const { resolvePlugin, latest } = spyingPlugin();
    renderCard({ resolvePlugin });

    expect(latest()?.labs).toBe(gradeContext.labs);
  });

  it("starts the history from the prior scores and adds each new rawScore", async () => {
    const { resolvePlugin, latest } = spyingPlugin();
    renderCard({ resolvePlugin, priorRawScores: [0.5, 0.2] });
    expect(latest()?.history).toEqual({ gradedRawScores: [0.5, 0.2] });

    fireEvent.click(button("Hint (2 left)")); // lowers score, not rawScore
    type("Paris");
    await click("Check");
    expect(latest()?.history).toEqual({ gradedRawScores: [0.5, 0.2, 1] });

    fireEvent.click(button("Try again"));
    type("Lyon");
    await click("Check");
    expect(latest()?.history).toEqual({ gradedRawScores: [0.5, 0.2, 1, 0] });
  });

  it("replaces the last score in the history with a self-grade", async () => {
    const graded: GradeResult = {
      rawScore: 0,
      score: 0,
      outcome: "incorrect",
      feedback: "The grader says no.",
      grader: "ai",
      reviewSeeds: [],
    };
    const { resolvePlugin, latest } = spyingPlugin({ grade: () => Promise.resolve(graded) });
    renderCard({ resolvePlugin, askConfidence: false, priorRawScores: [0.2] });
    fireEvent.click(button("Hint (2 left)")); // the history takes the self-grade's rawScore, not its score
    type("x");
    await click("Check");
    expect(latest()?.history).toEqual({ gradedRawScores: [0.2, 0] });

    await click("Disagree");
    fireEvent.click(screen.getByRole("radio", { name: "Partly correct" }));
    await click("Use my grade");

    expect(latest()?.history).toEqual({ gradedRawScores: [0.2, 0.5] });
  });

  it("starts the history empty without prior scores", () => {
    const { resolvePlugin, latest } = spyingPlugin();
    renderCard({ resolvePlugin });

    expect(latest()?.history).toEqual({ gradedRawScores: [] });
  });

  it("starts the next attempt from retryResponse when the plugin has one", async () => {
    const retryResponse = vi.fn((_content: unknown, last: unknown) => last);
    const { resolvePlugin } = spyingPlugin({ retryResponse });
    renderCard({ resolvePlugin });
    type("Lyon");
    await click("Check");

    fireEvent.click(button("Try again"));

    expect(retryResponse).toHaveBeenCalledWith(fixtureContent, { text: "Lyon" });
    expect(answerBox()).toHaveValue("Lyon");
    expect(answerBox()).toBeEnabled();
  });
});
