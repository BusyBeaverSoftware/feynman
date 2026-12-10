// The host side of the lab sandbox (spec: Platform & Stack » Lab runtimes and sandboxing): run ids, output
// collection, timeouts, posting a runtime's files, and replacing a sandbox that stops answering.
import { loadRuntimeBundle, type BundleLoader, type RuntimeBundle } from "./bundles";
import { sandboxToHostSchema, type HostToSandbox, type LabRuntime, type LabTest, type SandboxToHost } from "./protocol";
import { transpileTypeScript } from "./transpile";

export const DEFAULT_RUN_TIMEOUT_MS = 5000;
export const DEFAULT_TEST_TIMEOUT_MS = 10000;
/**
 * PLACEHOLDER: how long past `timeoutMs` the sandbox has to report its own timeout before the host destroys the whole
 * frame. Chosen to stay inside #33's "reported within 500 ms of the limit".
 */
export const KILL_GRACE_MS = 250;
/**
 * How long a runtime may take to start in a fresh Worker, on top of `timeoutMs`, which counts only the lab's code.
 * boot.js enforces the same limit (`PYTHON_START_TIMEOUT_MS`).
 */
export const RUNTIME_START_ALLOWANCE_MS: Partial<Record<LabRuntime, number>> = { python: 15000 };

/** The real implementation is `createIframeSandbox` in ./iframe. */
export interface SandboxFrame {
  readonly ready: Promise<void>; // resolves when the sandbox posts { t: 'ready' }
  post(msg: HostToSandbox): void;
  onMessage(listener: (data: unknown) => void): () => void; // raw, untrusted data
  destroy(): void;
}
export type SandboxFactory = () => SandboxFrame;

export interface LabRunRequest {
  runtime: LabRuntime;
  files: Record<string, string>;
  setup?: string;
  entry: string;
  stdin?: string;
  timeoutMs?: number;
  onOutput?: (stream: "stdout" | "stderr", chunk: string) => void;
}
export interface LabRunResult {
  stdout: string;
  stderr: string;
  exitOk: boolean;
  timedOut: boolean;
  durationMs: number;
  error?: string;
}
export interface LabTestRequest {
  runtime: LabRuntime;
  files: Record<string, string>;
  setup?: string;
  tests: LabTest[];
  /** The file the tests are about. Python needs it when there is more than one `.py` file. */
  entry?: string;
  timeoutMs?: number;
}
export interface LabTestResult {
  results: { testId: string; passed: boolean; message?: string }[];
  timedOut: boolean;
}
export interface LabRuntimeHost {
  run(req: LabRunRequest): Promise<LabRunResult>;
  test(req: LabTestRequest): Promise<LabTestResult>;
  /**
   * Gets a runtime's files into the sandbox ahead of the first call, for when a lab opens. It never rejects: if the
   * files cannot be loaded, the next `run` or `test` tries again and reports it.
   */
  prepare(runtime: LabRuntime): Promise<void>;
  dispose(): void;
}

/** One `load` + `run`/`test` round trip with the sandbox. */
interface Exchange<T> {
  load: HostToSandbox;
  command: (runId: string) => HostToSandbox;
  timeoutMs: number;
  /** Returns the call's result once `msg` completes it. */
  receive: (msg: SandboxToHost, runId: string) => T | undefined;
  /** The result when the sandbox did not answer in time. */
  expired: (durationMs: number) => T;
}

function disposedError(): Error {
  return new Error("lab host disposed");
}

