/**
 * The database rows as the backend serializes them (src-tauri/src/db/repo_*.rs). The `*Json`
 * columns are `unknown` here: whoever reads one validates its shape.
 */

export type CourseStatus = "planning" | "ready" | "failed" | "archived";
export type LessonStatus = "pending" | "generating" | "ready" | "failed" | "completed";
export type LessonKind = "planned" | "remedial";

export interface Course {
  id: string;
  query: string;
  depth: number;
  title: string | null;
  status: CourseStatus;
  planJson: unknown;
  reviewEnabled: boolean;
  createdAt: string;
  lastOpenedAt: string | null;
}

export interface Lesson {
  id: string;
  courseId: string;
  moduleIndex: number;
  lessonIndex: number;
  title: string;
  status: LessonStatus;
  kind: LessonKind;
  contentJson: unknown;
  summary: string | null;
  generatedAt: string | null;
}

export interface Activity {
  id: string;
  lessonId: string;
  key: string;
  type: string;
  schemaVersion: number;
  contentJson: unknown;
  assessmentKey: string | null;
  position: number;
}

/** An attempt to save: the backend assigns the id and the attempt number. */
export interface NewAttempt {
  activityId: string;
  responseJson: unknown;
  hintsUsed: number;
  confidence: number | null;
  startedAt: string;
  submittedAt: string;
  resultJson: unknown;
  score: number | null;
  outcome: string;
}

export interface Attempt extends NewAttempt {
  id: string;
  attemptNumber: number;
}

export interface ObjectiveMastery {
  courseId: string;
  objectiveKey: string;
  mastery: number;
  evidenceCount: number;
  updatedAt: string;
}
