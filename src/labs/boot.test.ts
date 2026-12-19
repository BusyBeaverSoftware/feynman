// @vitest-environment node
// boot.js's handling of the host's messages: the whole inline script, with a fake Worker and parent window.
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
  const blobs: Blob[] = [];
  const url = {
    createObjectURL: (blob: Blob) => `blob:${String(blobs.push(blob) - 1)}`,
    revokeObjectURL: vi.fn(),
  };
  // The added `return` hands the test the script's stored bundles.
  const body = `${readSandboxScript()}\nreturn bundles;`;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the sandbox script is the point
  const script = new Function("parent", "addEventListener", "Worker", "URL", "ImageBitmap", body) as (
    ...globals: unknown[]
  ) => Map<string, unknown>;
  const bundles = script(parent, addEventListener, FakeWorker, url, FakeBitmap);
  parent.postMessage.mockClear(); // the `ready`

  return {
    workers,
    worker: (index: number): FakeWorker => {
      const found = workers[index];
      if (!found) throw new Error(`no Worker ${String(index)}`);
      return found;
    },
    sent: () => parent.postMessage.mock.calls.map(([msg]) => msg),
    parent,
    url,
    blobs,
    bundles,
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

  /** A sandbox that has been sent the runtime, a load and a command. */
  function running(msg: HostToSandbox = run) {
    const sandbox = boot();
    sandbox.send(runtime);
    sandbox.send(load);
    sandbox.send(msg);
    return sandbox;
  }

  it("says the runtime is not loaded when it has no files, without starting a Worker", () => {
    const { workers, send, sent } = boot();
    send(load);
    send(run);
    expect(workers).toEqual([]);
    expect(sent()).toEqual([
      { t: "run-done", runId: "r", exitOk: false, error: 'runtime "python" is not loaded', durationMs: 0 },
    ]);
  });

  it("boots a module Worker from the files, and hands over the code only once it has booted", () => {
    const { workers, worker, sent } = running();
    expect(workers).toHaveLength(1);
    expect(worker(0).options).toEqual({ type: "module" });
    expect(worker(0).received).toEqual([bootMessage]);
    // Nothing the Worker says before `booted` is passed on.
    worker(0).emit({ t: "stdout", chunk: "early" });
    expect(sent()).toEqual([]);

    worker(0).emit({ t: "booted" });
    expect(worker(0).received).toEqual([bootMessage, command]);
  });

  it("starts JavaScript in a classic Worker, with no handshake", () => {
    const { worker, send } = boot();
    send(javascriptLoad);
    send(run);
    expect(worker(0).options).toBeUndefined();
    expect(worker(0).received).toEqual([{ command: run, files: {}, setup: undefined }]);
  });

  it("boots a fresh Worker for every run", () => {
    const { worker, send } = running();
    worker(0).emit({ t: "booted" });
    worker(0).emit({ t: "run-done", exitOk: true });
    expect(worker(0).terminated).toBe(true);

    send(run);
    worker(1).emit({ t: "booted" });
    expect(worker(1).received).toEqual([bootMessage, command]);
    expect(worker(0).received).toEqual([bootMessage, command]);
  });

  it("boots one spare when the runtime arrives", () => {
    const { workers, worker, send, sent } = boot();
    send(runtime);
    send(runtime);
    expect(workers).toHaveLength(1);
    expect(worker(0).options).toEqual({ type: "module" });
    expect(worker(0).received).toEqual([bootMessage]);

    worker(0).emit({ t: "booted" });
    expect(worker(0).received).toEqual([bootMessage]); // no code until a run asks for it
    expect(sent()).toEqual([]);
  });

  it("hands a booted spare the code at once, and counts timeoutMs from then", () => {
    const { workers, worker, send, sent } = boot();
    send(runtime);
    worker(0).emit({ t: "booted" });
    vi.advanceTimersByTime(allowance * 2); // an idle spare has no time limit
    send(load);
    send(run);
    expect(workers).toHaveLength(1);
    expect(worker(0).received).toEqual([bootMessage, command]);

    vi.advanceTimersByTime(1000);
    expect(sent()).toEqual([{ t: "run-done", runId: "r", exitOk: false, error: "timeout", durationMs: 1000 }]);
  });

  it.each<[string, HostToSandbox, (worker: { emit(data: unknown): void }) => void]>([
    [
      "a run",
      run,
      (worker) => {
        worker.emit({ t: "run-done", exitOk: true });
      },
    ],
    [
      "a test",
      test,
      (worker) => {
        worker.emit({ t: "test-done", results: [] });
      },
    ],
    ["a timeout", run, () => vi.advanceTimersByTime(1000)],
  ])("runs in the spare, and boots the next one only when %s ends it", (_name, msg, end) => {
    const { workers, worker } = running(msg);
    worker(0).emit({ t: "booted" });
    expect(workers).toHaveLength(1);

    end(worker(0));
    expect(workers).toHaveLength(2);
    expect(worker(0).terminated).toBe(true);
    expect(worker(1).terminated).toBe(false);
    expect(worker(1).received).toEqual([bootMessage]);
  });

  it.each([
    ["javascript", javascriptLoad],
    ["a simulation", simulationLoad],
  ])("terminates the spare on a load of %s, and boots cold after switching back", (_name, other) => {
    const { workers, worker, send, url } = boot();
    send(runtime);
    send(other);
    expect(worker(0).terminated).toBe(true);
    expect(worker(0).onmessage).toBeNull();
    expect(url.revokeObjectURL).toHaveBeenCalledWith("blob:0");

    const before = workers.length;
    send(load);
    expect(workers).toHaveLength(before); // a Python load boots no spare
    send(run);
    expect(workers).toHaveLength(before + 1);
    expect(worker(before).received).toEqual([bootMessage]);
  });

  it("gives a spare that is still booting only what is left of its start-up time", () => {
    const { workers, worker, send, sent } = boot();
    send(runtime);
    vi.advanceTimersByTime(10000);
    send(load);
    send(run);
    expect(workers).toHaveLength(1);
    vi.advanceTimersByTime(allowance - 10000 - 1);
    expect(sent()).toEqual([]);
    vi.advanceTimersByTime(1);

    expect(sent()).toEqual([{ t: "run-done", runId: "r", exitOk: false, error: notStarted, durationMs: 0 }]);
    expect(worker(0).terminated).toBe(true);
  });

  it.each<[string, (worker: ReturnType<ReturnType<typeof boot>["worker"]>) => void]>([
    [
      "posts `boot-failed`",
      (worker) => {
        worker.emit({ t: "boot-failed", error: "no wasm" });
      },
    ],
    ["throws", (worker) => worker.onerror?.({ message: "no wasm" })],
  ])("discards a spare that %s before a run, and boots a fresh Worker for it", (_name, break_) => {
    const { workers, worker, send, sent, url } = boot();
    send(runtime);
    break_(worker(0));
    expect(worker(0).terminated).toBe(true);
    expect(url.revokeObjectURL).toHaveBeenCalledWith("blob:0");
    expect(workers).toHaveLength(1);
    expect(sent()).toEqual([]);

    send(load);
    send(run);
    expect(workers).toHaveLength(2);
    worker(1).emit({ t: "booted" });
    expect(worker(1).received).toEqual([bootMessage, command]);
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
    const { sent } = running(test);
    vi.advanceTimersByTime(allowance);
    expect(sent()).toEqual([
      { t: "test-done", runId: "r", results: [{ testId: "a", passed: false, message: notStarted }] },
    ]);
  });

  it("takes no start-up failure once the code is running", () => {
    const { worker, sent } = running();
    worker(0).emit({ t: "booted" });
    worker(0).emit({ t: "boot-failed", error: "forged" });
    worker(0).onerror?.({ message: "thrown by the lab" });
    expect(sent()).toEqual([]);
  });
});

