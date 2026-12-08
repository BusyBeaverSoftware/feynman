// Test doubles for the lab host. Not imported by app code.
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

function noLabHost(): Promise<never> {
  return Promise.reject(new Error("no lab host in this test"));
}

/** For the `GradeContext` of activities that never run a lab. */
export const stubLabHost: LabRuntimeHost = { run: noLabHost, test: noLabHost, dispose: () => {} };
