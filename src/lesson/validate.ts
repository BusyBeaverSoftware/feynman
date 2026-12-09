// Everything the front end checks about a generated lesson, for the validate_lesson round trip
// (spec: Platform & Stack » Generation pipeline, step 5). Paths are JSON pointers into the lesson.
import type { DepthLevel, RuntimeValidationEnv, ValidationIssue } from "../activities/core/types";
import { getPlugin } from "../activities/registry";
import { checkLesson, listActivities, type DepthLevelSpec } from "../depth/levels";
import { lessonSchemaForDepth, type Lesson } from "./schema";

/** A plugin's issue, whose path is dotted (`options.2.text`), under the activity's JSON pointer. */
function atActivity(path: string, issue: ValidationIssue): ValidationIssue {
  return { path: `${path}/${issue.path.replaceAll(".", "/")}`, message: issue.message };
}

/** The checks that need the whole lesson or an activity's plugin, which the schema cannot express. */
function checkActivities(lesson: Lesson): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const objectiveKeys = new Set(lesson.objectives.map((objective) => objective.key));
  const activityKeys = new Set<string>();

  for (const { activity, path } of listActivities(lesson)) {
    for (const issue of getPlugin(activity.type)?.validate(activity) ?? []) {
      issues.push(atActivity(path, issue));
    }

    if (activityKeys.has(activity.key)) {
      issues.push({ path: `${path}/key`, message: `The activity key "${activity.key}" is used more than once.` });
    }
    activityKeys.add(activity.key);

    activity.objectiveKeys.forEach((key, index) => {
      if (!objectiveKeys.has(key)) {
        issues.push({
          path: `${path}/objectiveKeys/${String(index)}`,
          message: `The lesson has no objective "${key}".`,
        });
      }
    });
  }

  return issues;
}

export function validateLesson(
  raw: unknown,
  depth: DepthLevel,
  level?: DepthLevelSpec,
): { errors: ValidationIssue[]; warnings: ValidationIssue[] } {
  const parsed = lessonSchemaForDepth(depth).safeParse(raw);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => ({ path: `/${issue.path.join("/")}`, message: issue.message }));
    return { errors, warnings: [] };
  }

  const { errors, warnings } = checkLesson(parsed.data, depth, level);
  return { errors: [...checkActivities(parsed.data), ...errors], warnings };
}

/**
 * `validateLesson`, then each plugin's `runtimeValidate`, one activity at a time, for the activities that have no errors
 * of their own so far.
 */
export async function validateLessonWithRuntime(
  raw: unknown,
  depth: DepthLevel,
  env: RuntimeValidationEnv,
  level?: DepthLevelSpec,
): Promise<{ errors: ValidationIssue[]; warnings: ValidationIssue[] }> {
  const result = validateLesson(raw, depth, level);
  const parsed = lessonSchemaForDepth(depth).safeParse(raw);
  if (!parsed.success) return result;

  const errors = [...result.errors];
  for (const { activity, path } of listActivities(parsed.data)) {
    if (result.errors.some((issue) => issue.path.startsWith(`${path}/`))) continue;
    const issues = (await getPlugin(activity.type)?.runtimeValidate?.(activity, env)) ?? [];
    errors.push(...issues.map((issue) => atActivity(path, issue)));
  }
  return { errors, warnings: result.warnings };
}
