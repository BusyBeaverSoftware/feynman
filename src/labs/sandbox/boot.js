// @ts-check
// The end of the lab sandbox's only script, inlined into lab.html after the runtimes' Worker sources (spec: Platform &
// Stack » Lab runtimes and sandboxing). The script's exact bytes are hashed into the CSP at build time, and it must
// never contain a closing script tag. It runs no lab code itself: every run or test gets a fresh Worker built from the
// runtime's source, and so does every simulation load. Python is slow to start, so its next Worker is booted ahead of
// time.
/* global javascriptWorker, pythonWorker, simulationWorker, sqlWorker */

/** @typedef {import("../protocol").HostToSandbox} HostToSandbox */
/** @typedef {import("../protocol").SandboxToHost} SandboxToHost */
/** @typedef {Extract<HostToSandbox, { t: "load" }>} Load */
/** @typedef {Extract<HostToSandbox, { t: "runtime" }>} Runtime */
/** @typedef {Extract<HostToSandbox, { t: "run" | "test" }>} Command */
/** @typedef {Extract<HostToSandbox, { t: "sim-set" | "sim-step" | "sim-check" }>} SimCommand */
/**
 * A Python Worker that has been told to boot. `onSettled` is called when `state` leaves "booting", and again if the
 * Worker fails after that, until its handlers are replaced.
 * @typedef {object} PythonBoot
 * @property {Worker} worker
 * @property {string} url
 * @property {number} spawnedAt
 * @property {"booting" | "booted" | "failed"} state
 * @property {string} [error]
 * @property {() => void} onSettled
 */

/** @type {Partial<Record<Load["runtime"], () => void>>} */
const runtimes = {
  javascript: javascriptWorker,
  typescript: javascriptWorker,
  python: pythonWorker,
  sql: sqlWorker,
};

/** How long Python may take to start. It must equal `RUNTIME_START_ALLOWANCE_MS.python` in host.ts; a test checks. */
const PYTHON_START_TIMEOUT_MS = 15000;

/**
 * The runtime bundles the host has sent this frame.
 * @type {Map<Runtime["runtime"], Runtime>}
 */
const bundles = new Map();
/** @type {Load | undefined} */
let loaded;
/** Ends the current run, if there is one: its timer, its Worker and its Blob URL. */
let stopRun = () => {};
/** The simulation's Worker, which lives from its `load` until the next load, run or test. */
let simulation = /** @type {Worker | undefined} */ (undefined);
/** Ends the simulation, if there is one. */
let stopSimulation = () => {};
/**
 * A Python Worker for the next run or test to take. It has never run lab code.
 * @type {PythonBoot | undefined}
 */
let spare;

/**
 * @param {SandboxToHost} msg
 * @param {Transferable[]} [transfer]
 */
function send(msg, transfer) {
  // The frame's origin is opaque and it cannot read the parent's, so no narrower target is possible.
  parent.postMessage(msg, "*", transfer);
}

/**
 * A fresh Worker running `source`, and the Blob URL to revoke when it ends. `prefix` is a script to run ahead of it.
 * @param {() => void} source
 * @param {WorkerOptions} [options]
 * @param {string} [prefix]
 */
function spawn(source, options, prefix = "") {
  const parts = [prefix, "\n;\n", `(${source.toString()})();`];
  const url = URL.createObjectURL(new Blob(parts, { type: "text/javascript" }));
  return { url, worker: new Worker(url, options) };
}

/**
 * A fresh Python Worker, booting from the bundle's files.
 * @param {Runtime} bundle
 * @returns {PythonBoot}
 */
function bootPython(bundle) {
  // Pyodide needs a module Worker.
  const { url, worker } = spawn(pythonWorker, { type: "module" });
  /** @type {PythonBoot} */
  const python = { worker, url, spawnedAt: performance.now(), state: "booting", onSettled: () => {} };
  /**
   * @param {"booted" | "failed"} state
   * @param {string} [error]
   */
  const settle = (state, error) => {
    python.state = state;
    python.error = error;
    python.onSettled();
  };
  worker.onmessage = ({ data }) => {
    if (data?.t === "booted") settle("booted");
    else if (data?.t === "boot-failed") settle("failed", String(data.error));
  };
  worker.onerror = (event) => {
    settle("failed", event.message);
  };
  worker.postMessage({ t: "boot", assets: bundle.assets });
  return python;
}

/** Boots a spare, unless there is one already or the host has not sent Python's files. */
function spawnSpare() {
  const bundle = bundles.get("python");
  if (spare || !bundle) return;
  const python = bootPython(bundle);
  python.onSettled = () => {
    if (python.state === "failed") dropSpare();
  };
  spare = python;
}

/** Ends the spare, if there is one. */
function dropSpare() {
  if (!spare) return;
  const { worker, url } = spare;
  spare = undefined;
  worker.onmessage = null;
  worker.onerror = null;
  worker.terminate();
  URL.revokeObjectURL(url);
}

/**
 * Answers a command that never reached lab code.
 * @param {Command} command
 * @param {string} message
 */
