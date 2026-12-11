// @ts-check
// The end of the lab sandbox's only script, inlined into lab.html after the runtimes' Worker sources (spec: Platform &
// Stack » Lab runtimes and sandboxing). The script's exact bytes are hashed into the CSP at build time, and it must
// never contain a closing script tag. It runs no lab code itself: every run or test gets a fresh Worker built from the
// runtime's source, and so does every simulation load.
/* global javascriptWorker, pythonWorker, simulationWorker, sqlWorker */

/** @typedef {import("../protocol").HostToSandbox} HostToSandbox */
/** @typedef {import("../protocol").SandboxToHost} SandboxToHost */
/** @typedef {Extract<HostToSandbox, { t: "load" }>} Load */
/** @typedef {Extract<HostToSandbox, { t: "runtime" }>} Runtime */
/** @typedef {Extract<HostToSandbox, { t: "run" | "test" }>} Command */
/** @typedef {Extract<HostToSandbox, { t: "sim-set" | "sim-step" | "sim-check" }>} SimCommand */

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

  // Pyodide needs a module Worker. sql.js is a classic script, put in front of the SQL Worker's own.
  const { url, worker } = spawn(
    source,
    isPython ? { type: "module" } : undefined,
    isSql ? new TextDecoder().decode(bundle?.assets?.["sql-wasm-browser.js"]) : undefined,
  );
  let timer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
  stopRun = () => {
    clearTimeout(timer);
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    URL.revokeObjectURL(url);
    stopRun = () => {};
  };
  /** Hands the code to the Worker. `timeoutMs` and `durationMs` count from here. */
  const execute = () => {
    clearTimeout(timer);
    const startedAt = performance.now();
    const durationMs = () => performance.now() - startedAt;
    timer = setTimeout(() => {
      stopRun();
      send({ t: "run-done", runId, exitOk: false, error: "timeout", durationMs: durationMs() });
    }, command.timeoutMs);
    worker.onerror = null; // from here on an error is the lab code's, not a failure to start
    // Lab code can post from the Worker too, so only these messages and fields pass, always under this run's id.
    worker.onmessage = ({ data }) => {
      if (data?.t === "stdout" || data?.t === "stderr") {
        send({ t: data.t, runId, chunk: data.chunk });
      } else if (data?.t === "run-done") {
        stopRun();
        send({ t: "run-done", runId, exitOk: data.exitOk, error: data.error, durationMs: durationMs() });
      } else if (data?.t === "test-done") {
        stopRun();
        send({ t: "test-done", runId, results: data.results });
      }
    };
    // Posted without a transfer list: the frame keeps its copy of the files for the next run.
    worker.postMessage({ command, files, setup, ...(isSql && { assets: bundle?.assets }) });
  };

  if (!isPython) {
    execute();
    return;
  }
  // Python boots from its files first, under a time limit of its own.
  /** @param {string} [reason] */
  const startFailed = (reason) => {
    stopRun();
    fail(command, `the Python runtime did not start${reason ? `: ${reason}` : ""}`);
  };
  timer = setTimeout(() => {
    startFailed();
  }, PYTHON_START_TIMEOUT_MS);
  worker.onmessage = ({ data }) => {
    if (data?.t === "booted") execute();
    else if (data?.t === "boot-failed") startFailed(String(data.error));
  };
  worker.onerror = (event) => {
    startFailed(event.message);
  };
  worker.postMessage({ t: "boot", assets: bundle?.assets });
}

addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const msg = /** @type {HostToSandbox} */ (event.data);
  if (msg.t === "runtime") {
    bundles.set(msg.runtime, msg);
  } else if (msg.t === "load") {
    loaded = msg;
    if (msg.runtime === "simulation") startSimulation(msg);
    else stopSimulation();
  } else if (msg.t === "run" || msg.t === "test") {
    if (loaded) start(msg, loaded);
  } else {
    simulation?.postMessage(/** @type {SimCommand} */ (msg));
  }
});

send({ t: "ready" });
