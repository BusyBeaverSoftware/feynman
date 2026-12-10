import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BundleLoader } from "./bundles";
import { createLabRuntimeHost, RUNTIME_START_ALLOWANCE_MS, type LabRunRequest, type LabTestRequest } from "./host";
import { FakeSandbox, stubLabHost } from "./testing";

const runRequest: LabRunRequest = { runtime: "javascript", files: { "main.js": "code" }, entry: "main.js" };
const testRequest: LabTestRequest = {
  runtime: "python",
  files: { "main.py": "code" },
  setup: "setup",
  tests: [
    { testId: "a", kind: "stdout", expectedStdout: "1" },
    { testId: "b", kind: "assert", code: "assert True" },
  ],
};

const noBundle: BundleLoader = () => Promise.resolve(undefined);

function setup(loadBundle: BundleLoader = noBundle) {
  const frames: FakeSandbox[] = [];
  const host = createLabRuntimeHost(() => {
    const frame = new FakeSandbox();
    frames.push(frame);
    return frame;
  }, loadBundle);
  const frame = (index = 0): FakeSandbox => {
    const found = frames[index];
    if (!found) throw new Error(`no frame ${String(index)}`);
    return found;
  };
  return { host, frames, frame };
}

/** Lets the queue and `ready` callbacks run without moving the clock. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

async function boot(frame: FakeSandbox): Promise<void> {
  frame.bootReady();
  await flush();
}

function done(runId: string, extra: object = {}) {
  return { t: "run-done", runId, exitOk: true, durationMs: 7, ...extra };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("run() round trip", () => {
  it("posts load then run once the sandbox is ready, with a new runId per call", async () => {
    const { host, frames, frame } = setup();
    const first = host.run({ ...runRequest, setup: "setup", stdin: "in", timeoutMs: 100 });
    await flush();
    expect(frame().posted).toEqual([]);

    await boot(frame());
    expect(frame().posted).toEqual([
      { t: "load", runtime: "javascript", files: { "main.js": "code" }, setup: "setup" },
      { t: "run", runId: "run-1", entry: "main.js", stdin: "in", timeoutMs: 100 },
    ]);
    frame().emit(done("run-1"));
    await first;

    const second = host.run(runRequest);
    await flush();
    expect(frame().posted[3]).toMatchObject({ t: "run", runId: "run-2" });
    expect(frames).toHaveLength(1);
    frame().emit(done("run-2"));
    await second;
  });

  it("passes output to onOutput in order and resolves with the joined streams", async () => {
    const { host, frame } = setup();
    const onOutput = vi.fn();
    const result = host.run({ ...runRequest, onOutput });
    await flush();
    await boot(frame());

    frame().emit({ t: "stdout", runId: "run-1", chunk: "a" });
    frame().emit({ t: "stderr", runId: "run-1", chunk: "x" });
    frame().emit({ t: "stdout", runId: "run-1", chunk: "b" });
    frame().emit(done("run-1", { exitOk: false, durationMs: 42, error: "boom" }));

    await expect(result).resolves.toEqual({
      stdout: "ab",
      stderr: "x",
      exitOk: false,
      timedOut: false,
      durationMs: 42,
      error: "boom",
    });
    expect(onOutput.mock.calls).toEqual([
      ["stdout", "a"],
      ["stderr", "x"],
      ["stdout", "b"],
    ]);
  });
});

describe("ignored messages", () => {
  it("drops another runId and anything the schema rejects", async () => {
    const { host, frame } = setup();
    const onOutput = vi.fn();
    const result = host.run({ ...runRequest, onOutput });
    await flush();
    await boot(frame());

    frame().emit({ t: "stdout", runId: "run-99", chunk: "other" });
    frame().emit(done("run-99"));
    frame().emit({ t: "stdout", runId: "run-1", chunk: 5 });
    frame().emit({ t: "run-done", runId: "run-1" });
    frame().emit("junk");
    frame().emit(done("run-1"));

    await expect(result).resolves.toMatchObject({ stdout: "", stderr: "", exitOk: true, durationMs: 7 });
    expect(onOutput).not.toHaveBeenCalled();
  });

  it("drops late output from a killed run", async () => {
    const { host, frame } = setup();
    const onOutput = vi.fn();
    const killed = host.run({ ...runRequest, timeoutMs: 100, onOutput });
    await flush();
    await boot(frame());
    await vi.advanceTimersByTimeAsync(350);
    await killed;

    const next = host.run({ ...runRequest, onOutput });
    await flush();
    await boot(frame(1));
    frame(0).emit({ t: "stdout", runId: "run-1", chunk: "late" });
    frame(1).emit({ t: "stdout", runId: "run-1", chunk: "late" });
    frame(1).emit(done("run-2"));

    await expect(next).resolves.toMatchObject({ stdout: "" });
    expect(onOutput).not.toHaveBeenCalled();
  });
});

describe("backstop timeout", () => {
  it("resolves as timed out at timeoutMs + 250, destroys the frame and uses a new one next", async () => {
    const { host, frames, frame } = setup();
    const settled = vi.fn();
    const result = host.run({ ...runRequest, timeoutMs: 1000 });
    void result.then(settled);
    await flush();
    await boot(frame());
    frame().emit({ t: "stdout", runId: "run-1", chunk: "partial" });

    await vi.advanceTimersByTimeAsync(1249);
    expect(settled).not.toHaveBeenCalled();
    expect(frame().destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(settled).toHaveBeenCalledWith({
      stdout: "partial",
      stderr: "",
      exitOk: false,
      timedOut: true,
      durationMs: 1250,
      error: "timeout",
    });
    expect(frame().destroyed).toBe(true);

    const next = host.run(runRequest);
    await flush();
    expect(frames).toHaveLength(2);
    await boot(frame(1));
    frame(1).emit(done("run-2"));
    await expect(next).resolves.toMatchObject({ timedOut: false });
  });

  it("covers a sandbox that never boots, and posts nothing to it afterwards", async () => {
    const { host, frame } = setup();
    const result = host.run({ ...runRequest, timeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(350);

    await expect(result).resolves.toMatchObject({ timedOut: true, error: "timeout" });
    expect(frame().destroyed).toBe(true);
    await boot(frame());
    expect(frame().posted).toEqual([]);
  });
});

describe("timeout reported by the sandbox", () => {
  it("resolves as timed out and keeps the frame", async () => {
    const { host, frames, frame } = setup();
    const result = host.run(runRequest);
    await flush();
    await boot(frame());
    frame().emit(done("run-1", { exitOk: false, error: "timeout" }));

    await expect(result).resolves.toMatchObject({ timedOut: true, exitOk: false, error: "timeout" });
    expect(frame().destroyed).toBe(false);

    const next = host.run(runRequest);
    await flush();
    expect(frames).toHaveLength(1);
    frame().emit(done("run-2"));
    await next;
  });
});

describe("default timeouts", () => {
  it.each([
    ["run", 5000],
    ["test", 10000],
  ] as const)("%s() defaults to %i ms", async (method, timeoutMs) => {
    const { host, frame } = setup();
    const settled = vi.fn();
    const result: Promise<{ timedOut: boolean }> =
      method === "run" ? host.run(runRequest) : host.test({ ...testRequest, runtime: "javascript" });
    void result.then(settled);
    await flush();
    await boot(frame());
    expect(frame().posted[1]).toMatchObject({ t: method, timeoutMs });

    await vi.advanceTimersByTimeAsync(timeoutMs + 249);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalled();
  });
});

describe("test()", () => {
  it("posts load then test and resolves with the test-done results", async () => {
    const { host, frame } = setup();
    const result = host.test(testRequest);
    await flush();
    await boot(frame());
    expect(frame().posted).toEqual([
      { t: "load", runtime: "python", files: { "main.py": "code" }, setup: "setup" },
      { t: "test", runId: "run-1", tests: testRequest.tests, timeoutMs: 10000 },
    ]);

    const results = [
      { testId: "a", passed: true },
      { testId: "b", passed: false, message: "nope" },
    ];
    frame().emit({ t: "test-done", runId: "run-99", results: [] });
    frame().emit({ t: "test-done", runId: "run-1", results });

    await expect(result).resolves.toEqual({ results, timedOut: false });
  });

  it("reports every test as failed on timeout", async () => {
    const { host, frame } = setup();
    const result = host.test({ ...testRequest, runtime: "javascript", timeoutMs: 100 });
    await flush();
    await boot(frame());
    await vi.advanceTimersByTimeAsync(350);

    await expect(result).resolves.toEqual({
      results: [
        { testId: "a", passed: false, message: "timed out" },
        { testId: "b", passed: false, message: "timed out" },
      ],
      timedOut: true,
    });
    expect(frame().destroyed).toBe(true);
  });
});

describe("a test timeout reported by the sandbox", () => {
  it("fails every test at once and keeps the frame", async () => {
    const { host, frame } = setup();
    const result = host.test(testRequest);
    await flush();
    await boot(frame());
    frame().emit(done("run-1", { exitOk: false, error: "timeout" }));

    await expect(result).resolves.toEqual({
      results: [
        { testId: "a", passed: false, message: "timed out" },
        { testId: "b", passed: false, message: "timed out" },
      ],
      timedOut: true,
    });
    expect(frame().destroyed).toBe(false);
  });
});

describe("overlapping calls", () => {
  it("posts the second load only after the first call resolves", async () => {
    const { host, frame } = setup();
    const first = host.run(runRequest);
    const second = host.test(testRequest);
    await flush();
    await boot(frame());
    expect(frame().posted.map((msg) => msg.t)).toEqual(["load", "run"]);

    // The second call's clock has not started while it waits.
    await vi.advanceTimersByTimeAsync(5000);
    expect(frame().posted).toHaveLength(2);
    frame().emit(done("run-1"));
    await first;
    await flush();

    expect(frame().posted.map((msg) => msg.t)).toEqual(["load", "run", "load", "test"]);
    frame().emit({ t: "test-done", runId: "run-2", results: [] });
    await expect(second).resolves.toEqual({ results: [], timedOut: false });
  });

  it("moves on to the next call after a failed one", async () => {
    const failure = new Error("sandbox failed to load");
    const good = new FakeSandbox();
    const bad = new FakeSandbox();
    Object.defineProperty(bad, "ready", { get: () => Promise.reject(failure) });
    const frames = [bad, good];
    const host = createLabRuntimeHost(() => frames.shift() ?? good);

    const first = expect(host.run(runRequest)).rejects.toBe(failure);
    const second = host.run(runRequest);
    await flush();
    await first;
    expect(bad.destroyed).toBe(true);

    await boot(good);
    good.emit(done("run-2"));
    await expect(second).resolves.toMatchObject({ exitOk: true });
  });
});

describe("dispose()", () => {
  it("destroys the frame and rejects running, queued and later calls", async () => {
    const { host, frames, frame } = setup();
    const running = expect(host.run(runRequest)).rejects.toThrow("lab host disposed");
    const queued = expect(host.test(testRequest)).rejects.toThrow("lab host disposed");
    await flush();
    await boot(frame());

    host.dispose();
    await running;
    await queued;
    expect(frame().destroyed).toBe(true);
    await expect(host.run(runRequest)).rejects.toThrow("lab host disposed");

    await vi.advanceTimersByTimeAsync(20000);
    expect(frames).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("TypeScript", () => {
  const typed: LabRunRequest = {
    runtime: "typescript",
    files: { "main.ts": "const n: number = 2;" },
    entry: "main.ts",
  };
  const broken: LabRunRequest = { ...typed, files: { "main.ts": "const = ;" } };
  const parseError = expect.stringMatching(/^main\.ts: .*Unexpected token/) as string;

  /** `typed` calls load sucrase, which takes real time. */
  async function posted(frame: () => FakeSandbox, count: number): Promise<void> {
    await vi.waitFor(() => {
      expect(frame().posted).toHaveLength(count);
    });
  }

  beforeEach(() => {
    vi.useRealTimers();
  });

  it("sends transpiled files and tests, still as runtime typescript", async () => {
    const { host, frame } = setup();
    const result = host.test({
      runtime: "typescript",
      files: typed.files,
      tests: [{ testId: "a", kind: "assert", code: "const m: number = n;" }],
    });
    await vi.waitFor(() => {
      frame().bootReady();
    });
    await posted(frame, 2);

    expect(frame().posted).toMatchObject([
      { t: "load", runtime: "typescript", files: { "main.ts": "const n = 2;" } },
      { t: "test", tests: [{ testId: "a", kind: "assert", code: "const m = n;" }] },
    ]);
    frame().emit({ t: "test-done", runId: "run-1", results: [] });
    await result;
  });

  it("reports a syntax error from run() without contacting the sandbox", async () => {
    const { host, frames } = setup();
    const onOutput = vi.fn();
    const result = await host.run({ ...broken, onOutput });

    expect(result).toEqual({
      stdout: "",
      stderr: `${result.error ?? ""}\n`,
      exitOk: false,
      timedOut: false,
      durationMs: 0,
      error: parseError,
    });
    expect(onOutput.mock.calls).toEqual([["stderr", result.stderr]]);
    expect(frames).toEqual([]);
  });

  it("fails every test with a syntax error, without contacting the sandbox", async () => {
    const { host, frames } = setup();
    const tests = testRequest.tests;

    await expect(host.test({ runtime: "typescript", files: broken.files, tests })).resolves.toEqual({
      results: [
        { testId: "a", passed: false, message: parseError },
        { testId: "b", passed: false, message: parseError },
      ],
      timedOut: false,
    });
    expect(frames).toEqual([]);
  });

  it("keeps its place ahead of a later call", async () => {
    const { host, frame } = setup();
    const first = host.run(typed);
    const second = host.run(runRequest);
    await vi.waitFor(() => {
      frame().bootReady();
    });
    await posted(frame, 2);
    expect(frame().posted[0]).toMatchObject({ runtime: "typescript" });

    frame().emit(done("run-1"));
    await first;
    await posted(frame, 4);
    expect(frame().posted[2]).toMatchObject({ runtime: "javascript" });
    frame().emit(done("run-2"));
    await second;
  });

  it("creates no sandbox when disposed while transpiling", async () => {
    const { host, frames } = setup();
    const result = expect(host.run(typed)).rejects.toThrow("lab host disposed");
    await Promise.resolve(); // the queued job has started
    host.dispose();
    await result;
    await vi.dynamicImportSettled();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(frames).toEqual([]);
  });
});

