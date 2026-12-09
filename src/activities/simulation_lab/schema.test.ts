import { describe, expect, it } from "vitest";
import { checkPlugin } from "../core/contract";
import { fixturePlugin } from "../core/testFixturePlugin";
import { definePlugin, type AnyActivityPlugin } from "../registry";
import { generationGuide } from "./guide";
import invalidFixture from "./fixtures/simulation_lab.invalid.json";
import validFixture from "./fixtures/simulation_lab.json";
import {
  MAX_MODULE_SOURCE_CHARS,
  simulationLabContentSchema,
  simulationLabResponseSchema,
  validateSimulationLab,
  type SimulationLabContent,
} from "./schema";

const content = simulationLabContentSchema.parse(validFixture);
const [stiffness] = content.params;
const [overshoot] = content.tasks;
if (!stiffness || !overshoot) throw new Error("the fixture has no param or task");

const paths = (change: Partial<SimulationLabContent>) =>
  validateSimulationLab({ ...content, ...change }).map((issue) => issue.path);

const params = (count: number) => Array.from({ length: count }, (_, i) => ({ ...stiffness, key: `p${String(i)}` }));
const tasks = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ ...overshoot, key: `t${String(i)}`, weight: 1 / count }));

describe("simulation_lab schemas", () => {
  // The plugin is not registered yet (#88), so the registry's contract test does not reach it.
  it("honours the plugin contract's content checks", () => {
    const plugin = {
      ...definePlugin(fixturePlugin),
      type: "simulation_lab",
      contentSchema: simulationLabContentSchema,
      validate: validateSimulationLab,
      generationGuide,
    } as unknown as AnyActivityPlugin;
    expect(checkPlugin(plugin, validFixture, invalidFixture)).toEqual([]);
  });

  it.each<[string, object]>([
    ["4 points", { points: 4 }],
    ["51 points", { points: 51 }],
    ["9 estimated seconds", { estimatedSeconds: 9 }],
    ["14401 estimated seconds", { estimatedSeconds: 14401 }],
    ["no moduleSource", { moduleSource: undefined }],
    ["a task without a check", { tasks: [{ key: "a", prompt: "p", weight: 1 }] }],
  ])("rejects %s", (_name, change) => {
    expect(simulationLabContentSchema.safeParse({ ...content, ...change }).success).toBe(false);
  });

  it("allows a lab's larger points and time, and no observation prompt", () => {
    const change = { points: 50, estimatedSeconds: 14400, observationPrompt: undefined };
    expect(simulationLabContentSchema.safeParse({ ...content, ...change }).success).toBe(true);
  });

  it("accepts a response with completed tasks and an optional observation", () => {
    const response = { completedTasks: { overshoot: { atTick: 12, params: { damping: 0.1 } } } };
    expect(simulationLabResponseSchema.parse(response)).toEqual(response);
    expect(simulationLabResponseSchema.parse({ ...response, observation: "o" }).observation).toBe("o");
    expect(simulationLabResponseSchema.safeParse({ completedTasks: { a: { params: {} } } }).success).toBe(false);
  });
});

describe("validateSimulationLab", () => {
  it.each<[string, Partial<SimulationLabContent>]>([
    ["the fixture", {}],
    ["1 param and 1 task", { params: params(1), tasks: tasks(1) }],
    ["6 params and 5 tasks", { params: params(6), tasks: tasks(5) }],
    ["the smallest dt", { dt: 0.001 }],
    ["the largest dt", { dt: 1 }],
    ["initial at a bound", { params: [{ ...stiffness, initial: stiffness.max }] }],
    ["weights within the tolerance", { tasks: [{ ...overshoot, weight: 0.9995 }] }],
    ["the longest module", { moduleSource: "x".repeat(MAX_MODULE_SOURCE_CHARS) }],
  ])("accepts %s", (_name, change) => {
    expect(paths(change)).toEqual([]);
  });

  it.each<[string, Partial<SimulationLabContent>, string[]]>([
    ["no params", { params: [] }, ["params"]],
    ["7 params", { params: params(7) }, ["params"]],
    ["a key with a dash", { params: [{ ...stiffness, key: "a-b" }] }, ["params.0.key"]],
    ["a key starting with a digit", { params: [{ ...stiffness, key: "1a" }] }, ["params.0.key"]],
    ["a repeated param key", { params: [stiffness, stiffness] }, ["params.1.key"]],
    ["min equal to max", { params: [{ ...stiffness, min: 10, max: 10 }] }, ["params.0.max"]],
    ["a step of 0", { params: [{ ...stiffness, step: 0 }] }, ["params.0.step"]],
    ["initial below min", { params: [{ ...stiffness, initial: stiffness.min - 1 }] }, ["params.0.initial"]],
    ["initial above max", { params: [{ ...stiffness, initial: stiffness.max + 1 }] }, ["params.0.initial"]],
    ["dt too small", { dt: 0.0009 }, ["dt"]],
    ["dt too large", { dt: 1.01 }, ["dt"]],
    ["no tasks", { tasks: [] }, ["tasks", "tasks"]],
    ["6 tasks", { tasks: tasks(6) }, ["tasks"]],
    ["a repeated task key", { tasks: tasks(2).map((task) => ({ ...task, key: "same" })) }, ["tasks.1.key"]],
    ["weights short of 1", { tasks: [{ ...overshoot, weight: 0.99 }] }, ["tasks"]],
    ["a module too long", { moduleSource: "x".repeat(MAX_MODULE_SOURCE_CHARS + 1) }, ["moduleSource"]],
  ])("rejects %s", (_name, change, expected) => {
    expect(paths(change)).toEqual(expected);
  });
});
