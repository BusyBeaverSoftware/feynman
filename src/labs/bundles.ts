// What the host has to post into a sandbox before it can run a runtime: the sandbox has no network and cannot read the
// app's assets (spec: Platform & Stack » Lab runtimes and sandboxing). Each runtime's files are fetched once per app
// session, when first asked for.
import type { LabRuntime } from "./protocol";
import { PYODIDE_DIR, PYODIDE_FILES } from "./runtime-files";

/** The payload of the protocol's `runtime` message. */
export interface RuntimeBundle {
  source?: string;
  assets?: Record<string, ArrayBuffer>;
}

/** Resolves with undefined for a runtime that needs nothing posted. */
export type BundleLoader = (runtime: LabRuntime) => Promise<RuntimeBundle | undefined>;

let python: Promise<RuntimeBundle> | undefined;

async function fetchPython(): Promise<RuntimeBundle> {
  const files = await Promise.all(
    PYODIDE_FILES.map(async (name) => {
      const url = `${import.meta.env.BASE_URL}${PYODIDE_DIR}${name}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: HTTP ${String(response.status)}`);
      return [name, await response.arrayBuffer()] as const;
    }),
  );
  return { assets: Object.fromEntries(files) };
}

export const loadRuntimeBundle: BundleLoader = (runtime) => {
  if (runtime !== "python") return Promise.resolve(undefined);
  python ??= fetchPython().catch((error: unknown) => {
    python = undefined; // so that the next call tries again
    throw error;
  });
  return python;
};
