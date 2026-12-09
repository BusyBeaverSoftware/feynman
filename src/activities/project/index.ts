// The project plugin: a capstone with text and code deliverables, graded against a rubric by AI.
import type { ActivityPlugin } from "../core/types";
import { gradeProject } from "./grade";
import { generationGuide } from "./guide";
import {
  projectContentSchema,
  projectResponseSchema,
  validateProject,
  type ProjectContent,
  type ProjectResponse,
} from "./schema";
import { ProjectView } from "./View";

export const projectPlugin: ActivityPlugin<ProjectContent, ProjectResponse> = {
  type: "project",
  schemaVersion: 1,
  displayName: "Project",
  contentSchema: projectContentSchema,
  responseSchema: projectResponseSchema,
  grading: "ai",
  gradesOffline: false,
  minDepth: 5,
  reviewable: false,
  savesDrafts: true,
  generationGuide,
  validate: validateProject,
  initialResponse: () => ({ deliverables: {} }),
  // File deliverables are not checked until ISSUE-042c.
  canSubmit: (content, response) =>
    content.deliverables.every((d) => {
      const given = response.deliverables[d.key];
      if (d.kind === "text") return (given?.text ?? "").trim() !== "";
      if (d.kind === "code") return (given?.code?.content ?? "").trim() !== "";
      return true;
    }),
  grade: gradeProject,
  View: ProjectView,
};
