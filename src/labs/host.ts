// The host side of the lab sandbox (spec: Platform & Stack » Lab runtimes and sandboxing): run ids, output
// collection, timeouts, runtime bundles, and replacing a sandbox that stops answering.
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
 * How long a runtime may take to start in its Worker, which `timeoutMs` does not count. boot.js enforces it; a test
 * keeps its copy of the number equal to this one.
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
  /** Gets a runtime into the sandbox ahead of its first call. A failure is reported by that call, not here. */
  prepare(runtime: LabRuntime): Promise<void>;
  dispose(): void;
}

/** One `load` + `run`/`test` round trip with the sandbox. */
interface Exchange<T> {
  load: Extract<HostToSandbox, { t: "load" }>;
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
  const frameRuntimes = new Set<LabRuntime>(); // the runtimes whose bundle `frame` has been sent
  let disposed = false;
  let runCount = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let stopActive: (() => void) | null = null; // clears the running call's timer and listener
  const pending = new Set<(reason: Error) => void>(); // rejects every unsettled call, queued ones included

  function discardFrame(): void {
    frame?.destroy();
    frame = null;
    frameRuntimes.clear();
  }

  /** Sends `bundle` unless the frame already has it. The buffers are copied, never transferred: they stay cached. */
  function postBundle(sandbox: SandboxFrame, runtime: LabRuntime, bundle: RuntimeBundle | undefined): void {
    if (!bundle || frameRuntimes.has(runtime)) return;
    sandbox.post({ t: "runtime", runtime, ...bundle });
    frameRuntimes.add(runtime);
  }

  function exchange<T>(
    { load, command, timeoutMs, receive, expired }: Exchange<T>,
    bundle: RuntimeBundle | undefined,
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
        timeoutMs + (RUNTIME_START_ALLOWANCE_MS[load.runtime] ?? 0) + KILL_GRACE_MS,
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
          postBundle(sandbox, load.runtime, bundle);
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

  /**
   * Waits for a frame to be ready and sends it `bundle`. It has a time limit of its own, because the calls queued behind
   * it do not start theirs until it ends.
   */
  function warm(runtime: LabRuntime, bundle: RuntimeBundle | undefined): Promise<void> {
    return new Promise<void>((resolve) => {
      const sandbox = (frame ??= createSandbox());
      let settled = false;
      const timer = setTimeout(abandon, DEFAULT_RUN_TIMEOUT_MS + KILL_GRACE_MS);
      function stop(): void {
        settled = true;
        stopActive = null;
        clearTimeout(timer);
      }
      function abandon(): void {
        stop();
        discardFrame();
        resolve();
      }
      stopActive = stop;

      sandbox.ready.then(
        () => {
          if (settled) return;
          stop();
          postBundle(sandbox, runtime, bundle);
          resolve();
        },
        () => {
          if (!settled) abandon();
        },
      );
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

  /**
   * Queues one exchange of `code` as the sandbox is to run it: TypeScript is transpiled first, then the runtime's bundle
   * is loaded. `rejected` answers, without the sandbox, for code that does not parse and for a bundle that does not load.
   * Doing both inside the queued job keeps the call order.
   */
  function enqueueCode<T>(
    runtime: LabRuntime,
    code: { files: Record<string, string>; tests: LabTest[] },
    call: (files: Record<string, string>, tests: LabTest[]) => Exchange<T>,
    rejected: (error: string) => T,
  ): Promise<T> {
    return enqueue(async () => {
      let { files, tests } = code;
      if (runtime === "typescript") {
        const transpiled = await transpileTypeScript(files, tests);
        if (disposed) throw disposedError();
        if (!transpiled.ok) return rejected(transpiled.error);
        ({ files, tests } = transpiled);
      }
      let bundle: RuntimeBundle | undefined;
      try {
        bundle = await loadBundle(runtime);
      } catch (error) {
        if (disposed) throw disposedError();
        return rejected(
          `could not load the ${runtime} runtime: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (disposed) throw disposedError(); // or the exchange would create a sandbox nothing destroys
      return exchange(call(files, tests), bundle);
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
      return enqueueCode<LabTestResult>(
        runtime,
        { files, tests },
        (code, codeTests) => ({
          load: { t: "load", runtime, files: code, setup },
          command: (runId) => ({ t: "test", runId, tests: codeTests, timeoutMs, entry }),
          timeoutMs,
          receive: (msg, runId) =>
            msg.t === "test-done" && msg.runId === runId ? { results: msg.results, timedOut: false } : undefined,
          expired: () => ({ results: failAll("timed out"), timedOut: true }),
        }),
        (error) => ({ results: failAll(error), timedOut: false }),
      );
    },

    prepare(runtime) {
      return enqueue(async () => {
        let bundle: RuntimeBundle | undefined;
        try {
          bundle = await loadBundle(runtime);
        } catch {
          return; // The next call loads it again and reports why it failed.
        }
        if (disposed) throw disposedError();
        await warm(runtime, bundle);
      });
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
