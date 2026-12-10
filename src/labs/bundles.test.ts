import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabRuntime } from "./protocol";

const fetched = vi.fn<(url: string) => Promise<Response>>();

/** A fresh copy of the module, so each test starts with nothing cached. */
async function loader() {
  return (await import("./bundles")).loadRuntimeBundle;
}

const ok = (url: string) => Promise.resolve(new Response(url));

beforeEach(() => {
  vi.resetModules();
  fetched.mockReset().mockImplementation(ok);
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadRuntimeBundle", () => {
  it("fetches each Python file once, however often it is asked", async () => {
    const load = await loader();
    const [first, second] = await Promise.all([load("python"), load("python")]);
    const third = await load("python");

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(fetched.mock.calls.map(([url]) => url).sort()).toEqual([
      "/runtimes/pyodide/lab_runner.py",
      "/runtimes/pyodide/pyodide-lock.json",
      "/runtimes/pyodide/pyodide.asm.mjs",
      "/runtimes/pyodide/pyodide.asm.wasm",
      "/runtimes/pyodide/pyodide.mjs",
      "/runtimes/pyodide/python_stdlib.zip",
    ]);
    const wasm = first?.assets?.["pyodide.asm.wasm"];
    expect(new TextDecoder().decode(wasm)).toBe("/runtimes/pyodide/pyodide.asm.wasm");
    expect(first?.source).toBeUndefined();
  });

  it.each<[string, () => Promise<Response>]>([
    ["a rejected fetch", () => Promise.reject(new TypeError("Load failed"))],
    ["an HTTP error", () => Promise.resolve(new Response("", { status: 404 }))],
  ])("tries again after %s", async (_name, failure) => {
    const load = await loader();
    fetched.mockImplementationOnce(failure);
    await expect(load("python")).rejects.toThrow();

    await expect(load("python")).resolves.toHaveProperty("assets");
    expect(fetched).toHaveBeenCalledTimes(12);
  });

  it.each<LabRuntime>(["javascript", "typescript", "sql", "simulation"])("fetches nothing for %s", async (runtime) => {
    const load = await loader();
    await expect(load(runtime)).resolves.toBeUndefined();
    expect(fetched).not.toHaveBeenCalled();
  });
});