describe("boot.js SQL", () => {
  const library = "var initSqlJs = 1;";
  const assets = {
    "sql-wasm-browser.js": new TextEncoder().encode(library).buffer,
    "sql-wasm-browser.wasm": new ArrayBuffer(1),
  };
  const load: HostToSandbox = { t: "load", runtime: "sql", files: { "main.sql": "SELECT 1" }, setup: "SELECT 2" };
  const command = { command: run, files: { "main.sql": "SELECT 1" }, setup: "SELECT 2", assets };

  it("says the runtime is not loaded when it has no files, without starting a Worker", () => {
    const { workers, send, sent } = boot();
    send(load);
    send(run);
    expect(workers).toEqual([]);
    expect(sent()).toEqual([
      { t: "run-done", runId: "r", exitOk: false, error: 'runtime "sql" is not loaded', durationMs: 0 },
    ]);
  });

  it("starts a classic Worker for every run, with sql.js ahead of its source and the files in its message", async () => {
    const { workers, worker, blobs, send } = boot();
    send({ t: "runtime", runtime: "sql", assets });
    send(load);
    send(run);
    worker(0).emit({ t: "run-done", exitOk: true });
    send(run);

    expect(workers).toHaveLength(2);
    expect(blobs).toHaveLength(2);
    for (const blob of blobs)
      await expect(blob.text()).resolves.toMatch(/^var initSqlJs = 1;\n;\n\(function sqlWorker/);
    for (const index of [0, 1]) {
      expect(worker(index).options).toBeUndefined();
      expect(worker(index).received).toEqual([command]);
    }
  });
});

describe("boot.js runtime bundles", () => {
  const bundle: HostToSandbox = { t: "runtime", runtime: "python", source: "code", assets: { a: new ArrayBuffer(1) } };

  it("stores a bundle from the parent under its runtime", () => {
    const { bundles, send } = boot();
    send(bundle);
    expect([...bundles]).toEqual([["python", bundle]]);
  });

  it("ignores a bundle from any other source", () => {
    const { bundles, send } = boot();
    send(bundle, {});
    send(bundle, null);
    expect(bundles.size).toBe(0);
  });

  it("does not forward a bundle to a running simulation", () => {
    const { workers, send } = boot();
    send(simulationLoad);
    send(bundle);
    expect(workers[0]?.terminated).toBe(false);
    expect(workers[0]?.received).toEqual([simulationLoad]);
  });
});
