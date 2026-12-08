// The fill-in-the-blank plugin.
import type { ActivityPlugin } from "../core/types";
import { gradeFillBlank } from "./grade";
import { generationGuide } from "./guide";
import {
  fillBlankContentSchema,
  fillBlankResponseSchema,
  validateFillBlank,
  type FillBlankContent,
  type FillBlankResponse,
} from "./schema";
import { FillBlankView } from "./View";

export const fillBlankPlugin: ActivityPlugin<FillBlankContent, FillBlankResponse> = {
  type: "fill_blank",
  schemaVersion: 1,
  displayName: "Fill in the blank",
  contentSchema: fillBlankContentSchema,
  responseSchema: fillBlankResponseSchema,
  grading: "deterministic",
  gradesOffline: true,
  minDepth: 2,
  reviewable: true,
  generationGuide,
  validate: validateFillBlank,
  initialResponse: (content) => ({ values: Object.fromEntries(content.blanks.map((blank) => [blank.key, ""])) }),
  // Blanks left empty grade as wrong.
  canSubmit: (_content, response) => Object.values(response.values).some((value) => value.trim() !== ""),
  grade: (content, response, hintsUsed) => Promise.resolve(gradeFillBlank(content, response, hintsUsed)),
  View: FillBlankView,
};
