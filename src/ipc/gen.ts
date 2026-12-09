/** Lesson generation (src-tauri/src/gen/): the command, its progress events and the validator. */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { DepthLevel } from "../activities/core/types";
import { defaultSandboxFactory } from "../labs/iframe";
import { validateLessonWithRuntime } from "../lesson/validate";

export type GenerationPhase =
  "estimating" | "planning" | "writing" | "validating" | "media" | "narration" | "done" | "failed";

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
  lesson: unknown;
}

/** Starts a generation (depth 2 to 5) and resolves to the new course's id at once. */
export function startGeneration(query: string, depth: DepthLevel): Promise<string> {
  return invoke("start_generation", { query, depth });
}

export function onProgress(callback: (progress: GenerationProgress) => void): Promise<UnlistenFn> {
  return listen<GenerationProgress>("gen://progress", (event) => {
    callback(event.payload);
  });
}

/** Answers the backend's requests to check a generated lesson. Install once, at startup. */
export function installLessonValidator(): Promise<UnlistenFn> {
  return listen<ValidateRequest>("gen://validate", (event) => {
    const { requestId, depth, lesson } = event.payload;
    validateLessonWithRuntime(lesson, depth, { createSandbox: defaultSandboxFactory })
      // A rejection means the backend has stopped waiting; it logs that itself.
      .then((result) => invoke("validate_lesson_result", { requestId, result }))
      .catch((error: unknown) => {
        console.error("validate_lesson_result failed", error);
      });
  });
}
