// The host session and headless runner, end to end through the in-process sandbox and the real Worker source.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RUN_TIMEOUT_MS, type SandboxFactory } from "./host";
import {
  createSimulationSession,
  runSimulationHeadless,
  SIM_STEP_TIMEOUT_MS,
  type SimulationConfig,
} from "./simulation";
import { FakeSandbox, InProcessSimSandbox } from "./testing";

afterEach(() => {
  vi.useRealTimers();
});

/** A counter: `state.n` equals the tick, unless a body is replaced. */
const counter = (overrides: { init?: string; step?: string; draw?: string } = {}) => `
  function init(params) { ${overrides.init ?? "return { n: 0 };"} }
  function step(state, params, dt) { ${overrides.step ?? "return { n: state.n + 1 };"} }
  function draw(ctx, state, w, h) { ${overrides.draw ?? ""} }
`;

const config = (changes: Partial<SimulationConfig> = {}): SimulationConfig => ({
  moduleSource: counter(),
  dt: 0.1,
  params: { k: 1 },
  checks: [{ checkId: "five", check: "state.n >= 5" }],
  ...changes,
});

/** A factory that remembers the sandboxes it made. */
function sandboxes<T extends FakeSandbox>(make: () => T) {
  const made: T[] = [];
  const factory: SandboxFactory = () => {
    const sandbox = make();
    made.push(sandbox);
    return sandbox;
  };
  return { made, factory };
}

const inProcess = (globals?: Record<string, unknown>) => sandboxes(() => new InProcessSimSandbox(globals, 100));
const silent = () => sandboxes(() => new FakeSandbox());

