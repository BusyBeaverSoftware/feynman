// Test doubles for the lab host. Not imported by app code.
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import type { LabRuntimeHost, SandboxFrame } from "./host";
import type { HostToSandbox } from "./protocol";

/** A sandbox the test drives by hand: it records what the host posts and sends whatever the test emits. */
export class FakeSandbox implements SandboxFrame {
  readonly posted: HostToSandbox[] = [];
  readonly ready: Promise<void>;
  destroyed = false;
  private resolveReady: () => void = () => {};
  private readonly listeners = new Set<(data: unknown) => void>();

  constructor() {
    this.ready = new Promise((resolve) => {
      this.resolveReady = resolve;
    });
  }

  bootReady(): void {
    this.emit({ t: "ready" });
    this.resolveReady();
  }

  emit(data: unknown): void {
    for (const listener of this.listeners) listener(data);
  }

  post(msg: HostToSandbox): void {
    this.posted.push(msg);
  }

  onMessage(listener: (data: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    this.destroyed = true;
  }
}

/**
 * A sandbox that runs the real simulation Worker source in this process, answering as soon as it is posted to. A `load`
 * starts a fresh Worker, as boot.js does. It stands in for neither boot.js, the CSP nor a real Worker.
 *
 * The source runs in a `node:vm` context so that lab code that never returns can be interrupted after `busyLimitMs`;
 * from then on the sandbox is silent, like a hung Worker. `globals` adds to the Worker's global scope.
 */
export class InProcessSimSandbox extends FakeSandbox {
  private context: vm.Context | undefined;
  private hung = false;
  private answers: unknown[] = []; // what the Worker posted while handling the current message

  constructor(
    private readonly globals: Record<string, unknown> = {},
    private readonly busyLimitMs = 1000,
  ) {
    super();
    this.bootReady();
  }

  override post(msg: HostToSandbox): void {
    super.post(msg);
    if (this.destroyed) return;
    if (msg.t === "load") {
      this.hung = false;
      const self = { postMessage: (answer: unknown) => this.answers.push(answer) };
      this.context = vm.createContext({ ...this.globals, self });
      const source = readFileSync(path.join(process.cwd(), "src/labs/sandbox/simulation-worker.js"), "utf8");
      vm.runInContext(`${source}\nsimulationWorker();`, this.context);
    }
    if (!this.context || this.hung) return;
    this.context.event = { data: msg };
    try {
      vm.runInContext("self.onmessage(event)", this.context, { timeout: this.busyLimitMs });
    } catch (thrown) {
      if ((thrown as { code?: string }).code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw thrown;
      this.hung = true;
    }
    for (const answer of this.answers.splice(0)) this.emit(answer);
  }
}

export function createInProcessSimSandbox(): InProcessSimSandbox {
  return new InProcessSimSandbox();
}

function noLabHost(): Promise<never> {
  return Promise.reject(new Error("no lab host in this test"));
}

/** For the `GradeContext` of activities that never run a lab. */
export const stubLabHost: LabRuntimeHost = {
  run: noLabHost,
  test: noLabHost,
  prepare: () => Promise.resolve(),
  dispose: () => {},
};
