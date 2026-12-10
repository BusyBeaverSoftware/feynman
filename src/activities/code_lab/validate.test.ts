// Runtime validation against a scripted sandbox: no lab runtime runs here.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TEST_TIMEOUT_MS, KILL_GRACE_MS } from "../../labs/host";
import type { HostToSandbox } from "../../labs/protocol";
import { FakeSandbox } from "../../labs/testing";
import validFixture from "./fixtures/code_lab.json";
import { codeLabContentSchema } from "./schema";
import { runtimeValidateCodeLab } from "./validate";

const content = codeLabContentSchema.parse(validFixture);
const keys = content.tests.map(({ key }) => key);

type Load = Extract<HostToSandbox, { t: "load" }>;
type Results = { testId: string; passed: boolean; message?: string }[];
/** What the sandbox answers for the loaded files; `undefined` means it never answers. */
type Script = (files: Record<string, string>) => Results | undefined;

class ScriptedSandbox extends FakeSandbox {
  private loaded: Load | undefined;

  constructor(private readonly script: Script) {
    super();
    this.bootReady();
  }

  override post(msg: HostToSandbox): void {
    super.post(msg);
    if (msg.t === "load") this.loaded = msg;
    if (msg.t !== "test" || !this.loaded) return;
    const results = this.script(this.loaded.files);
    if (results) this.emit({ t: "test-done", runId: msg.runId, results });
  }
}

const isReference = (files: Record<string, string>) => files["solution.js"] === content.referenceSolution[0]?.content;
const all = (passed: boolean): Results => keys.map((testId) => ({ testId, passed }));
/** A sound lab: the reference passes every test and the starter none. */
const sound: Script = (files) => all(isReference(files));

function setup(script: Script) {
  const sandboxes: ScriptedSandbox[] = [];
  const createSandbox = () => {
    const sandbox = new ScriptedSandbox(script);
    sandboxes.push(sandbox);
    return sandbox;
  };
  const posted = () => sandboxes.flatMap((sandbox) => sandbox.posted);
  const disposed = () => sandboxes.length > 0 && sandboxes.every((sandbox) => sandbox.destroyed);
  return { run: () => runtimeValidateCodeLab(content, { createSandbox }), sandboxes, posted, disposed };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("runtimeValidateCodeLab", () => {
  it("accepts a lab whose reference passes and starter fails", async () => {
    const { run, disposed } = setup(sound);
    await expect(run()).resolves.toEqual([]);
    expect(disposed()).toBe(true);
  });

  it("tests the reference and then the starter files, in one sandbox", async () => {
    const { run, sandboxes, posted } = setup(sound);
    await run();
    const [main, solution] = content.files;
    const load = (code: string | undefined) => ({
      t: "load",
      runtime: "javascript",
      files: { "main.js": main?.content, "solution.js": code },
      setup: undefined,
    });
    const test = {
      t: "test",
      entry: "main.js",
      timeoutMs: DEFAULT_TEST_TIMEOUT_MS,
      tests: content.tests.map(({ key, kind, stdin, expectedStdout, code }) => ({
        testId: key,
        kind,
        stdin,
        expectedStdout,
        code,
      })),
    };
    expect(sandboxes).toHaveLength(1);
    expect(posted()).toMatchObject([load(content.referenceSolution[0]?.content), test, load(solution?.content), test]);
  });

  it("accepts a starter that fails just one test", async () => {
    const { run } = setup((files) => all(true).map((r, i) => ({ ...r, passed: isReference(files) || i > 0 })));
    await expect(run()).resolves.toEqual([]);
  });

  it("names each test the reference fails, with the sandbox's message", async () => {
    const { run, disposed } = setup((files) => {
      if (!isReference(files)) return all(false);
      return [
        { testId: "mixed", passed: false, message: "Error: should be 6" },
        { testId: "empty", passed: true },
        { testId: "from-input", passed: false, message: "stdout did not match" },
      ];
    });
    await expect(run()).resolves.toEqual([
      {
        path: "referenceSolution",
        message: 'The reference solution fails test "mixed" (Adds only the even numbers): Error: should be 6',
      },
      {
        path: "referenceSolution",
        message: 'The reference solution fails test "from-input" (Sums numbers read from input): stdout did not match',
      },
    ]);
    expect(disposed()).toBe(true);
  });

  it("counts a test the sandbox did not report as failed", async () => {
    const { run } = setup((files) => (isReference(files) ? all(true).slice(1) : all(false)));
    await expect(run()).resolves.toEqual([
      {
        path: "referenceSolution",
        message: 'The reference solution fails test "mixed" (Adds only the even numbers): no result',
      },
    ]);
  });

  it("rejects a starter that passes every test", async () => {
    const { run, disposed } = setup(() => all(true));
    await expect(run()).resolves.toEqual([
      { path: "files", message: "The starter files pass every test; at least one must fail." },
    ]);
    expect(disposed()).toBe(true);
  });

  it.each<[string, Script, { path: string; message: string }]>([
    [
      "reference solution",
      (files) => (isReference(files) ? undefined : all(false)),
      { path: "referenceSolution", message: "The reference solution timed out after 10000 ms." },
    ],
    [
      "starter files",
      (files) => (isReference(files) ? all(true) : undefined),
      { path: "files", message: "The starter files timed out after 10000 ms." },
    ],
  ])("reports that the %s timed out", async (_name, script, issue) => {
    vi.useFakeTimers();
    const { run, disposed } = setup(script);
    const result = run();
    await vi.advanceTimersByTimeAsync(DEFAULT_TEST_TIMEOUT_MS + KILL_GRACE_MS);
    await expect(result).resolves.toEqual([issue]);
    expect(disposed()).toBe(true);
  });

  it("disposes the host when the sandbox cannot be used", async () => {
    const sandbox = new ScriptedSandbox(sound);
    sandbox.post = () => {
      throw new Error("frame gone");
    };
    await expect(runtimeValidateCodeLab(content, { createSandbox: () => sandbox })).rejects.toThrow("frame gone");
    expect(sandbox.destroyed).toBe(true);
  });
});