function fail(command, message) {
  const { runId } = command;
  if (command.t === "run") send({ t: "run-done", runId, exitOk: false, error: message, durationMs: 0 });
  else {
    const results = command.tests.map(({ testId }) => ({ testId, passed: false, message }));
    send({ t: "test-done", runId, results });
  }
}

/** @param {Load} load */
function startSimulation(load) {
  stopRun();
  stopSimulation();
  const { url, worker } = spawn(simulationWorker);
  simulation = worker;
  stopSimulation = () => {
    worker.onmessage = null;
    worker.terminate();
    URL.revokeObjectURL(url);
    simulation = undefined;
    stopSimulation = () => {};
  };
  // As for runs: lab code can post from the Worker, so only these messages and fields pass.
  worker.onmessage = ({ data }) => {
    if (data?.t === "sim-frame") {
      const { state, tick, time } = data;
      const frame = typeof ImageBitmap !== "undefined" && data.frame instanceof ImageBitmap ? data.frame : undefined;
      send({ t: "sim-frame", state, tick, time, frame }, frame ? [frame] : []);
    } else if (data?.t === "sim-check-done") {
      send({ t: "sim-check-done", results: data.results });
    } else if (data?.t === "sim-error") {
      send({ t: "sim-error", phase: data.phase, message: data.message, tick: data.tick });
    }
  };
  worker.postMessage(load);
}

/**
 * @param {Command} command
 * @param {Load} load
 */
function start(command, { runtime, files, setup }) {
  stopRun();
  stopSimulation();
  const { runId } = command;
  const source = Object.hasOwn(runtimes, runtime) ? runtimes[runtime] : undefined;
  if (!source) {
    fail(command, `runtime "${runtime}" is not available`);
    return;
  }
  const isPython = runtime === "python";
  const isSql = runtime === "sql";
  const bundle = bundles.get(runtime);
  if ((isPython || isSql) && !bundle) {
    fail(command, `runtime "${runtime}" is not loaded`);
    return;
  }

  let python = /** @type {PythonBoot | undefined} */ (undefined);
  if (isPython && bundle) {
    python = spare ?? bootPython(bundle);
    spare = undefined;
  }
  // sql.js is a classic script, put in front of the SQL Worker's own.
  const { url, worker } =
    python ?? spawn(source, undefined, isSql ? new TextDecoder().decode(bundle?.assets?.["sql-wasm-browser.js"]) : "");
  let timer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
  stopRun = () => {
    clearTimeout(timer);
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    URL.revokeObjectURL(url);
    stopRun = () => {};
  };
  /** Ends a run that got as far as the lab's code, and gets Python ready for the next one. @param {SandboxToHost} msg */
  const finish = (msg) => {
    stopRun();
    send(msg);
    if (isPython) spawnSpare();
  };
  /** Hands the code to the Worker. `timeoutMs` and `durationMs` count from here. */
  const execute = () => {
    clearTimeout(timer);
    const startedAt = performance.now();
    const durationMs = () => performance.now() - startedAt;
    timer = setTimeout(() => {
      finish({ t: "run-done", runId, exitOk: false, error: "timeout", durationMs: durationMs() });
    }, command.timeoutMs);
    worker.onerror = null; // from here on an error is the lab code's, not a failure to start
    // Lab code can post from the Worker too, so only these messages and fields pass, always under this run's id.
    worker.onmessage = ({ data }) => {
      if (data?.t === "stdout" || data?.t === "stderr") {
        send({ t: data.t, runId, chunk: data.chunk });
      } else if (data?.t === "run-done") {
        finish({ t: "run-done", runId, exitOk: data.exitOk, error: data.error, durationMs: durationMs() });
      } else if (data?.t === "test-done") {
        finish({ t: "test-done", runId, results: data.results });
      }
    };
    // Posted without a transfer list: the frame keeps its copy of the files for the next run.
    worker.postMessage({ command, files, setup, ...(isSql && { assets: bundle?.assets }) });
  };

  if (!python || python.state === "booted") {
    execute();
    return;
  }
  // Python boots from its files first, under a time limit of its own, which a spare has been using since its spawn.
  /** @param {string} [reason] */
  const startFailed = (reason) => {
    stopRun();
    fail(command, `the Python runtime did not start${reason ? `: ${reason}` : ""}`);
  };
  const timeLeft = PYTHON_START_TIMEOUT_MS - (performance.now() - python.spawnedAt);
  timer = setTimeout(
    () => {
      startFailed();
    },
    Math.max(0, timeLeft),
  );
  python.onSettled = () => {
    if (python.state === "booted") execute();
    else startFailed(python.error);
  };
}

addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const msg = /** @type {HostToSandbox} */ (event.data);
  if (msg.t === "runtime") {
    bundles.set(msg.runtime, msg);
    if (msg.runtime === "python") spawnSpare();
  } else if (msg.t === "load") {
    loaded = msg;
    if (msg.runtime !== "python") dropSpare();
    if (msg.runtime === "simulation") startSimulation(msg);
    else stopSimulation();
  } else if (msg.t === "run" || msg.t === "test") {
    if (loaded) start(msg, loaded);
  } else {
    simulation?.postMessage(/** @type {SimCommand} */ (msg));
  }
});

send({ t: "ready" });