describe("runtime files", () => {
  const bundle = { assets: { "pyodide.asm.wasm": new ArrayBuffer(4) } };
  const loadPython: BundleLoader = (runtime) => Promise.resolve(runtime === "python" ? bundle : undefined);
  const pythonRun: LabRunRequest = { runtime: "python", files: { "main.py": "code" }, entry: "main.py" };
  const types = (frame: FakeSandbox) => frame.posted.map((msg) => msg.t);

  it("posts them before the first load, and not again", async () => {
    const { host, frame } = setup(loadPython);
    const first = host.run(pythonRun);
    await flush();
    await boot(frame());
    expect(types(frame())).toEqual(["runtime", "load", "run"]);
    expect(frame().posted[0]).toEqual({ t: "runtime", runtime: "python", ...bundle });
    frame().emit(done("run-1"));
    await first;

    const second = host.run(pythonRun);
    await flush();
    expect(types(frame())).toEqual(["runtime", "load", "run", "load", "run"]);
    frame().emit(done("run-2"));
    await second;
  });

  it("posts them again to the frame that replaces one that timed out", async () => {
    const { host, frame } = setup(loadPython);
    const killed = host.run({ ...pythonRun, timeoutMs: 100 });
    await flush();
    await boot(frame());
    await vi.advanceTimersByTimeAsync(100 + 15000 + 250);
    await killed;

    const next = host.run(pythonRun);
    await flush();
    await boot(frame(1));
    expect(types(frame(1))).toEqual(["runtime", "load", "run"]);
    frame(1).emit(done("run-2"));
    await next;
  });

  it("posts nothing extra for a runtime without files", async () => {
    const { host, frame } = setup(loadPython);
    const result = host.run(runRequest);
    await flush();
    await boot(frame());
    expect(types(frame())).toEqual(["load", "run"]);
    frame().emit(done("run-1"));
    await result;
  });

  it("passes the entry of a test call to the sandbox", async () => {
    const { host, frame } = setup(loadPython);
    const result = host.test({ ...testRequest, entry: "main.py" });
    await flush();
    await boot(frame());
    expect(frame().posted[2]).toMatchObject({ t: "test", entry: "main.py" });
    frame().emit({ t: "test-done", runId: "run-1", results: [] });
    await result;
  });

  it("reports files that cannot be loaded, without a sandbox", async () => {
    const { host, frames } = setup(() => Promise.reject(new Error("HTTP 404")));
    const onOutput = vi.fn();
    const error = "could not load the python runtime: HTTP 404";

    await expect(host.run({ ...pythonRun, onOutput })).resolves.toMatchObject({
      exitOk: false,
      timedOut: false,
      stderr: `${error}\n`,
      error,
    });
    expect(onOutput.mock.calls).toEqual([["stderr", `${error}\n`]]);
    await expect(host.test(testRequest)).resolves.toMatchObject({
      results: [
        { testId: "a", passed: false, message: error },
        { testId: "b", passed: false, message: error },
      ],
    });
    expect(frames).toEqual([]);
  });

  it.each([
    ["python", 15000],
    ["javascript", 0],
  ] as const)("gives %s %i ms to start on top of timeoutMs", async (runtime, allowance) => {
    expect(RUNTIME_START_ALLOWANCE_MS[runtime] ?? 0).toBe(allowance);
    const { host, frame } = setup(loadPython);
    const settled = vi.fn();
    void host.run({ ...pythonRun, runtime, timeoutMs: 1000 }).then(settled);
    await flush();
    await boot(frame());

    await vi.advanceTimersByTimeAsync(1000 + allowance + 249);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ timedOut: true }));
  });
});

