// The free-response plugin: a written answer graded against a rubric, by AI or by the learner.
import type { ActivityPlugin } from "../core/types";
import { gradeFreeResponse, selfGradeSupport } from "./grade";
import { generationGuide } from "./guide";
import {
  freeResponseContentSchema,
  freeResponseResponseSchema,
  validateFreeResponse,
  type FreeResponseContent,
  type FreeResponseResponse,
} from "./schema";
import { FreeResponseSelfGradeView, FreeResponseView } from "./View";

export const freeResponsePlugin: ActivityPlugin<FreeResponseContent, FreeResponseResponse> = {
  type: "free_response",
  schemaVersion: 1,
  displayName: "Free response",
  contentSchema: freeResponseContentSchema,
  responseSchema: freeResponseResponseSchema,
  grading: "ai",
  gradesOffline: false,
  minDepth: 3,
  reviewable: false,
  generationGuide,
  validate: validateFreeResponse,
  initialResponse: () => ({ text: "" }),
  // A length outside wordRange only warns.
  canSubmit: (content, response) =>
    response.text.trim() !== "" &&
    (content.grading !== "self" ||
      content.rubric.every((criterion) => response.selfMarks?.[criterion.key] !== undefined)),
  grade: gradeFreeResponse,
  View: FreeResponseView,
  selfGrade: { View: FreeResponseSelfGradeView, ...selfGradeSupport },
};
