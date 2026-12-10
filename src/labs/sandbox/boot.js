// @ts-check
// The end of the lab sandbox's only script, inlined into lab.html after the runtimes' Worker sources (spec: Platform &
// Stack » Lab runtimes and sandboxing). The script's exact bytes are hashed into the CSP at build time, and it must
// never contain a closing script tag. It runs no lab code itself: every run or test gets a fresh Worker built from the
// runtime's source, and so does every simulation load.
/* global javascriptWorker, pythonWorker, simulationWorker */

/** @typedef {import("../protocol").HostToSandbox} HostToSandbox */
/** @typedef {import("../protocol").SandboxToHost} SandboxToHost */
/** @typedef {Extract<HostToSandbox, { t: "runtime" }>} Runtime */
/** @typedef {Extract<HostToSandbox, { t: "load" }>} Load */
/** @typedef {Extract<HostToSandbox, { t: "run" | "test" }>} Command */
/** @typedef {Extract<HostToSandbox, { t: "sim-set" | "sim-step" | "sim-check" }>} SimCommand */

/** @type {Partial<Record<Load["runtime"], () => void>>} */
const runtimes = { javascript: javascriptWorker, typescript: javascriptWorker, python: pythonWorker };

/** How long Python may take to start. It must equal `RUNTIME_START_ALLOWANCE_MS.python` in host.ts; a test checks. */
const PYTHON_START_TIMEOUT_MS = 15000;

/** What the host has posted for each runtime that needs files. */
const bundles = /** @type {Map<Load["runtime"], Runtime>} */ (new Map());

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
 * A fresh Worker running `source`, and how to end it: its Blob URL is revoked with it.
 * @param {() => void} source
 * @param {WorkerOptions} [options]
 */
function spawn(source, options) {
  const url = URL.createObjectURL(new Blob([`(${source.toString()})();`], { type: "text/javascript" }));
  const worker = new Worker(url, options);
  const end = () => {
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    URL.revokeObjectURL(url);
  };
  return { worker, end };
}

/**
 * A Python Worker that is booting, or has booted, and has run no lab code. `settled` is called once it has booted or
 * failed to.
 * @typedef {ReturnType<typeof spawn> & { deadline: number, booted: boolean, error?: string, settled: () => void }}
 *   Python
 */

/**
 * Booted ahead of the next Python run or test, so that it does not wait the two seconds Python takes to start.
 * @type {Python | undefined}
 */
let spare;

/** @param {Runtime["assets"]} assets */
function bootPython(assets) {
  /** @type {Python} */
  const python = {
    ...spawn(pythonWorker, { type: "module" }),
    deadline: performance.now() + PYTHON_START_TIMEOUT_MS,
    booted: false,
    settled: () => {},
  };
  /** @param {string} [error] */
  const settle = (error) => {
    python.booted = error === undefined;
    python.error = error;
    // A spare that failed is of no use; the next call boots another, and reports it if that fails too.
    if (error !== undefined && spare === python) dropSpare();
    else python.settled();
  };
  python.worker.onmessage = ({ data }) => {
    if (data?.t === "booted") settle();
    else if (data?.t === "boot-failed") settle(String(data.error));
  };
  python.worker.onerror = (event) => {
    settle(event.message);
  };
  python.worker.postMessage({ t: "boot", assets });
  return python;
}

function prepareSpare() {
  const bundle = bundles.get("python");
  if (bundle) spare ??= bootPython(bundle.assets);
}

function dropSpare() {
  spare?.end();
  spare = undefined;
}

/** @param {Load} load */
function startSimulation(load) {
  stopRun();
  stopSimulation();
  const { worker, end } = spawn(simulationWorker);
  simulation = worker;
  stopSimulation = () => {
    end();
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
 * Answers a command that got no result from lab code.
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
  const bundle = bundles.get(runtime);
  if (isPython && !bundle) {
    fail(command, `runtime "${runtime}" is not loaded`);
    return;
  }

  let python = /** @type {Python | undefined} */ (undefined);
  if (isPython) {
    python = spare ?? bootPython(bundle?.assets);
    spare = undefined;
  }
  const { worker, end } = python ?? spawn(source);
  let timer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
  stopRun = () => {
    clearTimeout(timer);
    end();
    stopRun = () => {};
  };
  /** Ends this run with its answer, and gets the next Python Worker booting. @param {() => void} answer */
  const finish = (answer) => {
    stopRun();
    answer();
    if (isPython) prepareSpare();
  };
  /** Hands the code to the Worker. `timeoutMs` and `durationMs` count from here. */
  const execute = () => {
    clearTimeout(timer);
    const startedAt = performance.now();
    const durationMs = () => performance.now() - startedAt;
    timer = setTimeout(() => {
      finish(() => {
        send({ t: "run-done", runId, exitOk: false, error: "timeout", durationMs: durationMs() });
      });
    }, command.timeoutMs);
    worker.onerror = null; // from here on an error is the lab code's, not a failure to start
    // Lab code can post from the Worker too, so only these messages and fields pass, always under this run's id.
    worker.onmessage = ({ data }) => {
      if (data?.t === "stdout" || data?.t === "stderr") {
        send({ t: data.t, runId, chunk: data.chunk });
      } else if (data?.t === "run-done") {
        finish(() => {
          send({ t: "run-done", runId, exitOk: data.exitOk, error: data.error, durationMs: durationMs() });
        });
      } else if (data?.t === "test-done") {
        finish(() => {
          send({ t: "test-done", runId, results: data.results });
        });
      }
    };
    worker.postMessage({ command, files, setup });
  };

  if (!python) {
    execute();
    return;
  }
  /** @param {string} [reason] */
  const startFailed = (reason) => {
    finish(() => {
      fail(command, `the Python runtime did not start${reason ? `: ${reason}` : ""}`);
    });
  };
  if (python.booted) {
    execute();
    return;
  }
  const booting = python;
  timer = setTimeout(startFailed, booting.deadline - performance.now());
  booting.settled = () => {
    if (booting.booted) execute();
    else startFailed(booting.error);
  };
}

addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const msg = /** @type {HostToSandbox} */ (event.data);
  if (msg.t === "runtime") {
    bundles.set(msg.runtime, msg);
    if (msg.runtime === "python") prepareSpare();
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
