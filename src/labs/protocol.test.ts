import { describe, expect, expectTypeOf, it } from "vitest";
import { sandboxToHostSchema, type SandboxToHost } from "./protocol";

/**
 * `SandboxToHost` as spec.md writes it; `tsc` fails if the schema's inferred type drifts from it. The one difference:
 * Zod 3 infers an `unknown` field as optional, so `sim-frame` has `state?` here.
 */
type SpecSandboxToHost =
  | { t: "ready" }
  | { t: "stdout" | "stderr"; runId: string; chunk: string }
  | { t: "run-done"; runId: string; exitOk: boolean; durationMs: number; error?: string }
  | { t: "test-done"; runId: string; results: { testId: string; passed: boolean; message?: string }[] }
  | { t: "sim-frame"; state?: unknown }
  | { t: "sim-check-done"; results: { checkId: string; passed: boolean }[] };

describe("sandboxToHostSchema", () => {
  it("infers the spec's SandboxToHost shape", () => {
    expectTypeOf<SandboxToHost>().toEqualTypeOf<SpecSandboxToHost>();
  });

  it.each<SandboxToHost>([
    { t: "ready" },
    { t: "stdout", runId: "run-1", chunk: "hello\n" },
    { t: "stderr", runId: "run-1", chunk: "oops\n" },
    { t: "run-done", runId: "run-1", exitOk: true, durationMs: 12 },
    { t: "run-done", runId: "run-1", exitOk: false, durationMs: 5000, error: "timeout" },
    { t: "test-done", runId: "run-1", results: [{ testId: "a", passed: false, message: "expected 2" }] },
    { t: "sim-frame", state: { y: 0.5 } },
    { t: "sim-check-done", results: [{ checkId: "landed", passed: true }] },
  ])("accepts $t", (message) => {
    expect(sandboxToHostSchema.parse(message)).toEqual(message);
  });

  it.each<[string, unknown]>([
    ["an unknown t", { t: "kill", runId: "run-1" }],
    ["a missing t", { runId: "run-1", chunk: "x" }],
    ["a missing runId", { t: "stdout", chunk: "x" }],
    ["a non-string chunk", { t: "stdout", runId: "run-1", chunk: 42 }],
    ["a run-done without exitOk", { t: "run-done", runId: "run-1", durationMs: 1 }],
    ["a malformed test result", { t: "test-done", runId: "run-1", results: [{ testId: "a", passed: "yes" }] }],
    ["a string", "ready"],
    ["null", null],
  ])("rejects %s", (_name, message) => {
    expect(sandboxToHostSchema.safeParse(message).success).toBe(false);
  });
});
