// The short-answer plugin: a typed word, phrase or number.
import type { ActivityPlugin } from "../core/types";
import { gradeShortAnswer } from "./grade";
import { generationGuide } from "./guide";
import {
  shortAnswerContentSchema,
  shortAnswerResponseSchema,
  validateShortAnswer,
  type ShortAnswerContent,
  type ShortAnswerResponse,
} from "./schema";
import { ShortAnswerView } from "./View";

export const shortAnswerPlugin: ActivityPlugin<ShortAnswerContent, ShortAnswerResponse> = {
  type: "short_answer",
  schemaVersion: 1,
  displayName: "Short answer",
  contentSchema: shortAnswerContentSchema,
  responseSchema: shortAnswerResponseSchema,
  grading: "deterministic",
  gradesOffline: true,
  minDepth: 2,
  reviewable: true,
  generationGuide,
  validate: validateShortAnswer,
  initialResponse: () => ({ text: "" }),
  canSubmit: (_content, response) => response.text.trim() !== "",
  grade: (content, response, hintsUsed) => Promise.resolve(gradeShortAnswer(content, response, hintsUsed)),
  View: ShortAnswerView,
};
