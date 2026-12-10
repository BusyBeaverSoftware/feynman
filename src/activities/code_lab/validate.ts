// The checks on a code lab that need to run its code (spec: Scope & Budget » Activity: code lab, DEC-33).
// The messages go back to the model in the repair call, so they say what to fix.
import { createLabRuntimeHost, DEFAULT_TEST_TIMEOUT_MS, type LabTestResult } from "../../labs/host";
import type { RuntimeValidationEnv, ValidationIssue } from "../core/types";
import { filesByPath, labTestRequest, type CodeLabContent } from "./schema";

const timedOut = (path: string, subject: string): ValidationIssue => ({
  path,
  message: `The ${subject} timed out after ${String(DEFAULT_TEST_TIMEOUT_MS)} ms.`,
});

function referenceIssues({ tests }: CodeLabContent, run: LabTestResult): ValidationIssue[] {
  if (run.timedOut) return [timedOut("referenceSolution", "reference solution")];
  return tests.flatMap(({ key, name }) => {
    const result = run.results.find(({ testId }) => testId === key);
    if (result?.passed) return [];
    const reason = result?.message ?? "no result";
    return [{ path: "referenceSolution", message: `The reference solution fails test "${key}" (${name}): ${reason}` }];
  });
}

function starterIssues({ tests }: CodeLabContent, run: LabTestResult): ValidationIssue[] {
  if (run.timedOut) return [timedOut("files", "starter files")];
  const passesAll = tests.every(({ key }) => run.results.some(({ testId, passed }) => testId === key && passed));
  return passesAll ? [{ path: "files", message: "The starter files pass every test; at least one must fail." }] : [];
}

/** Runs the tests against the reference solution, which must pass them all, and the starter files, which must not. */
export async function runtimeValidateCodeLab(
  content: CodeLabContent,
  { createSandbox }: RuntimeValidationEnv,
): Promise<ValidationIssue[]> {
  const starter = filesByPath(content.files);
  const reference = {
    ...starter,
    ...Object.fromEntries(content.referenceSolution.map((file) => [file.path, file.content])),
  };
  const host = createLabRuntimeHost(createSandbox);
  try {
    const referenceRun = await host.test(labTestRequest(content, reference));
    const starterRun = await host.test(labTestRequest(content, starter));
    return [...referenceIssues(content, referenceRun), ...starterIssues(content, starterRun)];
  } finally {
    host.dispose();
  }
}
