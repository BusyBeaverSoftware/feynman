// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixturePlugin } from "../src/activities/core/testFixturePlugin";
import { ACTIVITY_PLUGINS, definePlugin } from "../src/activities/registry";
import { DEPTH_LEVELS } from "../src/depth/levels";
import { chartSchema } from "../src/lesson/chart";
import {
  generateSchemas,
  listGeneratedSchemas,
  SCHEMAS_DIR,
  toStructuredOutputSchema,
  zodToStructuredOutputSchema,
  writeSchemas,
} from "./gen-schemas";
import { findDisallowedKeywords } from "./schema-allowlist";

/** How `dir` differs from what the generator produces. */
function schemaDrift(files: ReadonlyMap<string, string>, dir: string): string[] {
  const problems: string[] = [];
  for (const [fileName, text] of files) {
    const file = path.join(dir, fileName);
    if (!existsSync(file)) problems.push(`${fileName} is missing`);
    else if (readFileSync(file, "utf8") !== text) problems.push(`${fileName} is out of date`);
  }
  for (const fileName of listGeneratedSchemas(dir)) {
    if (!files.has(fileName)) problems.push(`${fileName} is no longer generated`);
  }
  return problems;
}

const readSchema = (fileName: string): unknown => JSON.parse(readFileSync(path.join(SCHEMAS_DIR, fileName), "utf8"));

/** Every `type` const in a schema's activity unions. */
function activityTypes(schema: unknown): string[] {
  const types = JSON.stringify(schema).matchAll(/"type":\{"type":"string","const":"([a-z_]+)"\}/g);
  return [...new Set(Array.from(types, (match) => match[1] ?? ""))].sort();
}

describe("checked-in schemas", () => {
  it("match a fresh `npm run gen:schemas`", async () => {
    const files = await generateSchemas();
    expect([...files.keys()]).toEqual(
      expect.arrayContaining([
        "lesson.d2.json",
        "lesson.d3.json",
        "lesson.d4.json",
        "lesson.d5.json",
        "lesson.request.json",
        "course-plan.d4.json",
        "course-plan.d5.json",
        "generation-manifest.json",
      ]),
    );
    expect(schemaDrift(files, SCHEMAS_DIR)).toEqual([]);
  });

  // `project` is allowed in depth 5 only.
  const all = ACTIVITY_PLUGINS.map((plugin) => plugin.type).sort();
  const placed = all.filter((type) => type !== "project");
  it.each([
    ["lesson.d2.json", ["fill_blank", "flashcards", "mcq", "short_answer"]],
    ["lesson.d3.json", placed],
    ["lesson.d4.json", placed],
    ["lesson.d5.json", all],
  ])("%s is allow-listed and lists its depth's activity types", (fileName, types) => {
    const schema = readSchema(fileName);
    expect(findDisallowedKeywords(schema)).toEqual([]);
    expect(activityTypes(schema)).toEqual(types);
  });

  it.each([
    [4, false],
    [5, true],
  ] as const)("course-plan.d%i.json is allow-listed and follows its depth", (depth, hasProject) => {
    const schema = readSchema(`course-plan.d${String(depth)}.json`);
    expect(findDisallowedKeywords(schema)).toEqual([]);
    const types = { type: "string", enum: DEPTH_LEVELS[depth].allowedActivityTypes };
    expect(schema).toMatchObject({
      required: ["title", "summary", "depth", "objectives", "modules", "finalAssessment"],
      properties: {
        depth: { const: depth },
        modules: {
          items: { properties: { lessons: { items: { properties: { plannedActivityTypes: { items: types } } } } } },
        },
      },
    });
    expect(JSON.stringify(schema).includes('"project":')).toBe(hasProject);
  });

  it("include an allow-listed grader response schema", () => {
    const schema = readSchema("ai-grade-response.json");
    expect(findDisallowedKeywords(schema)).toEqual([]);
    expect(schema).toMatchObject({
      required: ["criteria", "overallFeedback", "misconceptions"],
      properties: {
        criteria: { items: { properties: { level: { enum: ["met", "partial", "not-met"] } } } },
        misconceptions: { description: "(constraints: maxItems 3)" },
      },
    });
  });

  it("include an allow-listed image pick response schema", () => {
    const schema = readSchema("image-pick-response.json");
    expect(findDisallowedKeywords(schema)).toEqual([]);
    expect(schema).toMatchObject({ required: ["bestIndex"], additionalProperties: false });
  });

  it("describe the depth levels and every plugin in the manifest", () => {
    expect(readSchema("generation-manifest.json")).toEqual({
      depthLevels: DEPTH_LEVELS,
      activities: ACTIVITY_PLUGINS.map((plugin) => ({
        type: plugin.type,
        displayName: plugin.displayName,
        schemaVersion: plugin.schemaVersion,
        minDepth: plugin.minDepth,
        generationGuide: plugin.generationGuide,
        contentSchema: zodToStructuredOutputSchema(plugin.contentSchema),
      })),
      visualSchemas: { chart: zodToStructuredOutputSchema(chartSchema) },
    });
  });

  it("include an allow-listed lesson request schema with every activity as a string", () => {
    const schema = readSchema("lesson.request.json");
    expect(findDisallowedKeywords(schema)).toEqual([]);
    // The API rejects the union of activity types as too large a grammar, so the request has none.
    expect(activityTypes(schema)).toEqual([]);
    interface Node {
      type?: string;
      const?: string;
      items?: Node;
      properties?: Record<string, Node>;
      anyOf?: Node[];
    }
    const blocks = (schema as Node).properties?.blocks?.items?.anyOf ?? [];
    const block = (kind: string) => blocks.find((node) => node.properties?.kind?.const === kind)?.properties;
    expect(block("activity")?.activity?.type).toBe("string");
    expect(block("assessment")?.activities?.items?.type).toBe("string");
    expect(block("chart")?.chart?.type).toBe("string");
  });
});

