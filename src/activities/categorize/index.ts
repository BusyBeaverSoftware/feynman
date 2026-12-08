// The categorize plugin.
import type { ActivityPlugin } from "../core/types";
import { gradeCategorize } from "./grade";
import { generationGuide } from "./guide";
import {
  categorizeContentSchema,
  categorizeResponseSchema,
  validateCategorize,
  type CategorizeContent,
  type CategorizeResponse,
} from "./schema";
import { CategorizeView } from "./View";

export const categorizePlugin: ActivityPlugin<CategorizeContent, CategorizeResponse> = {
  type: "categorize",
  schemaVersion: 1,
  displayName: "Categorize",
  contentSchema: categorizeContentSchema,
  responseSchema: categorizeResponseSchema,
  grading: "deterministic",
  gradesOffline: true,
  minDepth: 3,
  reviewable: true,
  generationGuide,
  validate: validateCategorize,
  initialResponse: (content) => ({ placement: Object.fromEntries(content.items.map((item) => [item.key, null])) }),
  // Items left unsorted grade as wrong.
  canSubmit: (_content, response) => Object.values(response.placement).some((category) => category !== null),
  grade: (content, response, hintsUsed) => Promise.resolve(gradeCategorize(content, response, hintsUsed)),
  View: CategorizeView,
};
