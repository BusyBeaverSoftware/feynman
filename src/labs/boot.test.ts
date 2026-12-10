// @vitest-environment node
// boot.js's handling of the host's messages: the whole inline script, with a fake Worker and parent window.
import { describe, expect, it, vi } from "vitest";
import { readSandboxScript } from "../../scripts/vite-plugin-lab-sandbox";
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
    constructor() {
      workers.push(this);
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
  // The added `return` hands the test the script's stored bundles, which nothing reads yet.
  const body = `${readSandboxScript()}\nreturn bundles;`;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the sandbox script is the point
  const script = new Function("parent", "addEventListener", "Worker", "URL", "ImageBitmap", body) as (
    ...globals: unknown[]
  ) => Map<string, unknown>;
  const bundles = script(parent, addEventListener, FakeWorker, url, FakeBitmap);
  parent.postMessage.mockClear(); // the `ready`

  return {
    workers,
    parent,
    url,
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

describe("boot.js runtime bundles", () => {
  const bundle: HostToSandbox = { t: "runtime", runtime: "python", source: "code", assets: { a: new ArrayBuffer(1) } };

  it("stores a bundle from the parent under its runtime", () => {
    const { bundles, workers, send } = boot();
    send(bundle);
    expect([...bundles]).toEqual([["python", bundle]]);
    expect(workers).toEqual([]);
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