describe("schema generator", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "feynman-schemas-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const generate = () => generateSchemas([definePlugin(fixturePlugin)]);

  const fileNames = [
    "activity.fixture.json",
    "lesson.d2.json",
    "lesson.d3.json",
    "lesson.d4.json",
    "lesson.d5.json",
    "lesson.request.json",
    "course-plan.d4.json",
    "course-plan.d5.json",
    "ai-grade-response.json",
    "image-pick-response.json",
    "generation-manifest.json",
  ];

  it("writes one allow-listed schema per plugin", async () => {
    const files = await generate();
    expect([...files.keys()]).toEqual(fileNames);

    const schema: unknown = JSON.parse(files.get("activity.fixture.json") ?? "");
    expect(findDisallowedKeywords(schema)).toEqual([]);
    expect(schema).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: {
        points: { type: "integer", description: "(constraints: minimum 1, maximum 20)" },
        hints: { type: "array", description: "(constraints: maxItems 3)" },
        objectiveKeys: { type: "array", minItems: 1 },
      },
    });
  });

  it("detects missing, out-of-date and stale files, and rewrites them", async () => {
    const files = await generate();
    expect(schemaDrift(files, dir)).toEqual(fileNames.map((fileName) => `${fileName} is missing`));

    writeSchemas(files, dir);
    writeFileSync(path.join(dir, "activity.fixture.json"), "{}\n");
    writeFileSync(path.join(dir, "lesson.gone.json"), "{}\n");
    writeFileSync(path.join(dir, "notes.md"), "kept\n");
    expect(schemaDrift(files, dir)).toEqual([
      "activity.fixture.json is out of date",
      "lesson.gone.json is no longer generated",
    ]);

    writeSchemas(files, dir);
    expect(schemaDrift(files, dir)).toEqual([]);
    expect(existsSync(path.join(dir, "notes.md"))).toBe(true);
  });
});

describe("toStructuredOutputSchema", () => {
  it("closes objects, drops $schema and moves constraints into the description", () => {
    const input = {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      additionalProperties: true,
      properties: {
        format: { type: "string", description: "A name.", minLength: 1, pattern: "^a" },
        pairs: { type: "array", minItems: 2, items: { type: "object", properties: {} } },
        choice: { anyOf: [{ type: "string", format: "email" }, { type: "null" }] },
      },
    };
    expect(toStructuredOutputSchema(input)).toEqual({
      type: "object",
      additionalProperties: false,
      properties: {
        format: { type: "string", description: "A name. (constraints: minLength 1, pattern ^a)" },
        pairs: {
          type: "array",
          description: "(constraints: minItems 2)",
          items: { type: "object", properties: {}, additionalProperties: false },
        },
        choice: { anyOf: [{ type: "string", description: "(constraints: format email)" }, { type: "null" }] },
      },
    });
  });

  it("leaves a record's value schema for the allow-list to report", () => {
    const record = { type: "object", additionalProperties: { type: "string" } };
    expect(toStructuredOutputSchema(record)).toEqual(record);
  });
});