describe("prepare()", () => {
  const bundle = { assets: {} };
  const loadPython: BundleLoader = () => Promise.resolve(bundle);
  const pythonRun: LabRunRequest = { runtime: "python", files: { "main.py": "code" }, entry: "main.py" };

  it("posts the files without running anything, and the next run does not post them again", async () => {
    const { host, frames, frame } = setup(loadPython);
    const prepared = host.prepare("python");
    await flush();
    await boot(frame());
    await prepared;
    expect(frame().posted).toEqual([{ t: "runtime", runtime: "python", ...bundle }]);

    const result = host.run(pythonRun);
    await flush();
    expect(frame().posted.map((msg) => msg.t)).toEqual(["runtime", "load", "run"]);
    expect(frames).toHaveLength(1);
    frame().emit(done("run-1"));
    await result;
  });

  it("creates no sandbox for a runtime without files", async () => {
    const { host, frames } = setup();
    await host.prepare("javascript");
    expect(frames).toEqual([]);
  });

  it("resolves when the files cannot be loaded", async () => {
    const { host, frames } = setup(() => Promise.reject(new Error("offline")));
    await expect(host.prepare("python")).resolves.toBeUndefined();
    expect(frames).toEqual([]);
  });

  it("gives up on a sandbox that never boots, so later calls still run", async () => {
    const { host, frame } = setup(loadPython);
    const prepared = host.prepare("python");
    await vi.advanceTimersByTimeAsync(5000);
    await prepared;
    expect(frame().destroyed).toBe(true);

    const result = host.run(pythonRun);
    await flush();
    await boot(frame(1));
    expect(frame(1).posted.map((msg) => msg.t)).toEqual(["runtime", "load", "run"]);
    frame(1).emit(done("run-1"));
    await result;
  });

  it("resolves, and leaves no timer, when the host is disposed", async () => {
    const { host, frame } = setup(loadPython);
    const prepared = host.prepare("python");
    await flush();
    host.dispose();
    await prepared;
    expect(frame().destroyed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("stubLabHost", () => {
  it("rejects every call", async () => {
    await expect(stubLabHost.run(runRequest)).rejects.toThrow("no lab host in this test");
    await expect(stubLabHost.test(testRequest)).rejects.toThrow("no lab host in this test");
  });
});
