// Zod -> JSON Schema generator for the files in schemas/ (`npm run gen:schemas`).
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as prettier from "prettier";
import type { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { ACTIVITY_PLUGINS, type AnyActivityPlugin } from "../src/activities/registry";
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

/** File name -> formatted file text, for every schema the app sends to Claude. */
export async function generateSchemas(
  plugins: readonly AnyActivityPlugin[] = ACTIVITY_PLUGINS,
): Promise<Map<string, string>> {
  const sources: [fileName: string, schema: z.ZodType<unknown>][] = plugins.map((plugin) => [
    `activity.${plugin.type}.json`,
    plugin.contentSchema,
  ]);

  const files = new Map<string, string>();
  for (const [fileName, schema] of sources) {
    const json = JSON.stringify(zodToStructuredOutputSchema(schema), null, 2);
    files.set(fileName, await prettier.format(json, { parser: "json" }));
  }
  return files;
}

export const SCHEMAS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../schemas");

/** The activity schema files in `dir`, which the generator owns. */
export function listActivitySchemas(dir: string): string[] {
  return readdirSync(dir).filter((name) => /^activity\..+\.json$/.test(name));
}

export function writeSchemas(files: ReadonlyMap<string, string>, dir: string): void {
  for (const [fileName, text] of files) writeFileSync(path.join(dir, fileName), text);
  for (const fileName of listActivitySchemas(dir)) {
    if (!files.has(fileName)) rmSync(path.join(dir, fileName));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeSchemas(await generateSchemas(), SCHEMAS_DIR);
}
