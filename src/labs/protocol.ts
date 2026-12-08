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
  | { t: "load"; runtime: LabRuntime; files: Record<string, string>; setup?: string }
  | { t: "run"; runId: string; entry: string; stdin?: string; timeoutMs: number }
  | { t: "test"; runId: string; tests: LabTest[]; timeoutMs: number }
  | { t: "sim-set"; params: Record<string, number> }
  | { t: "sim-step"; ticks: number }
  | { t: "sim-check"; checks: SimCheck[] };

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
  z.object({ t: z.literal("sim-frame"), state: z.unknown() }),
  z.object({
    t: z.literal("sim-check-done"),
    results: z.array(z.object({ checkId: z.string(), passed: z.boolean() })),
  }),
]);

export type SandboxToHost = z.infer<typeof sandboxToHostSchema>;
