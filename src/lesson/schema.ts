// The shapes the model generates for a lesson (spec: Platform & Stack » Generation pipeline). These are the source of
// truth for schemas/lesson.d*.json.
import { z } from "zod";
import type { ActivityContentBase, DepthLevel } from "../activities/core/types";
import { ACTIVITY_PLUGINS } from "../activities/registry";
import { countWords, DEPTH_LEVELS } from "../depth/levels";

const MAX_SUMMARY_WORDS = 100;

export const objectiveSchema = z.object({
  key: z.string().regex(/^[a-z0-9-]{1,40}$/),
  text: z.string(),
});

export const imageRequestSchema = z.object({
  query: z.string(),
  alt: z.string(),
  purpose: z.enum(["illustrative", "factual"]),
  allowGenerated: z.boolean(),
});

export const videoRequestSchema = z.object({
  query: z.string(),
  maxMinutes: z.number(),
  why: z.string(),
});

/** The union of the activity types a depth allows. */
function activitySchema(depth: DepthLevel): z.ZodType<ActivityContentBase<string>> {
  const allowed = DEPTH_LEVELS[depth].allowedActivityTypes;
  const [first, second, ...rest] = ACTIVITY_PLUGINS.filter((plugin) => allowed.includes(plugin.type)).map(
    (plugin) => plugin.contentSchema,
  );
  if (!first) return z.never(); // depth 1 has no activities
  return second ? z.union([first, second, ...rest]) : first;
}

function blockSchema(depth: DepthLevel) {
  const activity = activitySchema(depth);
  return z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("text"), markdown: z.string(), narrate: z.boolean() }),
    z.object({ kind: z.literal("diagram"), mermaid: z.string(), caption: z.string() }),
    z.object({ kind: z.literal("image"), request: imageRequestSchema }),
    z.object({ kind: z.literal("video"), request: videoRequestSchema }),
    z.object({
      kind: z.literal("callout"),
      tone: z.enum(["key-idea", "warning", "analogy", "misconception"]),
      markdown: z.string(),
    }),
    z.object({
      kind: z.literal("worked-example"),
      problem: z.string(),
      steps: z.array(z.object({ markdown: z.string() })),
      answer: z.string(),
    }),
    z.object({ kind: z.literal("activity"), activity }),
    z.object({
      kind: z.literal("assessment"),
      title: z.string(),
      activities: z.array(activity),
      passThreshold: z.number().min(0.5).max(0.9),
    }),
  ]);
}

export function lessonSchemaForDepth(depth: DepthLevel) {
  return z.object({
    title: z.string(),
    summary: z.string().refine((summary) => countWords(summary) <= MAX_SUMMARY_WORDS, {
      message: `The summary must be at most ${String(MAX_SUMMARY_WORDS)} words.`,
    }),
    objectives: z.array(objectiveSchema),
    blocks: z.array(blockSchema(depth)),
  });
}

export type Objective = z.infer<typeof objectiveSchema>;
export type ImageRequest = z.infer<typeof imageRequestSchema>;
export type VideoRequest = z.infer<typeof videoRequestSchema>;
export type Block = z.infer<ReturnType<typeof blockSchema>>;
export type Lesson = z.infer<ReturnType<typeof lessonSchemaForDepth>>;
