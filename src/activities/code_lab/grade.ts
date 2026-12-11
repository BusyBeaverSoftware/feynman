// Code-lab grading (spec: Scope & Budget » Activity: code lab). The tests alone set the score.
import type { LabTestResult } from "../../labs/host";
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { GradeContext, GradeResult, ItemResult } from "../core/types";
import { filesByPath, labTestRequest, type CodeLabContent, type CodeLabResponse } from "./schema";

/** PLACEHOLDER points: only the reply's `overallFeedback` is used. */
const STYLE_RUBRIC = [
  { key: "style", criterion: "the code is clear, readable and idiomatic", points: 1 },
  { key: "approach", criterion: "the approach is a sensible way to solve the problem", points: 1 },
];

/** The lab's files with the learner's version of each editable one. Anything else in the response is ignored. */
export function submittedFiles(content: CodeLabContent, response: CodeLabResponse): CodeLabContent["files"] {
  return content.files.map((file) => {
    const edit = file.editable && Object.hasOwn(response.files, file.path) ? response.files[file.path] : undefined;
    return edit === undefined ? file : { ...file, content: edit };
  });
}

/** Runs every test. A run that times out or cannot happen passes none of them, and says so in `problem`. */
async function runTests(
  content: CodeLabContent,
  files: Record<string, string>,
  ctx: GradeContext,
): Promise<{ results: LabTestResult["results"]; problem?: string }> {
  try {
    const { results, timedOut } = await ctx.labs.test(labTestRequest(content, files));
    if (!timedOut) return { results };
    return { results: results.map((result) => ({ ...result, passed: false })), problem: "The test run timed out." };
  } catch {
    return { results: [], problem: "The test run failed." };
  }
}

/** The AI's notes on the learner's code, or undefined offline or when the call fails. */
async function styleNotes(
  content: CodeLabContent,
  files: CodeLabContent["files"],
  ctx: GradeContext,
): Promise<string | undefined> {
  if (!ctx.online) return undefined;
  try {
    const reply = await ctx.aiGrade({
      activityType: content.type,
      prompt: content.instructions,
      rubric: STYLE_RUBRIC,
      learnerAnswer: files
        .filter(({ editable }) => editable)
        .map((file) => `// ${file.path}\n${file.content}`)
        .join("\n\n"),
    });
    return reply.overallFeedback;
  } catch {
    return undefined;
  }
}

export async function gradeCodeLab(
  content: CodeLabContent,
  response: CodeLabResponse,
  hintsUsed: number,
  ctx: GradeContext,
): Promise<GradeResult> {
  const files = submittedFiles(content, response);
  const { results, problem } = await runTests(content, filesByPath(files), ctx);

  let passed = 0;
  let total = 0;
  const items: ItemResult[] = content.tests.map(({ key, hidden, weight }) => {
    const result = results.find(({ testId }) => testId === key);
    const correct = result?.passed ?? false;
    if (correct) {
      passed += 1;
      total += weight;
    }
    // A hidden test shows only pass or fail: its message could give away what it checks.
    const feedback = !correct && !hidden ? result?.message : undefined;
    return { itemKey: key, score: correct ? 1 : 0, correct, ...(feedback === undefined ? {} : { feedback }) };
  });

  // The weights only have to sum to 1 within a tolerance.
  const rawScore = Math.min(1, total);
  const score = applyHintPenalty(rawScore, hintsUsed);
  const summary = `${String(passed)} of ${String(content.tests.length)} tests passed`;
  const notes = await styleNotes(content, files, ctx);
  const feedback = [problem, summary, notes ? `### Style notes\n\n${notes}` : undefined]
    .filter((part) => part !== undefined)
    .join("\n\n");

  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    items,
    feedback,
    grader: "runtime",
    reviewSeeds: [],
  };
}
