import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActivityContentBase, GradeResult, Outcome } from "../activities/core/types";
import { AssessmentBlock, type ActivityTake, type AssessmentItem } from "./AssessmentBlock";

const activity = (key: string, points: number): ActivityContentBase<string> => ({
  type: "mcq",
  key,
  prompt: key,
  objectiveKeys: ["o"],
  difficulty: 1,
  bloom: "remember",
  points,
  hints: [],
  explanation: "",
  estimatedSeconds: 30,
});
const activities = [activity("first", 2), activity("second", 3)];

const result = (score: number, outcome: Outcome): GradeResult => ({
  rawScore: score,
  score,
  outcome,
  feedback: "",
  grader: "deterministic",
  reviewSeeds: [],
});

const item = (key: string, lastAttempt?: AssessmentItem["lastAttempt"]): AssessmentItem => ({
  activityId: `id-${key}`,
  points: key === "first" ? 2 : 3,
  lastAttempt,
});

/** The take each item was last rendered with. */
let takes: Map<string, ActivityTake>;

interface Setup {
  passThreshold?: number;
  stored?: Record<string, AssessmentItem["lastAttempt"]>;
  unsupported?: string[];
  onSubmitted?: (score: number) => void;
}

function renderBlock({ passThreshold = 0.7, stored = {}, unsupported = [], onSubmitted }: Setup = {}) {
  takes = new Map();
  return render(
    <AssessmentBlock
      block={{ kind: "assessment", title: "Check yourself", activities, passThreshold }}
      assessmentItem={({ key }) => (unsupported.includes(key) ? undefined : item(key, stored[key]))}
      renderActivity={({ key }, take) => {
        if (take) takes.set(key, take);
        return <p>{key}</p>;
      }}
      onSubmitted={onSubmitted}
    />,
  );
}

function grade(key: string, score: number, outcome: Outcome) {
  act(() => {
    takes.get(key)?.onAttempt(result(score, outcome));
  });
}

const submit = () => screen.getByRole("button", { name: "Submit assessment" });

describe("AssessmentBlock", () => {
  it.each([
    [0.7, "Passed"],
    [0.8, "Not passed"],
  ])("shows 70%% at threshold %f as %s", (passThreshold, verdict) => {
    const onSubmitted = vi.fn();
    renderBlock({ passThreshold, onSubmitted });
    grade("first", 1, "correct");
    grade("second", 0.5, "partial");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    fireEvent.click(submit());

    expect(screen.getByRole("status")).toHaveTextContent(`Score: 70% – ${verdict}`);
    expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(0.7);
  });

  it("can be submitted only once every item has a graded or ungraded attempt", () => {
    renderBlock();
    expect(submit()).toBeDisabled();
    grade("first", 1, "correct");
    expect(submit()).toBeDisabled();
    grade("second", 0, "pending");
    expect(submit()).toBeDisabled();

    grade("second", 0, "ungraded");

    expect(submit()).toBeEnabled();
  });

  it("uses the latest attempt of each item", () => {
    renderBlock({ stored: { first: { score: 0, outcome: "incorrect" } } });
    grade("second", 0, "incorrect");
    grade("second", 1, "correct");

    fireEvent.click(submit());

    expect(screen.getByRole("status")).toHaveTextContent("Score: 60%");
  });

  it("opens submitted when every item has a stored attempt that is not pending", () => {
    renderBlock({ stored: { first: { score: 1, outcome: "correct" }, second: { score: null, outcome: "ungraded" } } });

    expect(screen.getByRole("status")).toHaveTextContent("Score: 40% – Not passed");
  });

  it("opens unsubmitted while a stored attempt is pending", () => {
    renderBlock({ stored: { first: { score: 1, outcome: "correct" }, second: { score: 0, outcome: "pending" } } });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  it("starts a new take on Retake, ignoring grades that arrive late from the old one", () => {
    renderBlock({ stored: { first: { score: 1, outcome: "correct" }, second: { score: 1, outcome: "correct" } } });
    const old = takes.get("first");

    fireEvent.click(screen.getByRole("button", { name: "Retake" }));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(takes.get("first")?.take).toBe(1);
    grade("second", 1, "correct");
    act(() => {
      old?.onAttempt(result(1, "correct"));
    });
    expect(submit()).toBeDisabled();
    expect(takes.get("first")?.attemptsThisSession).toBe(1);
  });

  it("leaves an item that cannot be shown out of the score and the submit rule", () => {
    renderBlock({ unsupported: ["second"] });
    grade("first", 1, "correct");

    fireEvent.click(submit());

    expect(screen.getByRole("status")).toHaveTextContent("Score: 100% – Passed");
  });

  it("cannot be submitted when no item can be shown", () => {
    renderBlock({ unsupported: ["first", "second"] });

    expect(submit()).toBeDisabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
