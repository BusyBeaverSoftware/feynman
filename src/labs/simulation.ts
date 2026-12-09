// The host side of a simulation lab (spec: Scope & Budget » Activity: simulation lab): a live session the caller steps,
// and a headless run for validation. A simulation owns its sandbox frame and does not share LabRuntimeHost's queue,
// since `sim-*` messages carry no run id.
import { DEFAULT_RUN_TIMEOUT_MS, type SandboxFactory, type SandboxFrame } from "./host";
import {
  sandboxToHostSchema,
  type HostToSandbox,
  type SandboxToHost,
  type SimCheck,
  type SimErrorPhase,
} from "./protocol";

/** How long one step has to answer before its sandbox is destroyed. */
export const SIM_STEP_TIMEOUT_MS = 2000;
export const SIM_HEADLESS_TICKS = 300;

export interface SimulationConfig {
  moduleSource: string;
  dt: number;
  params: Record<string, number>;
  checks: SimCheck[];
}

export interface SimStepResult {
  tick: number;
  frame?: ImageBitmap; // the caller closes it
  passed: Record<string, number>; // checkId -> the first tick the check held
  error?: string; // "timeout", or why the module failed
}

export interface SimulationSession {
  step(ticks: number): Promise<SimStepResult>;
  setParams(params: Record<string, number>): void;
  /** Starts again from `init`, with the current params. */
  reset(): void;
  dispose(): void;
}

export type HeadlessResult =
  { ok: true } | { ok: false; phase: Failure["phase"] | "check"; message: string; checkId?: string; tick?: number };

type CheckResults = Extract<SandboxToHost, { t: "sim-check-done" }>["results"];

interface Failure {
  phase: SimErrorPhase | "timeout";
  message: string;
  tick: number;
}

/** What one step leaves behind. */
interface Batch {
  tick: number;
  frame?: ImageBitmap;
  checks: CheckResults;
  failure?: Failure;
}

interface InFlight {
  resolve: (batch: Batch) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function disposedError(): Error {
  return new Error("simulation disposed");
}

function openSimulation(createSandbox: SandboxFactory, config: SimulationConfig, timeoutMs: number) {
  const { moduleSource, dt, checks } = config;
  let params = config.params;
  let frame: SandboxFrame | null = null;
  let disposed = false;
  let tick = 0;
  let results: CheckResults = [];
  let failure: Failure | undefined; // stays until the next reset
  let inFlight: InFlight | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  function discardFrame(): void {
    frame?.destroy();
    frame = null;
  }

  function take(): InFlight | null {
    const current = inFlight;
    inFlight = null;
    if (current) clearTimeout(current.timer);
    return current;
  }

  function settle(bitmap?: ImageBitmap): void {
    const current = take();
    if (current) current.resolve({ tick, frame: bitmap, checks: results, failure });
    else bitmap?.close();
  }

  function fail(reason: Failure): void {
    failure = reason;
    tick = reason.tick;
    settle();
  }

  function receive(data: unknown): void {
    const parsed = sandboxToHostSchema.safeParse(data);
    if (!parsed.success) return;
    const msg = parsed.data;
    if (msg.t === "sim-check-done") {
      results = msg.results;
    } else if (msg.t === "sim-frame") {
      tick = msg.tick;
      settle(msg.frame);
    } else if (msg.t === "sim-error") {
      fail({ phase: msg.phase, message: msg.message, tick: msg.tick });
    }
  }

  function connect(): SandboxFrame {
    const sandbox = createSandbox();
    sandbox.onMessage((data) => {
      if (sandbox === frame) receive(data);
    });
    return sandbox;
  }

  /** Posts once the sandbox is ready, unless it has been replaced by then. Calls keep their order. */
  function send(msg: HostToSandbox): void {
    const sandbox = frame;
    if (!sandbox) return;
    sandbox.ready.then(
      () => {
        if (sandbox === frame) sandbox.post(msg);
      },
      (error: unknown) => {
        if (sandbox === frame) fail({ phase: "load", message: String(error), tick: 0 });
      },
    );
  }

  function start(): void {
    frame ??= connect();
    tick = 0;
    results = [];
    failure = undefined;
    const files = { "model.js": moduleSource };
    send({ t: "load", runtime: "simulation", files, setup: JSON.stringify({ dt }) });
    send({ t: "sim-set", params });
    send({ t: "sim-check", checks });
  }

  function exchange(ticks: number): Promise<Batch> {
    return new Promise<Batch>((resolve, reject) => {
      if (disposed) {
        reject(disposedError());
        return;
      }
      if (failure) {
        resolve({ tick, checks: results, failure });
        return;
      }
      // Started before `ready` is awaited, so a sandbox that never boots times out too.
      const timer = setTimeout(() => {
        discardFrame();
        fail({ phase: "timeout", message: "timeout", tick });
      }, timeoutMs);
      inFlight = { resolve, reject, timer };
      send({ t: "sim-step", ticks });
    });
  }

  start();

  return {
    /** Steps run one at a time, in the order they were asked for. */
    step(ticks: number): Promise<Batch> {
      const next = queue.then(() => exchange(ticks));
      queue = next.catch(() => undefined);
      return next;
    },
    setParams(next: Record<string, number>): void {
      params = next;
      send({ t: "sim-set", params });
    },
    reset(): void {
      if (disposed) return;
      if (inFlight) {
        // Or the old step's answer could be taken for the next one's.
        discardFrame();
        settle();
      }
      start();
    },
    dispose(): void {
      disposed = true;
      discardFrame();
      take()?.reject(disposedError());
    },
  };
}

export function createSimulationSession(createSandbox: SandboxFactory, config: SimulationConfig): SimulationSession {
  const simulation = openSimulation(createSandbox, config, SIM_STEP_TIMEOUT_MS);
  return {
    ...simulation,
    async step(ticks) {
      const { tick, frame, checks, failure } = await simulation.step(ticks);
      const passed = Object.fromEntries(
        checks.flatMap(({ checkId, passed, atTick }) => (passed && atTick !== undefined ? [[checkId, atTick]] : [])),
      );
      return { tick, frame, passed, error: failure?.message };
    },
  };
}

/** Runs a simulation for `ticks` ticks with fixed params and reports the first thing wrong with it. */
export async function runSimulationHeadless(
  createSandbox: SandboxFactory,
  {
    ticks = SIM_HEADLESS_TICKS,
    timeoutMs = DEFAULT_RUN_TIMEOUT_MS,
    ...config
  }: SimulationConfig & { ticks?: number; timeoutMs?: number },
): Promise<HeadlessResult> {
  const simulation = openSimulation(createSandbox, config, timeoutMs);
  try {
    const { frame, checks, failure } = await simulation.step(ticks);
    frame?.close();
    if (failure) return { ok: false, ...failure };
    const thrown = checks.find((check) => check.error !== undefined);
    if (thrown?.error !== undefined) {
      const { checkId, error, errorTick } = thrown;
      return { ok: false, phase: "check", message: error, checkId, tick: errorTick };
    }
    return { ok: true };
  } finally {
    simulation.dispose();
  }
}
