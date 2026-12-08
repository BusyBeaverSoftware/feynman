// @vitest-environment node
// The Worker harness: the real worker source, started the way boot.js starts it, against a stubbed `self`. It covers
// neither the CSP nor a real Worker.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostToSandbox, SimCheck } from "./protocol";

interface Posted {
  t: string;
  [field: string]: unknown;
}
interface WorkerSelf {
  postMessage: (msg: Posted, options?: { transfer: unknown[] }) => void;
  onmessage: ((event: { data: HostToSandbox }) => void) | null;
}

const source = readFileSync(path.join(process.cwd(), "src/labs/sandbox/simulation-worker.js"), "utf8");

afterEach(() => {
  vi.unstubAllGlobals();
});

function startWorker() {
  const posted: Posted[] = [];
  const transfers: unknown[][] = [];
  const self: WorkerSelf = {
    postMessage: (msg, options) => {
      posted.push(msg);
      if (options) transfers.push(options.transfer);
    },
    onmessage: null,
  };
  vi.stubGlobal("self", self);
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the worker source is the point
  const start = new Function(`${source}\nnew Function("(" + simulationWorker.toString() + ")();")();`) as () => void;
  start();
  const send = (data: HostToSandbox) => {
    if (!self.onmessage) throw new Error("the worker did not listen");
    self.onmessage({ data });
  };
  return { send, posted, transfers };
}

/** A counter: `state.n` equals the tick. */
const counter = (overrides: { init?: string; step?: string; draw?: string } = {}) => `
  function init(params) { ${overrides.init ?? "return { n: 0 };"} }
  function step(state, params, dt) { ${overrides.step ?? "return { n: state.n + 1 };"} }
  function draw(ctx, state, w, h) { ${overrides.draw ?? ""} }
`;

/** Loads `moduleSource` the way the host does. */
function load(moduleSource: string, checks: SimCheck[] = [], params: Record<string, number> = {}) {
  const worker = startWorker();
  const files = { "model.js": moduleSource };
  worker.send({ t: "load", runtime: "simulation", files, setup: JSON.stringify({ dt: 0.5 }) });
  worker.send({ t: "sim-set", params });
  worker.send({ t: "sim-check", checks });
  return {
    ...worker,
    step: (ticks: number) => {
      worker.send({ t: "sim-step", ticks });
    },
  };
}

const check = (checkId: string, expression: string): SimCheck => ({ checkId, check: expression });
const results = (posted: Posted[]) => posted.filter((msg) => msg.t === "sim-check-done").at(-1)?.results;

describe("a normal run", () => {
  it("posts the checks, then the state, after each batch", () => {
    const sim = load(counter(), [check("five", "state.n >= 5"), check("never", "state.n < 0")]);
    sim.step(3);
    sim.step(4);

    expect(sim.posted).toEqual([
      {
        t: "sim-check-done",
        results: [
          { checkId: "five", passed: false },
          { checkId: "never", passed: false },
        ],
      },
      { t: "sim-frame", state: { n: 3 }, tick: 3, time: 1.5 },
      {
        t: "sim-check-done",
        results: [
          { checkId: "five", passed: true, atTick: 5 },
          { checkId: "never", passed: false },
        ],
      },
      { t: "sim-frame", state: { n: 7 }, tick: 7, time: 3.5 },
    ]);
  });

  it("reports the first tick a check held, even once it no longer does", () => {
    const sim = load(counter(), [check("only", "state.n === 2")]);
    sim.step(10);
    expect(results(sim.posted)).toEqual([{ checkId: "only", passed: true, atTick: 2 }]);
    sim.step(10);
    expect(results(sim.posted)).toEqual([{ checkId: "only", passed: true, atTick: 2 }]);
  });

  it("gives checks the state, the current params and t in seconds", () => {
    const sim = load(counter(), [check("a", "t >= 2 && params.k === 7 && state.n === 4")], { k: 1 });
    sim.send({ t: "sim-set", params: { k: 7 } });
    sim.step(4);
    expect(results(sim.posted)).toEqual([{ checkId: "a", passed: true, atTick: 4 }]);
  });

  it("calls init once, with the params, and step with the later ones and dt", () => {
    const model = counter({
      init: "return { n: 0, start: params.k };",
      step: "return { ...state, n: state.n + 1, k: params.k, dt };",
    });
    const sim = load(model, [], { k: 1 });
    sim.send({ t: "sim-set", params: { k: 2 } });
    sim.step(1);
    expect(sim.posted).toEqual([{ t: "sim-frame", state: { n: 1, start: 1, k: 2, dt: 0.5 }, tick: 1, time: 0.5 }]);
  });

  it("hides self, postMessage and globalThis from the module", () => {
    const sim = load(counter({ step: "return { seen: [typeof self, typeof postMessage, typeof globalThis] };" }));
    sim.step(1);
    expect(sim.posted.at(-1)?.state).toEqual({ seen: ["undefined", "undefined", "undefined"] });
  });

  it("sends a state that is not JSON as null", () => {
    const sim = load(counter({ step: "const next = {}; next.self = next; return next;" }));
    sim.step(2);
    expect(sim.posted).toEqual([{ t: "sim-frame", state: null, tick: 2, time: 1 }]);
  });
});

