// The code-lab plugin: the learner completes a program that visible and hidden tests then check.
import type { ActivityPlugin } from "../core/types";
import { gradeCodeLab } from "./grade";
import { generationGuide } from "./guide";
import {
  codeLabContentSchema,
  codeLabResponseSchema,
  filesByPath,
  validateCodeLab,
  type CodeLabContent,
  type CodeLabResponse,
} from "./schema";
import { runtimeValidateCodeLab } from "./validate";
import { CodeLabView } from "./View";

export const codeLabPlugin: ActivityPlugin<CodeLabContent, CodeLabResponse> = {
  type: "code_lab",
  schemaVersion: 1,
  displayName: "Code lab",
  contentSchema: codeLabContentSchema,
  responseSchema: codeLabResponseSchema,
  grading: "runtime",
  gradesOffline: true,
  minDepth: 3,
  reviewable: false,
  generationGuide,
  validate: validateCodeLab,
  runtimeValidate: runtimeValidateCodeLab,
  initialResponse: (content) => ({ files: filesByPath(content.files.filter((file) => file.editable)), runs: 0 }),
  // "Try again" keeps the learner's code.
  retryResponse: (_content, last) => last,
  canSubmit: () => true,
  grade: gradeCodeLab,
  View: CodeLabView,
};
