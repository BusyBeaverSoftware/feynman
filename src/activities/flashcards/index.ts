// The flashcards plugin: a self-rated deck whose every card feeds spaced review.
import type { ActivityPlugin } from "../core/types";
import { gradeFlashcards } from "./grade";
import { generationGuide } from "./guide";
import {
  flashcardsContentSchema,
  flashcardsResponseSchema,
  validateFlashcards,
  type FlashcardsContent,
  type FlashcardsResponse,
} from "./schema";
import { FlashcardsView } from "./View";

export const flashcardsPlugin: ActivityPlugin<FlashcardsContent, FlashcardsResponse> = {
  type: "flashcards",
  schemaVersion: 1,
  displayName: "Flashcards",
  contentSchema: flashcardsContentSchema,
  responseSchema: flashcardsResponseSchema,
  grading: "self",
  gradesOffline: true,
  minDepth: 2,
  reviewable: true,
  generationGuide,
  validate: validateFlashcards,
  initialResponse: () => ({ ratings: {} }),
  canSubmit: (_content, response) => Object.keys(response.ratings).length >= 1,
  grade: (content, response) => Promise.resolve(gradeFlashcards(content, response)),
  View: FlashcardsView,
};
