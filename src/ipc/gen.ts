/** Lesson generation (src-tauri/src/gen/): the command, its progress events and the validator. */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { DepthLevel } from "../activities/core/types";
import { REMEDIAL_LEVEL } from "../depth/levels";
import { defaultSandboxFactory } from "../labs/iframe";
import { validateLessonWithRuntime } from "../lesson/validate";

export type GenerationPhase =
  "estimating" | "planning" | "writing" | "validating" | "media" | "narration" | "done" | "failed";

/** The depths the backend can generate and Home can offer; EPIC-04 adds the others. */
export const GENERATABLE_DEPTHS: readonly DepthLevel[] = [1, 2, 3, 4, 5];

/** The whole of a depth-1 answer written so far. */
export interface QuickText {
  courseId: string;
  text: string;
}

export interface GenerationProgress {
  courseId: string;
  /** Absent while a course is being planned. */
  lessonId?: string;
  phase: GenerationPhase;
  pct: number;
  /** For `failed`, the reason. */
  message: string;
}

interface ValidateRequest {
  requestId: string;
  depth: DepthLevel;
  /** `"remedial"` for a remedial lesson, which has the depth-3 schema and its own limits; absent otherwise. */
  profile?: "remedial";
  lesson: unknown;
}

/** Starts a generation (depth 1 to 5) and resolves to the new course's id at once. */
export function startGeneration(query: string, depth: DepthLevel): Promise<string> {
  return invoke("start_generation", { query, depth });
}

/** Starts generating a depth-4/5 lesson the learner opened; returns at once, progress comes as events. */
export function generateLesson(lessonId: string): Promise<void> {
  return invoke("generate_lesson", { lessonId });
}

/** Starts a remedial lesson for the objectives after the given lesson; resolves to the new lesson's id. */
export function generateRemedialLesson(courseId: string, lessonId: string, objectiveKeys: string[]): Promise<string> {
  return invoke("generate_remedial_lesson", { courseId, lessonId, objectiveKeys });
}

export function cancelGeneration(courseId: string): Promise<void> {
  return invoke("cancel_generation", { courseId });
}

export function onProgress(callback: (progress: GenerationProgress) => void): Promise<UnlistenFn> {
  return listen<GenerationProgress>("gen://progress", (event) => {
    callback(event.payload);
  });
}

export function onQuickText(callback: (text: QuickText) => void): Promise<UnlistenFn> {
  return listen<QuickText>("gen://quick-text", (event) => {
    callback(event.payload);
  });
}

/** Answers the backend's requests to check a generated lesson. Install once, at startup. */
export function installLessonValidator(): Promise<UnlistenFn> {
  return listen<ValidateRequest>("gen://validate", (event) => {
    const { requestId, depth, profile, lesson } = event.payload;
    const remedial = profile === "remedial";
    validateLessonWithRuntime(
      lesson,
      remedial ? 3 : depth,
      { createSandbox: defaultSandboxFactory },
      remedial ? REMEDIAL_LEVEL : undefined,
    )
      // A rejection means the backend has stopped waiting; it logs that itself.
      .then((result) => invoke("validate_lesson_result", { requestId, result }))
      .catch((error: unknown) => {
        console.error("validate_lesson_result failed", error);
      });
  });
}
