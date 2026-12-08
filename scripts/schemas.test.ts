// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixturePlugin } from "../src/activities/core/testFixturePlugin";
import { definePlugin } from "../src/activities/registry";
import {
  generateSchemas,
  listActivitySchemas,
  SCHEMAS_DIR,
  toStructuredOutputSchema,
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
  for (const fileName of listActivitySchemas(dir)) {
    if (!files.has(fileName)) problems.push(`${fileName} is no longer generated`);
  }
  return problems;
}

describe("checked-in schemas", () => {
  it("match a fresh `npm run gen:schemas`", async () => {
    expect(schemaDrift(await generateSchemas(), SCHEMAS_DIR)).toEqual([]);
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

  it("writes one allow-listed schema per plugin", async () => {
    const files = await generate();
    expect([...files.keys()]).toEqual(["activity.fixture.json"]);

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
    expect(schemaDrift(files, dir)).toEqual(["activity.fixture.json is missing"]);

    writeFileSync(path.join(dir, "activity.fixture.json"), "{}\n");
    writeFileSync(path.join(dir, "activity.gone.json"), "{}\n");
    writeFileSync(path.join(dir, "lesson.d2.json"), "{}\n");
    expect(schemaDrift(files, dir)).toEqual([
      "activity.fixture.json is out of date",
      "activity.gone.json is no longer generated",
    ]);

    writeSchemas(files, dir);
    expect(schemaDrift(files, dir)).toEqual([]);
    expect(existsSync(path.join(dir, "lesson.d2.json"))).toBe(true);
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
