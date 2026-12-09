// The checks on a simulation lab that need to run its code (spec: Scope & Budget » Activity: simulation lab).
import { DEFAULT_RUN_TIMEOUT_MS } from "../../labs/host";
import { runSimulationHeadless, SIM_HEADLESS_TICKS } from "../../labs/simulation";
import type { RuntimeValidationEnv, ValidationIssue } from "../core/types";
import type { SimulationLabContent } from "./schema";

/** Runs the module for 300 ticks with the initial params, and reports the first thing that goes wrong. */
export async function runtimeValidateSimulationLab(
  content: SimulationLabContent,
  { createSandbox }: RuntimeValidationEnv,
): Promise<ValidationIssue[]> {
  const result = await runSimulationHeadless(createSandbox, {
    moduleSource: content.moduleSource,
    dt: content.dt,
    params: Object.fromEntries(content.params.map(({ key, initial }) => [key, initial])),
    checks: content.tasks.map(({ key, check }) => ({ checkId: key, check })),
  });
  if (result.ok) return [];

  const { phase, message, checkId, tick } = result;
  const task = content.tasks.findIndex(({ key }) => key === checkId);
  if (phase === "check") {
    const failed = tick === undefined ? "does not compile" : `threw at tick ${String(tick)}`;
    return [{ path: `tasks.${String(task)}.check`, message: `The check ${failed}: ${message}` }];
  }
  if (phase === "timeout") {
    const limit = `${String(SIM_HEADLESS_TICKS)} ticks within ${String(DEFAULT_RUN_TIMEOUT_MS)} ms`;
    return [{ path: "moduleSource", message: `The simulation did not finish ${limit}.` }];
  }
  return [{ path: "moduleSource", message: `The module failed in ${phase} at tick ${String(tick)}: ${message}` }];
}