describe("failures", () => {
  it.each([
    ["a syntax error", "function init( {", /^SyntaxError: /],
    ["a throw at top level", 'throw new Error("early")', /^Error: early$/],
    ["a missing function", "function init() { return {}; }", /^the module does not define step, draw$/],
  ])("reports %s as a load error", (_name, moduleSource, message) => {
    const sim = load(moduleSource);
    sim.step(1);
    expect(sim.posted).toEqual([
      { t: "sim-error", phase: "load", message: expect.stringMatching(message) as string, tick: 0 },
    ]);
  });

  it.each([
    ['throw new Error("no start");', "Error: no start"],
    ["return null;", "init returned null, not a state object"],
    ["return 5;", "init returned number, not a state object"],
  ])("reports an init that does %s, and takes no steps", (init, message) => {
    const sim = load(counter({ init }));
    sim.step(1);
    expect(sim.posted).toEqual([{ t: "sim-error", phase: "init", message, tick: 0 }]);
  });

  it("reports a step that throws at tick 150, after what held before it, and stops", () => {
    const step = 'if (state.n === 149) throw new RangeError("boom"); return { n: state.n + 1 };';
    const sim = load(counter({ step }), [check("ten", "state.n === 10")]);
    sim.step(300);
    sim.step(1);

    expect(sim.posted).toEqual([
      { t: "sim-error", phase: "step", message: "RangeError: boom", tick: 150 },
      { t: "sim-check-done", results: [{ checkId: "ten", passed: true, atTick: 10 }] },
    ]);
  });

  it.each([
    ["null", "null"],
    ["5", "number"],
    ["undefined", "undefined"],
  ])("reports a step that returns %s", (value, type) => {
    const sim = load(counter({ step: `return ${value};` }));
    sim.step(5);
    expect(sim.posted).toEqual([
      { t: "sim-error", phase: "step", message: `step returned ${type}, not a state object`, tick: 1 },
    ]);
  });

  it("reports a check that throws only after tick 200, with the tick of its first throw", () => {
    const sim = load(counter(), [check("late", "state.n > 200 ? missing() : state.n === 3")]);
    sim.step(300);
    expect(results(sim.posted)).toEqual([
      {
        checkId: "late",
        passed: true,
        atTick: 3,
        error: "ReferenceError: missing is not defined",
        errorTick: 201,
      },
    ]);
    expect(sim.posted.at(-1)).toMatchObject({ t: "sim-frame", tick: 300 });
  });

  it("reports a check with a syntax error against that check only", () => {
    const sim = load(counter(), [check("bad", "state.n >"), check("good", "state.n === 1")]);
    sim.step(1);
    expect(results(sim.posted)).toEqual([
      { checkId: "bad", passed: false, error: expect.stringMatching(/^SyntaxError: /) as string },
      { checkId: "good", passed: true, atTick: 1 },
    ]);
  });
});

describe("drawing", () => {
  const bitmap = { bitmap: true };
  const context = {};

  function stubCanvas(getContext: () => object | null = () => context) {
    const sizes: number[][] = [];
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext = getContext;
        transferToImageBitmap = () => bitmap;
        constructor(width: number, height: number) {
          sizes.push([width, height]);
        }
      },
    );
    return sizes;
  }

  it("draws once per batch on one 640×400 canvas, and transfers the bitmap", () => {
    const sizes = stubCanvas();
    const draw = 'if (w !== 640 || h !== 400 || state.n % 5 !== 0) throw new Error("bad draw");';
    const sim = load(counter({ draw }));
    sim.step(5);
    sim.step(5);

    expect(sim.posted.map((msg) => [msg.t, msg.frame])).toEqual([
      ["sim-frame", bitmap],
      ["sim-frame", bitmap],
    ]);
    expect(sim.transfers).toEqual([[bitmap], [bitmap]]);
    expect(sizes).toEqual([[640, 400]]);
  });

  it("reports a draw that throws, and stops", () => {
    stubCanvas();
    const sim = load(counter({ draw: 'throw new TypeError("no pen");' }));
    sim.step(2);
    sim.step(2);
    expect(sim.posted).toEqual([{ t: "sim-error", phase: "draw", message: "TypeError: no pen", tick: 2 }]);
  });

  it("sends no frame when there is no 2d context", () => {
    stubCanvas(() => null);
    const sim = load(counter({ draw: 'throw new Error("not called");' }));
    sim.step(1);
    expect(sim.posted).toEqual([{ t: "sim-frame", state: { n: 1 }, tick: 1, time: 0.5 }]);
    expect(sim.transfers).toEqual([[]]);
  });
});
