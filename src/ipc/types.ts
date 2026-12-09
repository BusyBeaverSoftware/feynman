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

/** A saved, ungraded response; it is never an attempt, and saving an attempt deletes it. */
export interface Draft {
  activityId: string;
  responseJson: unknown;
  savedAt: string;
}

export interface ObjectiveMastery {
  courseId: string;
  objectiveKey: string;
  mastery: number;
  evidenceCount: number;
  updatedAt: string;
}

/** A dismissed suggestion: it returns once the objective's mastery differs from this. */
export interface SuggestionDismissal {
  objectiveKey: string;
  mastery: number;
}

/** The graded part of an attempt, as written again by an override or a re-grade. */
export interface AttemptResult {
  resultJson: unknown;
  score: number | null;
  outcome: string;
}

/** An attempt still waiting for its grade, with the content of its activity. */
export interface PendingAttempt {
  attempt: Attempt;
  contentJson: unknown;
}

export type MediaKind = "image" | "video" | "narration";
export type MediaStatus = "pending" | "ready" | "failed";
export type MediaFailure = "network" | "no_match";

/** A file a lesson block asks for, linked to it by `lessonId` and `blockIndex`. */
export interface Media {
  id: string;
  courseId: string;
  lessonId: string | null;
  blockIndex: number | null;
  kind: MediaKind;
  status: MediaStatus;
  requestJson: unknown;
  localPath: string | null;
  remoteUrl: string | null;
  source: string | null;
  license: string | null;
  attribution: string | null;
  sha256: string | null;
  failure: MediaFailure | null;
  mime: string | null;
  /** The title of a video, shown with its stored thumbnail when offline. */
  title: string | null;
}

/** A review card to add: the backend assigns the id. */
export interface NewReviewCard {
  itemKey: string;
  front: string; // RichText
  back: string; // RichText
  fsrsJson: string; // JSON text that only src/review/scheduler.ts reads
  dueAt: string;
}

export interface ReviewSessionCard {
  id: string;
  front: string;
  back: string;
  fsrsJson: string;
  dueAt: string;
  isNew: boolean;
  courseId: string;
  lessonId: string;
}

/** One rating of a card, with the state it leaves the card in. */
export interface NewReview {
  cardId: string;
  rating: "again" | "hard" | "good" | "easy";
  fsrsJson: string;
  dueAt: string;
  elapsedMs: number;
}

/** The Progress screen's numbers (src-tauri/src/db/repo_progress.rs). */
export interface AssessmentScore {
  lessonTitle: string;
  assessmentKey: string;
  /** 0 to 1. */
  score: number;
}

export interface ObjectiveProgress {
  key: string;
  text: string;
  /** 0 to 1. */
  mastery: number;
}

export interface CourseProgress {
  id: string;
  title: string;
  depth: number;
  lessonsTotal: number;
  lessonsCompleted: number;
  assessments: AssessmentScore[];
  objectives: ObjectiveProgress[];
}

export interface DayCount {
  /** A local date, YYYY-MM-DD. */
  day: string;
  count: number;
}

export interface ProviderSpend {
  provider: string;
  monthToDateUsd: number;
  allTimeUsd: number;
}

export interface Progress {
  courses: CourseProgress[];
  dueToday: number;
  dueNext7Days: number;
  /** 30 entries, oldest first. */
  reviewsPerDay: DayCount[];
  studyMs: number;
  spend: ProviderSpend[];
}
