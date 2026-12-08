// Everything the front end checks about a generated lesson, for the validate_lesson round trip
// (spec: Platform & Stack » Generation pipeline, step 5). Paths are JSON pointers into the lesson.
import type { DepthLevel, ValidationIssue } from "../activities/core/types";
import { getPlugin } from "../activities/registry";
import { checkLesson, listActivities } from "../depth/levels";
import { lessonSchemaForDepth, type Lesson } from "./schema";

/** The checks that need the whole lesson or an activity's plugin, which the schema cannot express. */
function checkActivities(lesson: Lesson): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const objectiveKeys = new Set(lesson.objectives.map((objective) => objective.key));
  const activityKeys = new Set<string>();

  for (const { activity, path } of listActivities(lesson)) {
    // Plugin paths are dotted (`options.2.text`).
    for (const issue of getPlugin(activity.type)?.validate(activity) ?? []) {
      issues.push({ path: `${path}/${issue.path.replaceAll(".", "/")}`, message: issue.message });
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
): { errors: ValidationIssue[]; warnings: ValidationIssue[] } {
  const parsed = lessonSchemaForDepth(depth).safeParse(raw);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => ({ path: `/${issue.path.join("/")}`, message: issue.message }));
    return { errors, warnings: [] };
  }

  const { errors, warnings } = checkLesson(parsed.data, depth);
  return { errors: [...checkActivities(parsed.data), ...errors], warnings };
}
