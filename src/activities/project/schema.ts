// Project content and response (spec: Scope & Budget » Activity: project).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

const KEY = /^[a-z0-9-]{1,40}$/;

export const projectContentSchema = z.object({
  type: z.literal("project"),
  ...baseContentShape,
  // Projects are worth more and take longer than other activities.
  points: z.number().int().min(5).max(50),
  estimatedSeconds: z.number().int().min(10).max(14400),
  brief: z.string(),
  // Counts are checked in validate: the structured-output allow-list only takes minItems 0 or 1.
  deliverables: z.array(
    z.object({ key: z.string().regex(KEY), description: z.string(), kind: z.enum(["text", "code", "file"]) }),
  ),
  rubric: z.array(z.object({ key: z.string().regex(KEY), criterion: z.string(), points: z.number().int().min(1) })),
  milestones: z.array(z.string()),
});

export const projectResponseSchema = z.object({
  deliverables: z.record(
    z.string(),
    z.object({
      text: z.string().optional(),
      code: z.object({ language: z.string(), content: z.string() }).optional(),
      file: z.object({ name: z.string(), mediaId: z.string() }).optional(),
    }),
  ),
});

export type ProjectContent = z.infer<typeof projectContentSchema>;
export type ProjectResponse = z.infer<typeof projectResponseSchema>;

const MAX_DELIVERABLES = 4;
const MIN_CRITERIA = 3;
const MAX_CRITERIA = 8;
const MIN_MILESTONES = 2;
const MAX_MILESTONES = 5;

export function validateProject(content: ProjectContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });
  const { deliverables, rubric, milestones } = content;

  if (deliverables.length < 1 || deliverables.length > MAX_DELIVERABLES) {
    add("deliverables", `A project needs 1 to ${String(MAX_DELIVERABLES)} deliverables.`);
  }
  if (rubric.length < MIN_CRITERIA || rubric.length > MAX_CRITERIA) {
    add("rubric", `A project needs ${String(MIN_CRITERIA)} to ${String(MAX_CRITERIA)} rubric criteria.`);
  }
  if (milestones.length < MIN_MILESTONES || milestones.length > MAX_MILESTONES) {
    add("milestones", `A project needs ${String(MIN_MILESTONES)} to ${String(MAX_MILESTONES)} milestones.`);
  }
  const total = rubric.reduce((sum, criterion) => sum + criterion.points, 0);
  if (total !== content.points) {
    add(
      "rubric",
      `The rubric's points add up to ${String(total)}, but the activity is worth ${String(content.points)}.`,
    );
  }
  for (const [name, items] of [
    ["deliverables", deliverables],
    ["rubric", rubric],
  ] as const) {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      if (seen.has(item.key)) add(`${name}.${String(index)}.key`, `"${item.key}" is used more than once.`);
      seen.add(item.key);
    });
  }
  if (content.brief.trim() === "") add("brief", "The brief must not be empty.");
  return issues;
}
