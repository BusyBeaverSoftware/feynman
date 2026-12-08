// The ordering plugin: put items in sequence. Parsons problems are ordering activities with monospace (DEC-30).
import type { ActivityPlugin } from "../core/types";
import { gradeOrdering } from "./grade";
import { generationGuide } from "./guide";
import { initialOrder } from "./initialOrder";
import {
  orderingContentSchema,
  orderingResponseSchema,
  validateOrdering,
  type OrderingContent,
  type OrderingResponse,
} from "./schema";
import { OrderingView } from "./View";

export const orderingPlugin: ActivityPlugin<OrderingContent, OrderingResponse> = {
  type: "ordering",
  schemaVersion: 1,
  displayName: "Ordering",
  contentSchema: orderingContentSchema,
  responseSchema: orderingResponseSchema,
  grading: "deterministic",
  gradesOffline: true,
  minDepth: 2,
  reviewable: true,
  generationGuide,
  validate: validateOrdering,
  // The response holds the displayed order, so a stored attempt keeps what the learner saw.
  initialResponse: (content) => ({ order: initialOrder(content) }),
  canSubmit: (content, response) =>
    response.order.length === content.items.length && content.items.every((item) => response.order.includes(item.key)),
  grade: (content, response, hintsUsed) => Promise.resolve(gradeOrdering(content, response, hintsUsed)),
  View: OrderingView,
};
