// Simulation-lab content and response (spec: Scope & Budget » Activity: simulation lab).
import { z } from "zod";
import { baseContentShape } from "../core/baseSchema";
import type { ValidationIssue } from "../core/types";

/** PLACEHOLDER: the longest `moduleSource` a lesson may carry. */
export const MAX_MODULE_SOURCE_CHARS = 20_000;
const MAX_PARAMS = 6;
const MAX_TASKS = 5;
const MIN_DT = 0.001;
const MAX_DT = 1;
const WEIGHT_TOLERANCE = 0.001;
/** A name a check can use as `params.<key>`. */
const PARAM_KEY = /^[A-Za-z_$][\w$]*$/;

export const simulationLabContentSchema = z.object({
  type: z.literal("simulation_lab"),
  ...baseContentShape,
  // Labs are worth more and take longer than other activities.
  points: z.number().int().min(5).max(50),
  estimatedSeconds: z.number().int().min(10).max(14400),
  intro: z.string(),
  moduleSource: z.string(),
  params: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      min: z.number(),
      max: z.number(),
      step: z.number(),
      initial: z.number(),
      unit: z.string().optional(),
    }),
  ),
  dt: z.number(),
  tasks: z.array(z.object({ key: z.string(), prompt: z.string(), weight: z.number(), check: z.string() })),
  observationPrompt: z.string().optional(),
});
export const simulationLabResponseSchema = z.object({
  completedTasks: z.record(z.object({ atTick: z.number().int().min(0), params: z.record(z.number()) })),
  observation: z.string().optional(),
});

export type SimulationLabContent = z.infer<typeof simulationLabContentSchema>;
export type SimulationLabResponse = z.infer<typeof simulationLabResponseSchema>;

export function validateSimulationLab(content: SimulationLabContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });
  const { params, tasks, dt, moduleSource } = content;

  if (params.length < 1 || params.length > MAX_PARAMS) {
    add("params", `A simulation needs 1 to ${String(MAX_PARAMS)} params.`);
  }
  const paramKeys = new Set<string>();
  params.forEach(({ key, min, max, step, initial }, index) => {
    const path = `params.${String(index)}`;
    if (!PARAM_KEY.test(key)) add(`${path}.key`, `The param key "${key}" is not a JavaScript name.`);
    if (paramKeys.has(key)) add(`${path}.key`, `The param key "${key}" is used more than once.`);
    paramKeys.add(key);
    if (min >= max) add(`${path}.max`, "max must be greater than min.");
    else if (initial < min || initial > max) add(`${path}.initial`, "initial must be between min and max.");
    if (step <= 0) add(`${path}.step`, "step must be greater than 0.");
  });

  if (dt < MIN_DT || dt > MAX_DT) add("dt", `dt must be ${String(MIN_DT)} to ${String(MAX_DT)} seconds.`);

  if (tasks.length < 1 || tasks.length > MAX_TASKS) {
    add("tasks", `A simulation needs 1 to ${String(MAX_TASKS)} tasks.`);
  }
  const taskKeys = new Set<string>();
  tasks.forEach(({ key }, index) => {
    if (taskKeys.has(key)) add(`tasks.${String(index)}.key`, `The task key "${key}" is used more than once.`);
    taskKeys.add(key);
  });
  const total = tasks.reduce((sum, task) => sum + task.weight, 0);
  if (Math.abs(total - 1) > WEIGHT_TOLERANCE) add("tasks", `The task weights must sum to 1, not ${String(total)}.`);

  if (moduleSource.length > MAX_MODULE_SOURCE_CHARS) {
    add("moduleSource", `moduleSource must be at most ${String(MAX_MODULE_SOURCE_CHARS)} characters.`);
  }

  return issues;
}
