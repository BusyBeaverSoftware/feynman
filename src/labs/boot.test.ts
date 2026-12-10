// @vitest-environment node
// boot.js's handling of simulations and of Python: the whole inline script, with a fake Worker and parent window.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSandboxScript } from "../../scripts/vite-plugin-lab-sandbox";
import { RUNTIME_START_ALLOWANCE_MS } from "./host";
import type { HostToSandbox } from "./protocol";

class FakeBitmap {
  readonly width = 640;
}

function boot() {
  const workers: FakeWorker[] = [];
  class FakeWorker {
    readonly received: unknown[] = [];
    terminated = false;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    constructor(
      _url: string,
      readonly options?: WorkerOptions,
    ) {
      workers.push(this);
    }
    /** What the Worker posts to the frame. */
    emit(data: unknown): void {
      this.onmessage?.({ data });
    }
    postMessage(msg: unknown): void {
      this.received.push(msg);
    }
    terminate(): void {
      this.terminated = true;
    }
  }
  const parent = { postMessage: vi.fn<(msg: unknown, target: string, transfer?: unknown[]) => void>() };
  let listener: (event: { source: unknown; data: HostToSandbox }) => void = () => {};
  const addEventListener = (_type: string, added: typeof listener) => {
    listener = added;
  };
  const url = { createObjectURL: () => "blob:x", revokeObjectURL: vi.fn() };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the sandbox script is the point
  const script = new Function("parent", "addEventListener", "Worker", "URL", "ImageBitmap", readSandboxScript()) as (
    ...globals: unknown[]
  ) => void;
  script(parent, addEventListener, FakeWorker, url, FakeBitmap);
  parent.postMessage.mockClear(); // the `ready`

  return {
    workers,
    worker: (index: number): FakeWorker => {
      const found = workers[index];
      if (!found) throw new Error(`no Worker ${String(index)}`);
      return found;
    },
    parent,
    url,
    sent: () => parent.postMessage.mock.calls.map(([msg]) => msg),
    send: (data: HostToSandbox, source: unknown = parent) => {
      listener({ source, data });
    },
  };
}

const simulationLoad: HostToSandbox = { t: "load", runtime: "simulation", files: { "model.js": "" } };
const javascriptLoad: HostToSandbox = { t: "load", runtime: "javascript", files: {} };
const run: HostToSandbox = { t: "run", runId: "r", entry: "main.js", timeoutMs: 1000 };
const step: HostToSandbox = { t: "sim-step", ticks: 1 };

describe("boot.js simulations", () => {
  it("starts a Worker per simulation load and forwards the sim messages to it", () => {
    const { workers, send, url } = boot();
    const set: HostToSandbox = { t: "sim-set", params: { k: 1 } };
    const check: HostToSandbox = { t: "sim-check", checks: [] };
    for (const msg of [simulationLoad, set, check, step]) send(msg);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.received).toEqual([simulationLoad, set, check, step]);

    send(simulationLoad);
    expect(workers[0]?.terminated).toBe(true);
    expect(url.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(workers[1]?.received).toEqual([simulationLoad]);
  });

  it("forwards only the known fields of the simulation's answers", () => {
    const { workers, parent, send } = boot();
    send(simulationLoad);
    const frame = new FakeBitmap();
    const answer = workers[0]?.onmessage;
    answer?.({ data: { t: "sim-frame", state: 1, tick: 2, time: 3, frame, extra: true } });
    answer?.({ data: { t: "sim-frame", state: 1, tick: 2, time: 3, frame: "not a bitmap" } });
    answer?.({ data: { t: "sim-check-done", results: [], extra: true } });
    answer?.({ data: { t: "sim-error", phase: "step", message: "m", tick: 4, extra: true } });
    answer?.({ data: { t: "run-done", runId: "r", exitOk: true } });
    answer?.({ data: null });

    expect(parent.postMessage.mock.calls).toStrictEqual([
      [{ t: "sim-frame", state: 1, tick: 2, time: 3, frame }, "*", [frame]],
      [{ t: "sim-frame", state: 1, tick: 2, time: 3, frame: undefined }, "*", []],
      [{ t: "sim-check-done", results: [] }, "*", undefined],
      [{ t: "sim-error", phase: "step", message: "m", tick: 4 }, "*", undefined],
    ]);
  });

  it.each([
    ["another load", [javascriptLoad]],
    ["a run", [run]],
    ["a test", [{ t: "test", runId: "r", tests: [], timeoutMs: 1000 } satisfies HostToSandbox]],
  ])("stops the simulation on %s", (_name, messages) => {
    const { workers, send } = boot();
    send(simulationLoad);
    for (const msg of messages) send(msg);
    send(step);
    expect(workers[0]?.terminated).toBe(true);
    expect(workers[0]?.onmessage).toBeNull();
    expect(workers[0]?.received).toEqual([simulationLoad]);
  });

  it("stops a run when a simulation loads", () => {
    const { workers, send } = boot();
    send(javascriptLoad);
    send(run);
    send(simulationLoad);
    expect(workers[0]?.terminated).toBe(true);
    expect(workers[1]?.terminated).toBe(false);
  });

  it("ignores sim messages when there is no simulation", () => {
    const { workers, send } = boot();
    send(step);
    expect(workers).toEqual([]);
  });
});

