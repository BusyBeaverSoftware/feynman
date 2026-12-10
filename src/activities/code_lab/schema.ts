// Code-lab content and response (spec: Scope & Budget » Activity: code lab).
import { z } from "zod";
import type { LabTestRequest } from "../../labs/host";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

/** PLACEHOLDER: the longest a starter or reference file may be. */
export const MAX_FILE_CHARS = 20_000;
const MAX_FILES = 5;
const MIN_TESTS = 2;
const MAX_TESTS = 10;
const WEIGHT_TOLERANCE = 0.001;

export const codeLabContentSchema = z.object({
  type: z.literal("code_lab"),
  ...baseContentShape,
  // Labs are worth more and take longer than other activities.
  points: z.number().int().min(5).max(50),
  estimatedSeconds: z.number().int().min(10).max(14400),
  language: z.enum(["python", "javascript", "typescript", "sql"]),
  instructions: z.string(),
  // Counts are checked in validate: the structured-output allow-list only takes minItems 0 or 1.
  files: z.array(z.object({ path: z.string(), content: z.string(), editable: z.boolean() })),
  entry: z.string(),
  sqlSetup: z.string().optional(),
  tests: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      hidden: z.boolean(),
      weight: z.number(),
      kind: z.enum(["stdout", "assert"]),
      stdin: z.string().optional(),
      expectedStdout: z.string().optional(),
      code: z.string().optional(),
    }),
  ),
  referenceSolution: z.array(z.object({ path: z.string(), content: z.string() })),
});
export const codeLabResponseSchema = z.object({
  files: z.record(z.string()),
  runs: z.number().int().min(0),
});

export type CodeLabContent = z.infer<typeof codeLabContentSchema>;
export type CodeLabResponse = z.infer<typeof codeLabResponseSchema>;

/** The files' contents by path, as the sandbox takes them. */
export function filesByPath(files: CodeLabContent["files"]): Record<string, string> {
  return Object.fromEntries(files.map((file) => [file.path, file.content]));
}

/** The sandbox call that runs every test of the lab against `files`. */
export function labTestRequest(content: CodeLabContent, files: Record<string, string>): LabTestRequest {
  return {
    runtime: content.language,
    files,
    setup: content.sqlSetup,
    entry: content.entry,
    tests: content.tests.map(({ key, kind, stdin, expectedStdout, code }) => ({
      testId: key,
      kind,
      stdin,
      expectedStdout,
      code,
    })),
  };
}

export function validateCodeLab(content: CodeLabContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });
  const { files, entry, tests, referenceSolution, language, sqlSetup } = content;
  const tooLong = `A file must be at most ${String(MAX_FILE_CHARS)} characters.`;

  if (files.length < 1 || files.length > MAX_FILES) {
    add("files", `A code lab needs 1 to ${String(MAX_FILES)} files.`);
  }
  const filePaths = new Set<string>();
  files.forEach((file, index) => {
    const path = `files.${String(index)}`;
    if (filePaths.has(file.path)) add(`${path}.path`, `The file path "${file.path}" is used more than once.`);
    filePaths.add(file.path);
    if (file.content.length > MAX_FILE_CHARS) add(`${path}.content`, tooLong);
  });
  if (!files.some((file) => file.editable)) add("files", "At least one file must be editable.");
  if (!filePaths.has(entry)) add("entry", `entry "${entry}" is not the path of any file.`);

  if (tests.length < MIN_TESTS || tests.length > MAX_TESTS) {
    add("tests", `A code lab needs ${String(MIN_TESTS)} to ${String(MAX_TESTS)} tests.`);
  }
  const testKeys = new Set<string>();
  tests.forEach(({ key, kind, expectedStdout, code }, index) => {
    const path = `tests.${String(index)}`;
    if (testKeys.has(key)) add(`${path}.key`, `The test key "${key}" is used more than once.`);
    testKeys.add(key);
    if (kind === "stdout" && expectedStdout === undefined) add(path, 'A "stdout" test needs expectedStdout.');
    if (kind === "assert" && code === undefined) add(path, 'An "assert" test needs code.');
  });
  const total = tests.reduce((sum, test) => sum + test.weight, 0);
  if (Math.abs(total - 1) > WEIGHT_TOLERANCE) add("tests", `The test weights must sum to 1, not ${String(total)}.`);
  if (!tests.some((test) => !test.hidden)) add("tests", "At least one test must be visible (hidden: false).");
  if (!tests.some((test) => test.hidden)) add("tests", "At least one test must be hidden (hidden: true).");

  const editable = new Set(files.filter((file) => file.editable).map((file) => file.path));
  referenceSolution.forEach((file, index) => {
    const path = `referenceSolution.${String(index)}`;
    if (!editable.has(file.path)) add(`${path}.path`, `"${file.path}" is not the path of an editable file.`);
    if (file.content.length > MAX_FILE_CHARS) add(`${path}.content`, tooLong);
  });

  if (sqlSetup !== undefined && language !== "sql") add("sqlSetup", 'sqlSetup is only allowed when language is "sql".');

  return issues;
}
