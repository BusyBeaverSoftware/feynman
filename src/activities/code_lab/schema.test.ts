import { describe, expect, it } from "vitest";
import { checkPlugin } from "../core/contract";
import { fixturePlugin } from "../core/testFixturePlugin";
import { definePlugin, type AnyActivityPlugin } from "../registry";
import invalidFixture from "./fixtures/code_lab.invalid.json";
import validFixture from "./fixtures/code_lab.json";
import {
  codeLabContentSchema,
  codeLabResponseSchema,
  MAX_FILE_CHARS,
  validateCodeLab,
  type CodeLabContent,
} from "./schema";

const content = codeLabContentSchema.parse(validFixture);
const [main, solution] = content.files;
const [mixed, empty, fromInput] = content.tests;
if (!main || !solution || !mixed || !empty || !fromInput) throw new Error("the fixture is missing a file or test");

const paths = (change: Partial<CodeLabContent>) =>
  validateCodeLab({ ...content, ...change }).map((issue) => issue.path);

const files = (count: number) => [
  main,
  solution,
  ...Array.from({ length: count - 2 }, (_, i) => ({ ...main, path: `extra${String(i)}.js` })),
];
/** `count` tests with equal weights, the first hidden and the rest visible. */
const tests = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ ...mixed, key: `t${String(i)}`, hidden: i === 0, weight: 1 / count }));

describe("code_lab schemas", () => {
  // The plugin is not registered yet (#37), so the registry's contract test does not reach it.
  it("honours the plugin contract's content checks", () => {
    const plugin = {
      ...definePlugin(fixturePlugin),
      type: "code_lab",
      contentSchema: codeLabContentSchema,
      validate: validateCodeLab,
    } as unknown as AnyActivityPlugin;
    expect(checkPlugin(plugin, validFixture, invalidFixture)).toEqual([]);
  });

  it.each<[string, object]>([
    ["4 points", { points: 4 }],
    ["51 points", { points: 51 }],
    ["9 estimated seconds", { estimatedSeconds: 9 }],
    ["14401 estimated seconds", { estimatedSeconds: 14401 }],
    ["an unknown language", { language: "ruby" }],
    ["no instructions", { instructions: undefined }],
    ["no referenceSolution", { referenceSolution: undefined }],
    ["a file without editable", { files: [{ path: "a.js", content: "" }] }],
    ["an unknown test kind", { tests: [{ ...mixed, kind: "regex" }] }],
  ])("rejects %s", (_name, change) => {
    expect(codeLabContentSchema.safeParse({ ...content, ...change }).success).toBe(false);
  });

  it("allows a lab's larger points and time", () => {
    const change = { points: 50, estimatedSeconds: 14400 };
    expect(codeLabContentSchema.safeParse({ ...content, ...change }).success).toBe(true);
  });

  it("accepts a response with files and a run count", () => {
    const response = { files: { "solution.js": "code" }, runs: 0 };
    expect(codeLabResponseSchema.parse(response)).toEqual(response);
    expect(codeLabResponseSchema.safeParse({ ...response, runs: -1 }).success).toBe(false);
    expect(codeLabResponseSchema.safeParse({ ...response, runs: 1.5 }).success).toBe(false);
    expect(codeLabResponseSchema.safeParse({ files: { "solution.js": 1 }, runs: 0 }).success).toBe(false);
  });
});

describe("validateCodeLab", () => {
  it.each<[string, Partial<CodeLabContent>]>([
    ["the fixture", {}],
    ["5 files", { files: files(5) }],
    ["2 tests", { tests: tests(2) }],
    ["10 tests", { tests: tests(10) }],
    ["weights within the tolerance", { tests: [mixed, empty, { ...fromInput, weight: 0.2995 }] }],
    ["sqlSetup in a sql lab", { language: "sql", sqlSetup: "CREATE TABLE t (n);" }],
    ["an empty expectedStdout", { tests: [mixed, empty, { ...fromInput, expectedStdout: "" }] }],
    ["the longest file", { files: [main, { ...solution, content: "x".repeat(MAX_FILE_CHARS) }] }],
  ])("accepts %s", (_name, change) => {
    expect(paths(change)).toEqual([]);
  });

  const tooLong = "x".repeat(MAX_FILE_CHARS + 1);

  it.each<[string, Partial<CodeLabContent>, string[]]>([
    ["no files", { files: [], referenceSolution: [] }, ["files", "files", "entry"]],
    ["6 files", { files: files(6) }, ["files"]],
    ["a repeated file path", { files: [main, solution, main] }, ["files.2.path"]],
    ["an entry that is not a file", { entry: "other.js" }, ["entry"]],
    ["no editable file", { files: [main, { ...solution, editable: false }], referenceSolution: [] }, ["files"]],
    ["1 test", { tests: [{ ...mixed, weight: 1 }] }, ["tests", "tests"]],
    ["11 tests", { tests: tests(11) }, ["tests"]],
    ["a repeated test key", { tests: [mixed, { ...empty, key: mixed.key }, fromInput] }, ["tests.1.key"]],
    ["weights short of 1", { tests: [mixed, empty, { ...fromInput, weight: 0.29 }] }, ["tests"]],
    ["no visible test", { tests: [mixed, empty, fromInput].map((test) => ({ ...test, hidden: true })) }, ["tests"]],
    ["no hidden test", { tests: [mixed, empty, { ...fromInput, hidden: false }] }, ["tests"]],
    [
      "a stdout test without expectedStdout",
      { tests: [mixed, empty, { ...fromInput, expectedStdout: undefined }] },
      ["tests.2"],
    ],
    ["an assert test without code", { tests: [mixed, { ...empty, code: undefined }, fromInput] }, ["tests.1"]],
    [
      "a reference file that does not exist",
      { referenceSolution: [{ path: "other.js", content: "" }] },
      ["referenceSolution.0.path"],
    ],
    [
      "a reference file that is not editable",
      { referenceSolution: [...content.referenceSolution, { path: main.path, content: "" }] },
      ["referenceSolution.1.path"],
    ],
    ["sqlSetup outside a sql lab", { sqlSetup: "CREATE TABLE t (n);" }, ["sqlSetup"]],
    ["a file too long", { files: [main, { ...solution, content: tooLong }] }, ["files.1.content"]],
    [
      "a reference file too long",
      { referenceSolution: [{ path: solution.path, content: tooLong }] },
      ["referenceSolution.0.content"],
    ],
  ])("rejects %s", (_name, change, expected) => {
    expect(paths(change)).toEqual(expected);
  });
});
