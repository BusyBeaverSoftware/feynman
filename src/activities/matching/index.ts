// The matching plugin.
import type { ActivityPlugin } from "../core/types";
import { gradeMatching } from "./grade";
import { generationGuide } from "./guide";
import {
  matchingContentSchema,
  matchingResponseSchema,
  validateMatching,
  type MatchingContent,
  type MatchingResponse,
} from "./schema";
import { MatchingView } from "./View";

export const matchingPlugin: ActivityPlugin<MatchingContent, MatchingResponse> = {
  type: "matching",
  schemaVersion: 1,
  displayName: "Matching",
  contentSchema: matchingContentSchema,
  responseSchema: matchingResponseSchema,
  grading: "deterministic",
  gradesOffline: true,
  minDepth: 2,
  reviewable: true,
  generationGuide,
  validate: validateMatching,
  initialResponse: (content) => ({ matches: Object.fromEntries(content.left.map((item) => [item.key, null])) }),
  canSubmit: (_content, response) => Object.values(response.matches).some((match) => match !== null),
  grade: (content, response, hintsUsed) => Promise.resolve(gradeMatching(content, response, hintsUsed)),
  View: MatchingView,
};
