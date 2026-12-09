import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import * as db from "./db";
import type { NewAttempt } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const attempt: NewAttempt = {
  activityId: "activity",
  responseJson: { choice: "a" },
  hintsUsed: 0,
  confidence: null,
  startedAt: "2026-01-01T00:00:00.000Z",
  submittedAt: "2026-01-01T00:00:05.000Z",
  resultJson: { correct: true },
  score: 1,
  outcome: "correct",
};

describe("database IPC", () => {
  it("calls the backend commands by name with their arguments", async () => {
    await db.listRecentCourses(5);
    await db.getCourse("course");
    await db.touchCourseOpened("course");
    await db.addReadingTime("lesson", 1500);
    await db.deleteCourse("course");
    await db.listLessons("course");
    await db.getLesson("lesson");
    await db.listActivities("lesson");
    await db.saveAttempt(attempt);
    await db.listAttempts("activity");
    await db.saveDraft("activity", { text: "x" });
    await db.getDraft("activity");
    await db.listCourses();
    await db.setCourseArchived("course", true);
    await db.listObjectiveMastery("course");
    await db.dismissSuggestion("course", "objective", 0.4);
    await db.listSuggestionDismissals("course");
    await db.setObjectiveMastery("course", "objective", 0.4, 1);
    await db.updateAttemptResult("activity", 2, { resultJson: { grader: "self" }, score: 1, outcome: "correct" });
    await db.listPendingAttempts();

    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["list_recent_courses", { limit: 5 }],
      ["get_course", { id: "course" }],
      ["touch_course_opened", { id: "course" }],
      ["add_reading_time", { lessonId: "lesson", ms: 1500 }],
      ["delete_course", { id: "course" }],
      ["list_lessons", { courseId: "course" }],
      ["get_lesson", { id: "lesson" }],
      ["list_activities", { lessonId: "lesson" }],
      ["save_attempt", { attempt }],
      ["list_attempts", { activityId: "activity" }],
      ["save_draft", { activityId: "activity", response: { text: "x" } }],
      ["get_draft", { activityId: "activity" }],
      ["list_courses"],
      ["set_course_archived", { id: "course", archived: true }],
      ["list_objective_mastery", { courseId: "course" }],
      ["dismiss_suggestion", { courseId: "course", objectiveKey: "objective", mastery: 0.4 }],
      ["list_suggestion_dismissals", { courseId: "course" }],
      ["set_objective_mastery", { courseId: "course", objectiveKey: "objective", mastery: 0.4, evidenceCount: 1 }],
      [
        "update_attempt_result",
        {
          activityId: "activity",
          attemptNumber: 2,
          result: { resultJson: { grader: "self" }, score: 1, outcome: "correct" },
        },
      ],
      ["list_pending_attempts"],
    ]);
  });
});
