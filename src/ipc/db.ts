/** The database commands (src-tauri/src/db/commands.rs). */
import { invoke } from "@tauri-apps/api/core";
import type {
  Activity,
  Attempt,
  AttemptResult,
  Course,
  Draft,
  Lesson,
  NewAttempt,
  ObjectiveMastery,
  PendingAttempt,
  SuggestionDismissal,
} from "./types";

/** Every course, archived ones included, most recently opened (or created) first. */
export function listCourses(): Promise<Course[]> {
  return invoke("list_courses");
}

/** Archives a `ready` course, or restores an archived one to `ready`. */
export function setCourseArchived(id: string, archived: boolean): Promise<void> {
  return invoke("set_course_archived", { id, archived });
}

/** Most recently opened (or created) first, without archived courses. */
export function listRecentCourses(limit: number): Promise<Course[]> {
  return invoke("list_recent_courses", { limit });
}

export function getCourse(id: string): Promise<Course> {
  return invoke("get_course", { id });
}

export function touchCourseOpened(id: string): Promise<void> {
  return invoke("touch_course_opened", { id });
}

/** Adds reading time, in milliseconds, to the lesson's total. */
export function addReadingTime(lessonId: string, ms: number): Promise<void> {
  return invoke("add_reading_time", { lessonId, ms });
}

/** Deletes the course, everything under it and its media files. */
export function deleteCourse(id: string): Promise<void> {
  return invoke("delete_course", { id });
}

export function listLessons(courseId: string): Promise<Lesson[]> {
  return invoke("list_lessons", { courseId });
}

export function getLesson(id: string): Promise<Lesson> {
  return invoke("get_lesson", { id });
}

export function listActivities(lessonId: string): Promise<Activity[]> {
  return invoke("list_activities", { lessonId });
}

export function saveAttempt(attempt: NewAttempt): Promise<Attempt> {
  return invoke("save_attempt", { attempt });
}

export function listAttempts(activityId: string): Promise<Attempt[]> {
  return invoke("list_attempts", { activityId });
}

/** Saves the activity's draft, replacing an earlier one. */
export function saveDraft(activityId: string, response: unknown): Promise<Draft> {
  return invoke("save_draft", { activityId, response });
}

export function getDraft(activityId: string): Promise<Draft | null> {
  return invoke("get_draft", { activityId });
}

/** Only the objectives that have any evidence. */
export function listObjectiveMastery(courseId: string): Promise<ObjectiveMastery[]> {
  return invoke("list_objective_mastery", { courseId });
}

export function dismissSuggestion(courseId: string, objectiveKey: string, mastery: number): Promise<void> {
  return invoke("dismiss_suggestion", { courseId, objectiveKey, mastery });
}

export function listSuggestionDismissals(courseId: string): Promise<SuggestionDismissal[]> {
  return invoke("list_suggestion_dismissals", { courseId });
}

export function setObjectiveMastery(
  courseId: string,
  objectiveKey: string,
  mastery: number,
  evidenceCount: number,
): Promise<void> {
  return invoke("set_objective_mastery", { courseId, objectiveKey, mastery, evidenceCount });
}

/** Replaces the result of the attempt numbered `attemptNumber` of an activity. */
export function updateAttemptResult(
  activityId: string,
  attemptNumber: number,
  result: AttemptResult,
): Promise<Attempt> {
  return invoke("update_attempt_result", { activityId, attemptNumber, result });
}

export function listPendingAttempts(): Promise<PendingAttempt[]> {
  return invoke("list_pending_attempts");
}
