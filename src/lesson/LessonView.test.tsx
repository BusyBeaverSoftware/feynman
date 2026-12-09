import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActivityContentBase, GradeResult } from "../activities/core/types";
import type { ActivityTake } from "./AssessmentBlock";
import { LessonView } from "./LessonView";
import type { Lesson } from "./schema";

const activity = {
  type: "mcq",
  key: "q",
  prompt: "q",
  objectiveKeys: ["o"],
  difficulty: 1,
  bloom: "remember",
  points: 1,
  hints: [],
  explanation: "",
  estimatedSeconds: 30,
} as ActivityContentBase<string>;
const block = { kind: "assessment" as const, title: "Check", activities: [activity], passThreshold: 0.7 };
const lesson = { title: "T", summary: "S", objectives: [], blocks: [block] } as unknown as Lesson;

describe("LessonView", () => {
  it("reports a submitted assessment with its block and score", () => {
    let take: ActivityTake | undefined;
    const onAssessmentSubmitted = vi.fn();
    render(
      <LessonView
        lesson={lesson}
        renderActivity={(_, t) => {
          take = t;
          return <p>item</p>;
        }}
        assessmentItem={() => ({ activityId: "a1", points: 1 })}
        media={new Map()}
        onRetryMedia={vi.fn()}
        onAssessmentSubmitted={onAssessmentSubmitted}
      />,
    );
    const result: GradeResult = {
      rawScore: 1,
      score: 1,
      outcome: "correct",
      feedback: "",
      grader: "deterministic",
      reviewSeeds: [],
    };
    act(() => {
      take?.onAttempt(result);
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit assessment" }));

    expect(onAssessmentSubmitted).toHaveBeenCalledExactlyOnceWith(block, 1);
  });
});
