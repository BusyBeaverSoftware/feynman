// Zod -> JSON Schema generator for the files in schemas/ (`npm run gen:schemas`).
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as prettier from "prettier";
import type { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { aiGradeResponseSchema } from "../src/activities/core/aiGrade";
import { ACTIVITY_PLUGINS, type AnyActivityPlugin } from "../src/activities/registry";
import { DEPTH_LEVELS } from "../src/depth/levels";
import { chartSchema } from "../src/lesson/chart";
import { imagePickResponseSchema } from "../src/lesson/media";
import { coursePlanSchemaForDepth, lessonRequestSchema, lessonSchemaForDepth } from "../src/lesson/schema";
import { isAllowedKeyword, isRecord } from "./schema-allowlist";

/** Constraints that are moved into `description`. Zod still enforces them in the validate_lesson round trip. */
const CONSTRAINT_KEYWORDS: ReadonlySet<string> = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "minItems",
  "maxItems",
  "uniqueItems",
  "default",
]);

function transformNode(node: unknown): unknown {
  if (!isRecord(node)) return node;
  const result: Record<string, unknown> = {};
  const constraints: string[] = [];

  for (const [keyword, value] of Object.entries(node)) {
    if (keyword === "$schema") continue;
    if (CONSTRAINT_KEYWORDS.has(keyword) && !isAllowedKeyword(keyword, value)) {
      constraints.push(`${keyword} ${typeof value === "string" ? value : JSON.stringify(value)}`);
    } else if (keyword === "properties" && isRecord(value)) {
      result[keyword] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, transformNode(child)]));
    } else if (keyword === "items" && !Array.isArray(value)) {
      result[keyword] = transformNode(value);
    } else if (keyword === "anyOf" && Array.isArray(value)) {
      result[keyword] = value.map(transformNode);
    } else {
      result[keyword] = value;
    }
  }

  // A schema-valued additionalProperties (a record) is left alone so that the contract check reports it.
  if ((result.type === "object" || "properties" in result) && !isRecord(result.additionalProperties)) {
    result.additionalProperties = false;
  }
  if (constraints.length > 0) {
    const note = `(constraints: ${constraints.join(", ")})`;
    result.description = typeof result.description === "string" ? `${result.description} ${note}` : note;
  }
  return result;
}

export function toStructuredOutputSchema(jsonSchema: unknown): unknown {
  return transformNode(jsonSchema);
}

export function zodToStructuredOutputSchema(schema: z.ZodType<unknown>): unknown {
  return toStructuredOutputSchema(zodToJsonSchema(schema, { $refStrategy: "none", target: "jsonSchema7" }));
}

/** What the Rust side needs to build prompts; guides and versions live only in the plugins. */
function generationManifest(plugins: readonly AnyActivityPlugin[]) {
  return {
    depthLevels: DEPTH_LEVELS,
    activities: plugins.map(({ type, displayName, schemaVersion, minDepth, generationGuide, contentSchema }) => ({
      type,
      displayName,
      schemaVersion,
      minDepth,
      generationGuide,
      // The lesson prompts state each type's fields: the lesson request schema leaves activities open.
      contentSchema: zodToStructuredOutputSchema(contentSchema),
    })),
    // The fields of the visual blocks the lesson request has as JSON strings, stated in the lesson prompts.
    visualSchemas: { chart: zodToStructuredOutputSchema(chartSchema) },
  };
}

/**
 * File name -> formatted file text, for every file in schemas/: the schemas the app sends to Claude and the generation
 * manifest. `plugins` sets the activity files and the manifest; the lesson and course plan schemas follow the registry.
 */
export async function generateSchemas(
  plugins: readonly AnyActivityPlugin[] = ACTIVITY_PLUGINS,
): Promise<Map<string, string>> {
  const sources: [fileName: string, content: unknown][] = [
    ...plugins.map((plugin): [string, unknown] => [
      `activity.${plugin.type}.json`,
      zodToStructuredOutputSchema(plugin.contentSchema),
    ]),
    ["lesson.d2.json", zodToStructuredOutputSchema(lessonSchemaForDepth(2))],
    ["lesson.d3.json", zodToStructuredOutputSchema(lessonSchemaForDepth(3))],
    ["lesson.d4.json", zodToStructuredOutputSchema(lessonSchemaForDepth(4))],
    ["lesson.d5.json", zodToStructuredOutputSchema(lessonSchemaForDepth(5))],
    ["lesson.request.json", zodToStructuredOutputSchema(lessonRequestSchema())],
    ["course-plan.d4.json", zodToStructuredOutputSchema(coursePlanSchemaForDepth(4))],
    ["course-plan.d5.json", zodToStructuredOutputSchema(coursePlanSchemaForDepth(5))],
    ["ai-grade-response.json", zodToStructuredOutputSchema(aiGradeResponseSchema)],
    ["image-pick-response.json", zodToStructuredOutputSchema(imagePickResponseSchema)],
    ["generation-manifest.json", generationManifest(plugins)],
  ];

  const files = new Map<string, string>();
  for (const [fileName, content] of sources) {
    files.set(fileName, await prettier.format(JSON.stringify(content, null, 2), { parser: "json" }));
  }
  return files;
}

export const SCHEMAS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../schemas");

/** The JSON files in `dir`, all of which the generator owns. */
export function listGeneratedSchemas(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.endsWith(".json"));
}

export function writeSchemas(files: ReadonlyMap<string, string>, dir: string): void {
  for (const [fileName, text] of files) writeFileSync(path.join(dir, fileName), text);
  for (const fileName of listGeneratedSchemas(dir)) {
    if (!files.has(fileName)) rmSync(path.join(dir, fileName));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeSchemas(await generateSchemas(), SCHEMAS_DIR);
}
