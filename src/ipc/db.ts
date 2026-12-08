/** The database commands (src-tauri/src/db/commands.rs). */
import { invoke } from "@tauri-apps/api/core";
import type { Activity, Attempt, Course, Lesson, NewAttempt } from "./types";

/** Most recently opened (or created) first. */
export function listRecentCourses(limit: number): Promise<Course[]> {
  return invoke("list_recent_courses", { limit });
}

export function getCourse(id: string): Promise<Course> {
  return invoke("get_course", { id });
}

export function touchCourseOpened(id: string): Promise<void> {
  return invoke("touch_course_opened", { id });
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

/** The stored JSON value, or `null` for a key that was never set. */
export function getSetting(key: string): Promise<unknown> {
  return invoke("get_setting", { key });
}

export function setSetting(key: string, value: unknown): Promise<void> {
  return invoke("set_setting", { key, value });
}
