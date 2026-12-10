// The only channel between the app and a lab sandbox (spec: Platform & Stack » Lab runtimes and sandboxing).
import { z } from "zod";

export type LabRuntime = "python" | "javascript" | "typescript" | "sql" | "simulation";

/** One code-lab test (spec: Activity: code lab), with its `key` passed as `testId`. */
export interface LabTest {
  testId: string;
  kind: "stdout" | "assert";
  stdin?: string;
  expectedStdout?: string;
  code?: string;
}

/** One simulation task check (spec: Activity: simulation lab), with its `key` passed as `checkId`. */
export interface SimCheck {
  checkId: string;
  check: string;
}

export type HostToSandbox =
  // What a runtime needs before it can run anything, which the sandbox cannot fetch itself. Posted once per frame,
  // before the first `load` of that runtime. `source` is script text, `assets` are files by name.
  | { t: "runtime"; runtime: LabRuntime; source?: string; assets?: Record<string, ArrayBuffer> }
  | { t: "load"; runtime: LabRuntime; files: Record<string, string>; setup?: string }
  | { t: "run"; runId: string; entry: string; stdin?: string; timeoutMs: number }
  // `entry` is the file the tests are about; only Python needs it.
  | { t: "test"; runId: string; tests: LabTest[]; entry?: string; timeoutMs: number }
  | { t: "sim-set"; params: Record<string, number> }
  | { t: "sim-step"; ticks: number }
  | { t: "sim-check"; checks: SimCheck[] };

/** Where a simulation's module failed. */
export const SIM_ERROR_PHASES = ["load", "init", "step", "draw"] as const;
export type SimErrorPhase = (typeof SIM_ERROR_PHASES)[number];

/** jsdom, among others, has no ImageBitmap at all, so the check must not assume the global exists. */
const imageBitmapSchema = z.custom<ImageBitmap>(
  (value) => typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap,
);

/** The sandbox runs untrusted code, so everything it sends is parsed with this before it is used. */
export const sandboxToHostSchema = z.discriminatedUnion("t", [
  z.object({ t: z.literal("ready") }),
  z.object({ t: z.enum(["stdout", "stderr"]), runId: z.string(), chunk: z.string() }),
  z.object({
    t: z.literal("run-done"),
    runId: z.string(),
    exitOk: z.boolean(),
    durationMs: z.number(),
    error: z.string().optional(),
  }),
  z.object({
    t: z.literal("test-done"),
    runId: z.string(),
    results: z.array(z.object({ testId: z.string(), passed: z.boolean(), message: z.string().optional() })),
  }),
  // Ends every `sim-step` batch that did not fail. `time` is in simulated seconds.
  z.object({
    t: z.literal("sim-frame"),
    state: z.unknown(),
    tick: z.number(),
    time: z.number(),
    frame: imageBitmapSchema.optional(),
  }),
  // `passed` and `atTick` (the first tick it held) cover every tick so far; so do `error` and `errorTick` (the first
  // throw). A check that does not compile has an `error` and no `errorTick`.
  z.object({
    t: z.literal("sim-check-done"),
    results: z.array(
      z.object({
        checkId: z.string(),
        passed: z.boolean(),
        atTick: z.number().optional(),
        error: z.string().optional(),
        errorTick: z.number().optional(),
      }),
    ),
  }),
  // The module failed: the simulation takes no more steps until it is loaded again.
  z.object({ t: z.literal("sim-error"), phase: z.enum(SIM_ERROR_PHASES), message: z.string(), tick: z.number() }),
]);

export type SandboxToHost = z.infer<typeof sandboxToHostSchema>;
