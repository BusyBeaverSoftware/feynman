// The shapes the model generates for a lesson (spec: Platform & Stack » Generation pipeline). These are the source of
// truth for schemas/lesson.d*.json.
import { z } from "zod";
import type { ActivityContentBase, DepthLevel } from "../activities/core/types";
import { ACTIVITY_PLUGINS } from "../activities/registry";
import { countWords, DEPTH_LEVELS } from "../depth/levels";
import { animationStepsSchema, requestStepsSchema } from "./animation";
import { chartSchema } from "./chart";
import { svgIssues } from "./svg";

const MAX_SUMMARY_WORDS = 100;
const MAX_PLAN_SUMMARY_WORDS = 80;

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

const summarySchema = (maxWords: number) =>
  z.string().refine((summary) => countWords(summary) <= maxWords, {
    message: `The summary must be at most ${String(maxWords)} words.`,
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

/**
 * What the API is asked for in place of an activity: the activity's JSON, encoded as a string. The union of every
 * activity type compiles to a grammar the API rejects as too large ("The compiled grammar is too large"), even at
 * depth 2, so the request schema leaves activities open and the app checks them after decoding (DECISIONS.md:
 * "Activities are sent as JSON strings").
 */
export const ENCODED_ACTIVITY_DESCRIPTION =
  "One activity: a JSON object of one of the listed activity types, with exactly that type's fields, encoded as a string.";

/** A chart is sent the same way, which keeps the request schema small. */
export const ENCODED_CHART_DESCRIPTION =
  "The chart: a JSON object with the chart fields listed in the instructions, encoded as a string.";

export const SVG_DESCRIPTION = "A self-contained SVG document, drawn by the rules in the instructions.";

/** An illustration's SVG, checked by `svgIssues`. */
const drawingSchema = z.string().superRefine((svg, ctx) => {
  for (const { message } of svgIssues(svg)) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
});

/**
 * The blocks a lesson may have; `activity` is the schema of one activity, `chart` of a chart's data, `drawing` of an
 * illustration's SVG and `steps` of an animation's steps.
 */
function blockSchema<A extends z.ZodTypeAny, C extends z.ZodTypeAny, D extends z.ZodTypeAny, S extends z.ZodTypeAny>(
  activity: A,
  chart: C,
  drawing: D,
  steps: S,
) {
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
    z.object({ kind: z.literal("chart"), chart, caption: z.string() }),
    z.object({ kind: z.literal("illustration"), svg: drawing, alt: z.string(), caption: z.string() }),
    z.object({ kind: z.literal("animation"), steps, alt: z.string(), caption: z.string() }),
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
    summary: summarySchema(MAX_SUMMARY_WORDS),
    objectives: z.array(objectiveSchema),
    blocks: z.array(blockSchema(activitySchema(depth), chartSchema, drawingSchema, animationStepsSchema)),
  });
}

/**
 * The lesson schema sent to the API, the same at every depth: `lessonSchemaForDepth` with every activity encoded as a
 * string. The answer is decoded (gen/lesson.rs), then checked against the depth's full schema and by Zod.
 */
export function lessonRequestSchema() {
  return z.object({
    title: z.string(),
    summary: summarySchema(MAX_SUMMARY_WORDS),
    objectives: z.array(objectiveSchema),
    blocks: z.array(
      blockSchema(
        z.string().describe(ENCODED_ACTIVITY_DESCRIPTION),
        z.string().describe(ENCODED_CHART_DESCRIPTION),
        z.string().describe(SVG_DESCRIPTION),
        requestStepsSchema,
      ),
    ),
  });
}

/**
 * The plan of a depth-4 or depth-5 course. Its counts and key references are checked in Rust (gen/plan.rs): the
 * structured-output schema cannot express them.
 */
export function coursePlanSchemaForDepth(depth: 4 | 5) {
  // Never empty at these depths, which z.enum cannot see.
  const activityTypes = DEPTH_LEVELS[depth].allowedActivityTypes as [string, ...string[]];
  const objectiveKeys = z.array(objectiveSchema.shape.key);
  const plan = z.object({
    title: z.string(),
    summary: summarySchema(MAX_PLAN_SUMMARY_WORDS),
    depth: z.literal(depth),
    objectives: z.array(objectiveSchema),
    modules: z.array(
      z.object({
        title: z.string(),
        lessons: z.array(
          z.object({
            title: z.string(),
            objectiveKeys,
            plannedActivityTypes: z.array(z.enum(activityTypes)),
            estimatedMinutes: z.number(),
          }),
        ),
      }),
    ),
    finalAssessment: z.object({ objectiveKeys, itemCount: z.number().int() }),
  });
  return DEPTH_LEVELS[depth].project ? plan.extend({ project: z.object({ brief: z.string() }).optional() }) : plan;
}

export type CoursePlan = z.infer<ReturnType<typeof coursePlanSchemaForDepth>> & { project?: { brief: string } };
export type Objective = z.infer<typeof objectiveSchema>;
export type ImageRequest = z.infer<typeof imageRequestSchema>;
export type VideoRequest = z.infer<typeof videoRequestSchema>;
export type Block = z.infer<ReturnType<typeof lessonSchemaForDepth>>["blocks"][number];
export type Lesson = z.infer<ReturnType<typeof lessonSchemaForDepth>>;
