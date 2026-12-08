// @ts-check
// The lab sandbox's only script, inlined into lab.html (spec: Platform & Stack » Lab runtimes and sandboxing). Its
// exact bytes are hashed into the CSP at build time, and it must never contain a closing script tag. It runs no lab
// code itself: every run or test gets a fresh Worker built from the runtime's source.

/** @typedef {import("../protocol").HostToSandbox} HostToSandbox */
/** @typedef {import("../protocol").SandboxToHost} SandboxToHost */
/** @typedef {Extract<HostToSandbox, { t: "load" }>} Load */
/** @typedef {Extract<HostToSandbox, { t: "run" | "test" }>} Command */

// Runs inside the Worker, from its source text, so it cannot use anything declared outside itself.
function javascriptWorker() {
  /** @param {MessageEvent<{ command: Command, files: Record<string, string> }>} event */
  self.onmessage = async (event) => {
    const { command, files } = event.data;
    if (command.t === "test") {
      const message = 'runtime "javascript" cannot run tests yet';
      const results = command.tests.map(({ testId }) => ({ testId, passed: false, message }));
      postMessage({ t: "test-done", results });
      return;
    }
    try {
      if (!Object.hasOwn(files, command.entry)) throw new Error(`no file "${command.entry}"`);
      await new Function("return (async () => {\n" + files[command.entry] + "\n})()")();
      postMessage({ t: "run-done", exitOk: true });
    } catch (thrown) {
      const error = thrown instanceof Error ? thrown.name + ": " + thrown.message : String(thrown);
      postMessage({ t: "run-done", exitOk: false, error });
    }
  };
}

/** @type {Partial<Record<Load["runtime"], () => void>>} */
const runtimes = { javascript: javascriptWorker };

/** @type {Load | undefined} */
let loaded;
/** Ends the current run, if there is one: its timer, its Worker and its Blob URL. */
let stopRun = () => {};

/** @param {SandboxToHost} msg */
function send(msg) {
  // The frame's origin is opaque and it cannot read the parent's, so no narrower target is possible.
  parent.postMessage(msg, "*");
}

/**
 * @param {Command} command
 * @param {Load} load
 */
function start(command, { runtime, files, setup }) {
  stopRun();
  const { runId } = command;
  const source = Object.hasOwn(runtimes, runtime) ? runtimes[runtime] : undefined;
  if (!source) {
    const message = `runtime "${runtime}" is not available`;
    if (command.t === "run") send({ t: "run-done", runId, exitOk: false, error: message, durationMs: 0 });
    else {
      const results = command.tests.map(({ testId }) => ({ testId, passed: false, message }));
      send({ t: "test-done", runId, results });
    }
    return;
  }

  const url = URL.createObjectURL(new Blob([`(${source.toString()})();`], { type: "text/javascript" }));
  const worker = new Worker(url);
  const startedAt = performance.now();
  const durationMs = () => performance.now() - startedAt;
  const timer = setTimeout(() => {
    stopRun();
    send({ t: "run-done", runId, exitOk: false, error: "timeout", durationMs: durationMs() });
  }, command.timeoutMs);
  stopRun = () => {
    clearTimeout(timer);
    worker.onmessage = null;
    worker.terminate();
    URL.revokeObjectURL(url);
    stopRun = () => {};
  };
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
  worker.postMessage({ command, files, setup });
}

addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const msg = /** @type {HostToSandbox} */ (event.data);
  if (msg.t === "load") loaded = msg;
  else if ((msg.t === "run" || msg.t === "test") && loaded) start(msg, loaded);
});

send({ t: "ready" });
