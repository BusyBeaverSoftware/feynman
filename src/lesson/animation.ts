// The `animation` block's rules (spec: Platform & Stack » Media pipeline, Animations): a short sequence of SVG
// drawings, each of which may move with SMIL, shown one step at a time.
import { z } from "zod";
import { svgIssues } from "./svg";

export const MIN_STEPS = 2;
export const MAX_STEPS = 8;
/** All the steps' SVG together. */
export const MAX_ANIMATION_LENGTH = 60_000;
/** How long Play shows each step; the prompt keeps each step's own motion shorter than this. */
export const STEP_MS = 4_000;

export interface AnimationStep {
  svg: string;
  narration: string;
}

/** The viewBox of an SVG, as written, or null. */
function viewBoxOf(svg: string): string | null {
  if (typeof DOMParser === "undefined") return null;
  return new DOMParser().parseFromString(svg, "image/svg+xml").documentElement.getAttribute("viewBox");
}

/** What is wrong with a sequence of steps. Paths are relative to `steps`. */
export function animationIssues(steps: AnimationStep[]): { path: (string | number)[]; message: string }[] {
  if (steps.length < MIN_STEPS || steps.length > MAX_STEPS) {
    return [{ path: [], message: `An animation has ${String(MIN_STEPS)} to ${String(MAX_STEPS)} steps.` }];
  }
  const total = steps.reduce((sum, step) => sum + step.svg.length, 0);
  if (total > MAX_ANIMATION_LENGTH) {
    return [
      { path: [], message: `The steps' SVG is ${String(total)} characters; at most ${String(MAX_ANIMATION_LENGTH)}.` },
    ];
  }
  const issues: { path: (string | number)[]; message: string }[] = [];
  steps.forEach((step, i) => {
    for (const { message } of svgIssues(step.svg, { animated: true })) issues.push({ path: [i, "svg"], message });
  });
  if (issues.length > 0) return issues;
  // One frame size, so the view does not jump from step to step.
  const first = viewBoxOf(steps[0]?.svg ?? "");
  steps.forEach((step, i) => {
    if (i > 0 && viewBoxOf(step.svg) !== first) {
      issues.push({ path: [i, "svg"], message: "Every step uses the same viewBox as the first." });
    }
  });
  return issues;
}

const stepSchema = z.object({ svg: z.string(), narration: z.string() });

export const animationStepsSchema = z.array(stepSchema).superRefine((steps, ctx) => {
  for (const issue of animationIssues(steps)) ctx.addIssue({ code: z.ZodIssueCode.custom, ...issue });
});

/** The steps as the API is asked for them: the same shape, checked after the answer arrives. */
export const requestStepsSchema = z.array(stepSchema);

const SMIL = ["animate", "animateTransform", "animateMotion", "set"];

/** The SVG with its SMIL removed, for readers who ask for reduced motion: each step is then a still. */
export function withoutMotion(svg: string): string {
  if (typeof DOMParser === "undefined") return svg;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  for (const name of SMIL) for (const element of Array.from(doc.getElementsByTagName(name))) element.remove();
  return new XMLSerializer().serializeToString(doc);
}
