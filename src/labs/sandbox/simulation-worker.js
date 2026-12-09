// @ts-check
// The simulation-lab runtime (spec: Scope & Budget » Activity: simulation lab), inlined into lab.html ahead of boot.js.
// One Worker is one simulation: `load`, then `sim-set` (the first one calls `init`), `sim-check` and `sim-step`. Like
// boot.js, it must never contain a closing script tag.

// Runs inside the Worker, from its source text, so it cannot use anything declared outside itself.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- boot.js uses it, in the same inline script
function simulationWorker() {
  /** @typedef {import("../protocol").HostToSandbox} HostToSandbox */
  /** @typedef {import("../protocol").SimErrorPhase} Phase */
  /**
   * @typedef {object} Model
   * @property {(params: Record<string, number>) => unknown} init
   * @property {(state: object, params: Record<string, number>, dt: number) => unknown} step
   * @property {(ctx: unknown, state: object, w: number, h: number) => void} draw
   */
  /**
   * @typedef {object} Check
   * @property {string} checkId
   * @property {(state: object, params: Record<string, number>, t: number) => unknown} [holds] unset if it does not compile
   * @property {number} [atTick]
   * @property {string} [error]
   * @property {number} [errorTick]
   */

  const WIDTH = 640;
  const HEIGHT = 400;

  // Held here because the module could reassign `self.postMessage`.
  const post = self.postMessage.bind(self);

  /** @type {Model | undefined} */
  let model;
  let dt = 0;
  /** @type {Record<string, number>} */
  let params = {};
  /** Set once `init` has returned one. @type {object | undefined} */
  let state;
  let tick = 0;
  let failed = false;
  /** @type {Check[]} */
  let checks = [];
  /** @type {OffscreenCanvas | undefined} */
  let canvas;

  /** @param {unknown} thrown */
  const describe = (thrown) => (thrown instanceof Error ? thrown.name + ": " + thrown.message : String(thrown));

  /**
   * @param {Phase} phase
   * @param {string} message
   * @param {number} at
   */
  const fail = (phase, message, at) => {
    failed = true;
    post({ t: "sim-error", phase, message, tick: at });
  };

  /**
   * The state `produce` returns, or undefined after reporting why there is none.
   * @param {"init" | "step"} phase
   * @param {number} at
   * @param {() => unknown} produce
   * @returns {object | undefined}
   */
  const nextState = (phase, at, produce) => {
    let next;
    try {
      next = produce();
    } catch (thrown) {
      fail(phase, describe(thrown), at);
      return undefined;
    }
    if (typeof next === "object" && next !== null) return next;
    fail(phase, `${phase} returned ${next === null ? "null" : typeof next}, not a state object`, at);
    return undefined;
  };

  /**
   * @param {string} source
   * @param {string | undefined} setup
   */
  const load = (source, setup) => {
    try {
      dt = JSON.parse(setup ?? "{}").dt;
      // The extra parameters hide the Worker's messaging from the module. It is a hurdle, not a boundary.
      const compiled = new Function(
        "self",
        "postMessage",
        "globalThis",
        source +
          "\n;return { init: typeof init === 'function' ? init : undefined," +
          " step: typeof step === 'function' ? step : undefined," +
          " draw: typeof draw === 'function' ? draw : undefined };",
      )();
      const missing = ["init", "step", "draw"].filter((name) => !compiled[name]);
      if (missing.length > 0) fail("load", `the module does not define ${missing.join(", ")}`, 0);
      else model = compiled;
    } catch (thrown) {
      fail("load", describe(thrown), 0);
    }
  };

  /** @param {import("../protocol").SimCheck} check @returns {Check} */
  const compile = ({ checkId, check }) => {
    try {
      const holds = /** @type {Check["holds"]} */ (new Function("state", "params", "t", "return (" + check + ");"));
      return { checkId, holds };
    } catch (thrown) {
      return { checkId, error: describe(thrown) };
    }
  };

  /** @param {object} current */
  const evaluate = (current) => {
    for (const check of checks) {
      try {
        if (check.holds?.(current, params, tick * dt)) check.atTick ??= tick;
      } catch (thrown) {
        if (check.error === undefined) Object.assign(check, { error: describe(thrown), errorTick: tick });
      }
    }
  };

  const reportChecks = () => {
    if (checks.length === 0) return;
    const results = checks.map(({ checkId, atTick, error, errorTick }) => ({
      checkId,
      passed: atTick !== undefined,
      atTick,
      error,
      errorTick,
    }));
    post({ t: "sim-check-done", results });
  };

  /** @param {object} current */
  const postFrame = (current) => {
    /** @type {ImageBitmap | undefined} */
    let frame;
    // Without OffscreenCanvas the simulation still runs; it just sends no picture.
    if (typeof OffscreenCanvas !== "undefined") {
      try {
        canvas ??= new OffscreenCanvas(WIDTH, HEIGHT);
        const context = canvas.getContext("2d");
        if (context) {
          model?.draw(context, current, WIDTH, HEIGHT);
          frame = canvas.transferToImageBitmap();
        }
      } catch (thrown) {
        fail("draw", describe(thrown), tick);
        return;
      }
    }
    let copy = null;
    try {
      copy = JSON.parse(JSON.stringify(current));
    } catch {
      // A state with a cycle or a BigInt is still a state; the host just does not get to see it.
    }
    post({ t: "sim-frame", state: copy, tick, time: tick * dt, frame }, { transfer: frame ? [frame] : [] });
  };

  /** @param {number} ticks */
  const advance = (ticks) => {
    for (let i = 0; i < ticks; i += 1) {
      const current = /** @type {object} */ (state);
      const next = nextState("step", tick + 1, () => model?.step(current, params, dt));
      if (!next) {
        reportChecks(); // what held before the failure still counts
        return;
      }
      state = next;
      tick += 1;
      evaluate(next);
    }
    reportChecks();
    postFrame(/** @type {object} */ (state));
  };

  /** @param {MessageEvent<HostToSandbox>} event */
  self.onmessage = ({ data }) => {
    if (failed) return;
    if (data.t === "load") {
      load(data.files["model.js"] ?? "", data.setup);
    } else if (data.t === "sim-set") {
      params = data.params;
      if (!state && model) {
        const { init } = model;
        state = nextState("init", 0, () => init(params));
      }
    } else if (data.t === "sim-check") {
      checks = data.checks.map(compile);
    } else if (data.t === "sim-step" && state) {
      advance(data.ticks);
    }
  };
}