describe("boot.js Python", () => {
  const assets = { "pyodide.asm.wasm": new ArrayBuffer(1) };
  const runtime: HostToSandbox = { t: "runtime", runtime: "python", assets };
  const load: HostToSandbox = { t: "load", runtime: "python", files: { "main.py": "print(1)" } };
  const test: HostToSandbox = {
    t: "test",
    runId: "r",
    tests: [{ testId: "a", kind: "assert", code: "assert True" }],
    timeoutMs: 1000,
  };
  const bootMessage = { t: "boot", assets };
  const command = { command: run, files: { "main.py": "print(1)" }, setup: undefined };
  const allowance = RUNTIME_START_ALLOWANCE_MS.python ?? 0;
  const notStarted = "the Python runtime did not start";

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A sandbox that has been sent the runtime, a load and a run. */
  function running(msg: HostToSandbox = run) {
    const sandbox = boot();
    sandbox.send(runtime);
    sandbox.send(load);
    sandbox.send(msg);
    return sandbox;
  }

  it("keeps the files it is sent and boots one spare module Worker from them", () => {
    const { workers, worker, send } = boot();
    send(runtime);
    send(runtime);
    expect(workers).toHaveLength(1);
    expect(worker(0).options).toEqual({ type: "module" });
    expect(worker(0).received).toEqual([bootMessage]);
  });

  it("ignores files from anyone but the parent", () => {
    const { workers, send, sent } = boot();
    send(runtime, {});
    send(load);
    send(run);
    expect(workers).toEqual([]);
    expect(sent()).toEqual([
      { t: "run-done", runId: "r", exitOk: false, error: 'runtime "python" is not loaded', durationMs: 0 },
    ]);
  });

  it("starts JavaScript in a classic Worker", () => {
    const { worker, send } = boot();
    send(javascriptLoad);
    send(run);
    expect(worker(0).options).toBeUndefined();
  });

  it("hands over the code only once the Worker has booted", () => {
    const { workers, worker, parent } = running();
    expect(workers).toHaveLength(1);
    expect(worker(0).received).toEqual([bootMessage]);
    // Nothing the Worker says before `booted` is passed on.
    worker(0).emit({ t: "stdout", chunk: "early" });
    expect(parent.postMessage).not.toHaveBeenCalled();

    worker(0).emit({ t: "booted" });
    expect(worker(0).received).toEqual([bootMessage, command]);
  });

  it("hands over the code at once to a spare that has booted", () => {
    const { workers, worker, send } = boot();
    send(runtime);
    worker(0).emit({ t: "booted" });
    send(load);
    send(run);
    expect(workers).toHaveLength(1);
    expect(worker(0).received).toEqual([bootMessage, command]);
  });

  it("boots the next spare when a run ends, and never reuses a Worker", () => {
    const { workers, worker, send } = running();
    worker(0).emit({ t: "booted" });
    expect(workers).toHaveLength(1);
    worker(0).emit({ t: "run-done", exitOk: true });
    expect(worker(0).terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(worker(1).received).toEqual([bootMessage]);

    send(run);
    worker(1).emit({ t: "booted" });
    expect(worker(1).received).toEqual([bootMessage, command]);
    expect(workers).toHaveLength(2);
  });

  it.each([
    ["javascript", javascriptLoad],
    ["a simulation", simulationLoad],
  ])("ends the spare when %s loads", (_name, other) => {
    const { worker, send, url } = boot();
    send(runtime);
    send(other);
    expect(worker(0).terminated).toBe(true);
    expect(url.revokeObjectURL).toHaveBeenCalled();
  });

  it("counts timeoutMs and durationMs from `booted`, not from when the Worker started", () => {
    const { worker, sent } = running();
    vi.advanceTimersByTime(3000);
    worker(0).emit({ t: "booted" });
    vi.advanceTimersByTime(999);
    expect(sent()).toEqual([]);
    vi.advanceTimersByTime(1);

    expect(sent()).toEqual([{ t: "run-done", runId: "r", exitOk: false, error: "timeout", durationMs: 1000 }]);
    expect(worker(0).terminated).toBe(true);
  });

  it("gives Python as long to start as the host allows for it, and does not call that a timeout", () => {
    const { worker, sent } = running();
    vi.advanceTimersByTime(allowance - 1);
    expect(sent()).toEqual([]);
    vi.advanceTimersByTime(1);

    expect(sent()).toEqual([{ t: "run-done", runId: "r", exitOk: false, error: notStarted, durationMs: 0 }]);
    expect(worker(0).terminated).toBe(true);
  });

  it("counts a spare's start-up from when it was spawned", () => {
    const { send, sent } = boot();
    send(runtime);
    vi.advanceTimersByTime(allowance - 1000);
    send(load);
    send(run);
    vi.advanceTimersByTime(999);
    expect(sent()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent()).toMatchObject([{ t: "run-done", error: notStarted }]);
  });

  it("reports why Python did not start, from `boot-failed` or from a Worker error", () => {
    const failed = { t: "run-done", runId: "r", exitOk: false, error: `${notStarted}: no wasm`, durationMs: 0 };
    const posted = running();
    posted.worker(0).emit({ t: "boot-failed", error: "no wasm" });
    expect(posted.sent()).toEqual([failed]);

    const threw = running();
    threw.worker(0).onerror?.({ message: "no wasm" });
    expect(threw.sent()).toEqual([failed]);
  });

  it("fails every test when Python does not start", () => {
    const { worker, sent } = running(test);
    worker(0).emit({ t: "boot-failed", error: "no wasm" });
    expect(sent()).toEqual([
      { t: "test-done", runId: "r", results: [{ testId: "a", passed: false, message: `${notStarted}: no wasm` }] },
    ]);
  });

  it("drops a spare that fails, and boots another for the next run", () => {
    const { workers, worker, send, sent } = boot();
    send(runtime);
    worker(0).emit({ t: "boot-failed", error: "no wasm" });
    expect(worker(0).terminated).toBe(true);
    expect(workers).toHaveLength(1);

    send(load);
    send(run);
    expect(workers).toHaveLength(2);
    expect(sent()).toEqual([]);
  });

  it("takes no start-up failure once the code is running, from lab code or from a Worker error", () => {
    const { worker, sent } = running();
    worker(0).emit({ t: "booted" });
    worker(0).emit({ t: "boot-failed", error: "forged" });
    worker(0).onerror?.({ message: "thrown by the lab" });
    expect(sent()).toEqual([]);
  });
});
