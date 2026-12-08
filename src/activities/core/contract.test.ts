// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ACTIVITY_PLUGINS, definePlugin, getPlugin, type AnyActivityPlugin } from "../registry";
import { checkPlugin } from "./contract";
import { fixtureContent, fixtureInvalidContent, fixturePlugin } from "./testFixturePlugin";

const activitiesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readFixture(type: string, fileName: string): unknown {
  return JSON.parse(readFileSync(path.join(activitiesDir, type, "fixtures", fileName), "utf8"));
}

const check = (plugin: AnyActivityPlugin) => checkPlugin(plugin, fixtureContent, fixtureInvalidContent);
const base = definePlugin(fixturePlugin);

describe("activity plugin contract", () => {
  it("passes for the fixture plugin", () => {
    expect(check(base)).toEqual([]);
  });

  it("fails when the valid fixture does not parse", () => {
    const contentSchema = base.contentSchema.refine((content) => content.key !== fixtureContent.key);
    expect(check({ ...base, contentSchema })).toContainEqual(expect.stringContaining("valid fixture does not parse"));
  });

  it("fails when the JSON Schema uses a keyword outside the allow-list", () => {
    const contentSchema = base.contentSchema.and(z.object({ note: z.string().optional() }));
    expect(check({ ...base, contentSchema })).toEqual(["JSON Schema uses a keyword outside the allow-list at /allOf"]);
  });

  it.each([
    ["the fixture's type differs", { ...base, type: "other" }, 'valid fixture has type "fixture"'],
    ["validate() rejects the valid fixture", { ...base, validate: () => [{ path: "x", message: "no" }] }, "rejects"],
    ["validate() accepts the invalid fixture", { ...base, validate: () => [] }, "accepts the invalid fixture"],
    ["the generation guide is too long", { ...base, generationGuide: "x".repeat(1201) }, "generationGuide"],
  ])("fails when %s", (_name, plugin, problem) => {
    expect(check(plugin)).toEqual([expect.stringContaining(problem)]);
  });

  it("fails when the invalid fixture does not parse", () => {
    expect(checkPlugin(base, fixtureContent, {})).toEqual([expect.stringContaining("invalid fixture does not parse")]);
  });

  it("does not register the fixture plugin", () => {
    expect(getPlugin(fixturePlugin.type)).toBeUndefined();
  });

  // One case per registered plugin; an empty registry gives no cases.
  it.each([...ACTIVITY_PLUGINS])("holds for the registered plugin $type", (plugin) => {
    expect(getPlugin(plugin.type)).toBe(plugin);
    const valid = readFixture(plugin.type, `${plugin.type}.json`);
    const invalid = readFixture(plugin.type, `${plugin.type}.invalid.json`);
    expect(checkPlugin(plugin, valid, invalid)).toEqual([]);
  });
});