export function createLabRuntimeHost(
  createSandbox: SandboxFactory,
  loadBundle: BundleLoader = loadRuntimeBundle,
): LabRuntimeHost {
  let frame: SandboxFrame | null = null;
  const posted = new Set<LabRuntime>(); // the runtimes whose files the current frame has
  let disposed = false;
  let runCount = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let stopActive: (() => void) | null = null; // clears the running call's timer and listener
  const pending = new Set<(reason: Error) => void>(); // rejects every unsettled call, queued ones included

  function discardFrame(): void {
    frame?.destroy();
    frame = null;
    posted.clear();
  }

  /** Posts a runtime's files to a ready sandbox, unless it has them. Posting copies them, so the cache keeps its own. */
  function postRuntime(sandbox: SandboxFrame, runtime: LabRuntime, bundle: RuntimeBundle | undefined): void {
    if (!bundle || posted.has(runtime)) return;
    posted.add(runtime);
    sandbox.post({ t: "runtime", runtime, ...bundle });
  }

  function exchange<T>(
    runtime: LabRuntime,
    bundle: RuntimeBundle | undefined,
    { load, command, timeoutMs, receive, expired }: Exchange<T>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const sandbox = (frame ??= createSandbox());
      runCount += 1;
      const runId = `run-${String(runCount)}`;
      const startedAt = performance.now();
      let settled = false;

      const unsubscribe = sandbox.onMessage((data) => {
        const parsed = sandboxToHostSchema.safeParse(data);
        if (!parsed.success) return;
        const result = receive(parsed.data, runId);
        if (result === undefined) return;
        stop();
        resolve(result);
      });
      // Started before `ready` is awaited, so a sandbox that never boots times out too.
      const timer = setTimeout(
        () => {
          stop();
          discardFrame();
          resolve(expired(performance.now() - startedAt));
        },
        timeoutMs + (RUNTIME_START_ALLOWANCE_MS[runtime] ?? 0) + KILL_GRACE_MS,
      );
      function stop(): void {
        settled = true;
        stopActive = null;
        clearTimeout(timer);
        unsubscribe();
      }
      stopActive = stop;

      sandbox.ready
        .then(() => {
          if (settled) return;
          postRuntime(sandbox, runtime, bundle);
          sandbox.post(load);
          sandbox.post(command(runId));
        })
        .catch((error: unknown) => {
          if (settled) return;
          stop();
          discardFrame();
          reject(error instanceof Error ? error : new Error(String(error)));
        });
    });
  }

  /** Runs calls one at a time, in the order they were made. */
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    if (disposed) return Promise.reject(disposedError());
    return new Promise<T>((resolve, reject) => {
      pending.add(reject);
      queue = queue.then(() => {
        if (disposed) return undefined;
        return job()
          .then(resolve, reject)
          .finally(() => pending.delete(reject));
      });
    });
  }

  /** Makes sure there is a sandbox and that it has the runtime's files, without running anything. */
  function deliver(runtime: LabRuntime, bundle: RuntimeBundle): Promise<void> {
    return new Promise<void>((resolve) => {
      const sandbox = (frame ??= createSandbox());
      let settled = false;
      const timer = setTimeout(giveUp, DEFAULT_RUN_TIMEOUT_MS); // or a sandbox that never boots would hold the queue
      function stop(): void {
        settled = true;
        stopActive = null;
        clearTimeout(timer);
      }
      function giveUp(): void {
        stop();
        discardFrame();
        resolve();
      }
      stopActive = stop;
      sandbox.ready.then(
        () => {
          if (settled) return;
          stop();
          postRuntime(sandbox, runtime, bundle);
          resolve();
        },
        () => {
          if (!settled) giveUp();
        },
      );
    });
  }

  /**
   * Queues one exchange of `code` as the sandbox is to run it: the runtime's files are loaded and TypeScript is
   * transpiled first, and `rejected` answers when either fails, without the sandbox. Doing both inside the queued job
   * keeps the call order.
   */
  function enqueueCode<T>(
    runtime: LabRuntime,
    code: { files: Record<string, string>; tests: LabTest[] },
    call: (files: Record<string, string>, tests: LabTest[]) => Exchange<T>,
    rejected: (error: string) => T,
  ): Promise<T> {
    return enqueue(async () => {
      let bundle: RuntimeBundle | undefined;
      try {
        bundle = await loadBundle(runtime);
      } catch (thrown) {
        const reason = thrown instanceof Error ? thrown.message : String(thrown);
        return rejected(`could not load the ${runtime} runtime: ${reason}`);
      }
      let { files, tests } = code;
      if (runtime === "typescript") {
        const transpiled = await transpileTypeScript(files, tests);
        if (!transpiled.ok) return rejected(transpiled.error);
        ({ files, tests } = transpiled);
      }
      if (disposed) throw disposedError(); // or the exchange would create a sandbox nothing destroys
      return exchange(runtime, bundle, call(files, tests));
    });
  }

  return {
    run({ runtime, files, setup, entry, stdin, timeoutMs = DEFAULT_RUN_TIMEOUT_MS, onOutput }) {
      const output = { stdout: "", stderr: "" };
      return enqueueCode<LabRunResult>(
        runtime,
        { files, tests: [] },
        (code) => ({
          load: { t: "load", runtime, files: code, setup },
          command: (runId) => ({ t: "run", runId, entry, stdin, timeoutMs }),
          timeoutMs,
          receive(msg, runId) {
            if (!("runId" in msg) || msg.runId !== runId) return undefined;
            if (msg.t === "stdout" || msg.t === "stderr") {
              output[msg.t] += msg.chunk;
              onOutput?.(msg.t, msg.chunk);
            }
            if (msg.t !== "run-done") return undefined;
            const { exitOk, durationMs, error } = msg;
            return { ...output, exitOk, timedOut: error === "timeout", durationMs, error };
          },
          expired: (durationMs) => ({ ...output, exitOk: false, timedOut: true, durationMs, error: "timeout" }),
        }),
        (error) => {
          const stderr = `${error}\n`;
          onOutput?.("stderr", stderr);
          return { stdout: "", stderr, exitOk: false, timedOut: false, durationMs: 0, error };
        },
      );
    },

    test({ runtime, files, setup, tests, entry, timeoutMs = DEFAULT_TEST_TIMEOUT_MS }) {
      const failAll = (message: string) => tests.map(({ testId }) => ({ testId, passed: false, message }));
      const expired = (): LabTestResult => ({ results: failAll("timed out"), timedOut: true });
      return enqueueCode<LabTestResult>(
        runtime,
        { files, tests },
        (code, codeTests) => ({
          load: { t: "load", runtime, files: code, setup },
          command: (runId) => ({ t: "test", runId, tests: codeTests, entry, timeoutMs }),
          timeoutMs,
          receive(msg, runId) {
            if (!("runId" in msg) || msg.runId !== runId) return undefined;
            // The sandbox reports a timeout as `run-done`, for tests too. Waiting for the backstop instead would add
            // the whole start allowance to it.
            if (msg.t === "run-done" && msg.error === "timeout") return expired();
            return msg.t === "test-done" ? { results: msg.results, timedOut: false } : undefined;
          },
          expired,
        }),
        (error) => ({ results: failAll(error), timedOut: false }),
      );
    },

    prepare(runtime) {
      return enqueue(async () => {
        const bundle = await loadBundle(runtime);
        if (bundle && !disposed) await deliver(runtime, bundle);
      }).catch(() => undefined);
    },

    dispose() {
      disposed = true;
      stopActive?.();
      discardFrame();
      for (const reject of pending) reject(disposedError());
      pending.clear();
    },
  };
}
