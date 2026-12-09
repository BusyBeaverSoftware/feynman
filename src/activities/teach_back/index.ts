// The teach-back plugin: explain a concept in plain words, graded by AI.
import type { ActivityPlugin } from "../core/types";
import { gradeTeachBack } from "./grade";
import { generationGuide } from "./guide";
import {
  teachBackContentSchema,
  teachBackResponseSchema,
  validateTeachBack,
  type TeachBackContent,
  type TeachBackResponse,
} from "./schema";
import { TeachBackView } from "./View";

export const teachBackPlugin: ActivityPlugin<TeachBackContent, TeachBackResponse> = {
  type: "teach_back",
  schemaVersion: 1,
  displayName: "Teach-back",
  contentSchema: teachBackContentSchema,
  responseSchema: teachBackResponseSchema,
  grading: "ai",
  gradesOffline: false,
  minDepth: 3,
  reviewable: false,
  generationGuide,
  validate: validateTeachBack,
  initialResponse: () => ({ text: "" }),
  // A length outside wordRange only warns.
  canSubmit: (_content, response) => response.text.trim() !== "",
  grade: gradeTeachBack,
  View: TeachBackView,
};
