// The files a lab runtime needs inside the sandbox, which cannot fetch anything itself: the host fetches them here and
// posts them into the frame (spec: Platform & Stack » Lab runtimes and sandboxing).
import type { LabRuntime } from "./protocol";
import { PYODIDE_FILES, SQLJS_FILES } from "./runtime-files";

export interface RuntimeBundle {
  source?: string;
  assets?: Record<string, ArrayBuffer>;
}
export type BundleLoader = (r: LabRuntime) => Promise<RuntimeBundle | undefined>;

/** Where a runtime's files are served from, under `runtimes/<dir>/`, and their names. */
export interface BundleEntry {
  dir: string;
  files: string[];
}
/** A runtime with no entry here needs no files. */
export const BUNDLE_REGISTRY: Partial<Record<LabRuntime, BundleEntry>> = {
  python: { dir: "pyodide", files: PYODIDE_FILES.map(({ name }) => name) },
  sql: { dir: "sql", files: SQLJS_FILES.map(({ name }) => name) },
};

const cache = new Map<LabRuntime, Promise<RuntimeBundle>>();

async function fetchFile(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${String(response.status)}`);
  return response.arrayBuffer();
}

async function fetchBundle({ dir, files }: BundleEntry): Promise<RuntimeBundle> {
  const assets = await Promise.all(
    files.map(async (name) => [name, await fetchFile(`${import.meta.env.BASE_URL}runtimes/${dir}/${name}`)] as const),
  );
  return { assets: Object.fromEntries(assets) };
}

/** Fetches a runtime's files once per app session. A failed load is not cached, so the next call tries again. */
export const loadRuntimeBundle: BundleLoader = (runtime) => {
  const entry = BUNDLE_REGISTRY[runtime];
  if (!entry) return Promise.resolve(undefined);
  let bundle = cache.get(runtime);
  if (!bundle) {
    bundle = fetchBundle(entry).catch((error: unknown) => {
      cache.delete(runtime);
      throw error;
    });
    cache.set(runtime, bundle);
  }
  return bundle;
};
