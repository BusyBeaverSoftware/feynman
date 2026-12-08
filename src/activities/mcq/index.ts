// The multiple-choice plugin. True/false questions are two-option mcq activities (DEC-30).
import type { ActivityPlugin } from "../core/types";
import { gradeMcq } from "./grade";
import { generationGuide } from "./guide";
import { mcqContentSchema, mcqResponseSchema, validateMcq, type McqContent, type McqResponse } from "./schema";
import { McqView } from "./View";

export const mcqPlugin: ActivityPlugin<McqContent, McqResponse> = {
  type: "mcq",
  schemaVersion: 1,
  displayName: "Multiple choice",
  contentSchema: mcqContentSchema,
  responseSchema: mcqResponseSchema,
  grading: "deterministic",
  gradesOffline: true,
  minDepth: 2,
  reviewable: true,
  generationGuide,
  validate: validateMcq,
  initialResponse: () => ({ selected: [] }),
  canSubmit: (_content, response) => response.selected.length >= 1,
  grade: (content, response, hintsUsed) => Promise.resolve(gradeMcq(content, response, hintsUsed)),
  View: McqView,
};
