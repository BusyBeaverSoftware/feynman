/** AI grading (src-tauri/src/ai/grade.rs) and the context activity graders run in. */
import { invoke } from "@tauri-apps/api/core";
import type { AiGradeRequest, AiGradeResponse, GradeContext } from "../activities/core/types";
import { createLabRuntimeHost } from "../labs/host";
import { defaultSandboxFactory } from "../labs/iframe";
import { readMediaText } from "./media";

/** One grader call. Rejects when the call fails or its response is unusable. */
export function aiGrade(request: AiGradeRequest): Promise<AiGradeResponse> {
  return invoke("grade_with_ai", { request });
}

/** The lab host makes no sandbox until a grader first uses it. */
export function createGradeContext(): GradeContext {
  return {
    aiGrade,
    readMediaText,
    labs: createLabRuntimeHost(defaultSandboxFactory),
    get online() {
      return navigator.onLine;
    },
  };
}