describe("createSimulationSession", () => {
  it("steps the simulation and reports the first tick each check held", async () => {
    const { factory } = inProcess();
    const session = createSimulationSession(factory, config());

    await expect(session.step(3)).resolves.toEqual({ tick: 3, passed: {} });
    await expect(session.step(3)).resolves.toEqual({ tick: 6, passed: { five: 5 } });
    await expect(session.step(3)).resolves.toEqual({ tick: 9, passed: { five: 5 } });
  });

  it("runs overlapping steps in order", async () => {
    const { factory } = inProcess();
    const session = createSimulationSession(factory, config());
    const [first, second] = await Promise.all([session.step(1), session.step(2)]);
    expect([first.tick, second.tick]).toEqual([1, 3]);
  });

  it("sends new params to the running simulation, and keeps them over a reset", async () => {
    const { made, factory } = inProcess();
    const session = createSimulationSession(
      factory,
      config({ checks: [{ checkId: "two", check: "params.k === 2 && t > 0.15" }] }),
    );
    await session.step(2);
    session.setParams({ k: 2 });
    await expect(session.step(1)).resolves.toEqual({ tick: 3, passed: { two: 3 } });

    session.reset();
    await expect(session.step(2)).resolves.toEqual({ tick: 2, passed: { two: 2 } });
    expect(made).toHaveLength(1);
    expect(made[0]?.posted.filter((msg) => msg.t === "load")).toHaveLength(2);
  });

  it("replaces the sandbox when reset interrupts a step", async () => {
    const { made, factory } = silent();
    const session = createSimulationSession(factory, config());
    const step = session.step(1);
    await Promise.resolve();
    session.reset();

    await expect(step).resolves.toEqual({ tick: 0, passed: {} });
    expect(made.map((sandbox) => sandbox.destroyed)).toEqual([true, false]);
  });

  it.each<[string, Parameters<typeof counter>[0], string, number]>([
    ["init throws", { init: 'throw new Error("no start");' }, "Error: no start", 0],
    [
      "step throws",
      { step: 'if (state.n === 2) throw new Error("boom"); return { n: state.n + 1 };' },
      "Error: boom",
      3,
    ],
    ["step returns a number", { step: "return 5;" }, "step returned number, not a state object", 1],
  ])("reports it when %s, on every step until a reset", async (_name, overrides, error, tick) => {
    const { factory } = inProcess();
    const session = createSimulationSession(factory, config({ moduleSource: counter(overrides) }));
    await expect(session.step(10)).resolves.toEqual({ tick, passed: {}, error });
    await expect(session.step(10)).resolves.toEqual({ tick, passed: {}, error });
    session.reset();
    await expect(session.step(10)).resolves.toEqual({ tick, passed: {}, error });
  });

  it("ignores messages that are not part of the protocol", async () => {
    const { made, factory } = silent();
    const session = createSimulationSession(factory, config());
    const step = session.step(1);
    await Promise.resolve(); // steps are queued: this one is now waiting
    made[0]?.emit({ t: "sim-frame", tick: "9" });
    made[0]?.emit({ t: "sim-frame", state: {}, tick: 1, time: 0.1 });
    await expect(step).resolves.toEqual({ tick: 1, passed: {} });
  });

  it("closes a frame that no step is waiting for, and hands over one that is", async () => {
    const close = vi.fn();
    class Bitmap {
      close = close;
    }
    vi.stubGlobal("ImageBitmap", Bitmap);
    const { made, factory } = silent();
    const session = createSimulationSession(factory, config());
    const frame = new Bitmap();
    made[0]?.emit({ t: "sim-frame", state: {}, tick: 0, time: 0, frame });
    expect(close).toHaveBeenCalledTimes(1);

    const step = session.step(1);
    await Promise.resolve();
    made[0]?.emit({ t: "sim-frame", state: {}, tick: 1, time: 0.1, frame });
    await expect(step).resolves.toMatchObject({ frame });
    expect(close).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("destroys a sandbox that does not answer a step in time, and starts a new one on reset", async () => {
    vi.useFakeTimers();
    const { made, factory } = silent();
    const session = createSimulationSession(factory, config());
    const step = session.step(1);
    made[0]?.bootReady();

    await vi.advanceTimersByTimeAsync(SIM_STEP_TIMEOUT_MS - 1);
    expect(made[0]?.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(step).resolves.toEqual({ tick: 0, passed: {}, error: "timeout" });
    expect(made[0]?.destroyed).toBe(true);
    await expect(session.step(1)).resolves.toMatchObject({ error: "timeout" });

    session.setParams({ k: 3 });
    session.reset();
    expect(made).toHaveLength(2);
    made[1]?.bootReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(made[1]?.posted.map((msg) => msg.t)).toEqual(["load", "sim-set", "sim-check"]);
    expect(made[1]?.posted[1]).toEqual({ t: "sim-set", params: { k: 3 } });
  });

  it("reports a sandbox that cannot boot", async () => {
    class Broken extends FakeSandbox {
      override readonly ready = Promise.reject(new Error("no frame"));
    }
    const { factory } = sandboxes(() => new Broken());
    const session = createSimulationSession(factory, config());
    await expect(session.step(1)).resolves.toMatchObject({ error: "Error: no frame" });
  });

  it("destroys its sandbox on dispose, and rejects the steps that are left", async () => {
    const { made, factory } = silent();
    const session = createSimulationSession(factory, config());
    const running = expect(session.step(1)).rejects.toThrow("simulation disposed");
    const queued = expect(session.step(1)).rejects.toThrow("simulation disposed");
    await Promise.resolve();
    session.dispose();
    session.reset();
    session.setParams({ k: 2 });

    await running;
    await queued;
    await expect(session.step(1)).rejects.toThrow("simulation disposed");
    expect(made.map((sandbox) => sandbox.destroyed)).toEqual([true]);
  });
});

describe("runSimulationHeadless", () => {
  const run = (changes: Partial<SimulationConfig>, factory: SandboxFactory) =>
    runSimulationHeadless(factory, config(changes));

  it("runs 300 ticks in one batch and destroys its sandbox", async () => {
    const { made, factory } = inProcess();
    await expect(run({}, factory)).resolves.toEqual({ ok: true });
    expect(made[0]?.posted).toContainEqual({ t: "sim-step", ticks: 300 });
    expect(made[0]?.destroyed).toBe(true);
  });

  it.each<[string, string, object]>([
    ["load", "function init( {", { phase: "load", tick: 0 }],
    ["init", counter({ init: "return null;" }), { phase: "init", tick: 0 }],
    [
      "step",
      counter({ step: 'if (state.n === 149) throw new Error("boom"); return { n: state.n + 1 };' }),
      { phase: "step", message: "Error: boom", tick: 150 },
    ],
  ])("reports a failure in %s", async (_name, moduleSource, expected) => {
    const { made, factory } = inProcess();
    await expect(run({ moduleSource }, factory)).resolves.toMatchObject({ ok: false, ...expected });
    expect(made[0]?.destroyed).toBe(true);
  });

  it("reports a draw failure", async () => {
    class Canvas {
      getContext = () => ({});
    }
    const { factory } = inProcess({ OffscreenCanvas: Canvas });
    const moduleSource = counter({ draw: 'throw new Error("no pen");' });
    await expect(run({ moduleSource }, factory)).resolves.toEqual({
      ok: false,
      phase: "draw",
      message: "Error: no pen",
      tick: 300,
    });
  });

  it("reports a check that throws, with its id and tick", async () => {
    const { factory } = inProcess();
    const checks = [{ checkId: "late", check: "state.n > 200 && missing()" }];
    await expect(run({ checks }, factory)).resolves.toEqual({
      ok: false,
      phase: "check",
      checkId: "late",
      message: "ReferenceError: missing is not defined",
      tick: 201,
    });
  });

  it.each([
    ["a step that never returns", { step: "while (true) {}" }],
    ["an init that never returns", { init: "for (;;) {}" }],
  ])("times out on %s", async (_name, overrides) => {
    vi.useFakeTimers();
    const { made, factory } = inProcess();
    const result = run({ moduleSource: counter(overrides) }, factory);
    await vi.advanceTimersByTimeAsync(DEFAULT_RUN_TIMEOUT_MS);
    await expect(result).resolves.toEqual({ ok: false, phase: "timeout", message: "timeout", tick: 0 });
    expect(made[0]?.destroyed).toBe(true);
  });
});
