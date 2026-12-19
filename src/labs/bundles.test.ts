import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchStub = vi.fn<(url: string) => Promise<Response>>();

/** A fresh copy of the module, so its cache starts empty, with a test registry entry for `python`. */
async function load() {
  vi.resetModules();
  const { BUNDLE_REGISTRY, loadRuntimeBundle } = await import("./bundles");
  BUNDLE_REGISTRY.python = { dir: "test-dir", files: ["a.js", "b.wasm"] };
  return loadRuntimeBundle;
}

const urls = () => fetchStub.mock.calls.map(([url]) => url);
const fileUrls = ["/runtimes/test-dir/a.js", "/runtimes/test-dir/b.wasm"];

beforeEach(() => {
  fetchStub.mockReset().mockImplementation((url) => Promise.resolve(new Response(url)));
  vi.stubGlobal("fetch", fetchStub);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadRuntimeBundle", () => {
  it("fetches each file once, however often the runtime is loaded", async () => {
    const loadRuntimeBundle = await load();

    const [first, second] = await Promise.all([loadRuntimeBundle("python"), loadRuntimeBundle("python")]);
    const third = await loadRuntimeBundle("python");

    expect(urls()).toEqual(fileUrls);
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(Object.keys(first?.assets ?? {})).toEqual(["a.js", "b.wasm"]);
    expect(new TextDecoder().decode(first?.assets?.["b.wasm"])).toBe(fileUrls[1]);
  });

  it.each([
    ["a rejected fetch", () => Promise.reject(new Error("offline")), "offline"],
    ["an error status", () => Promise.resolve(new Response("", { status: 404 })), "/runtimes/test-dir/a.js: HTTP 404"],
  ])("fetches again after %s", async (_name, failure, message) => {
    const loadRuntimeBundle = await load();
    fetchStub.mockImplementationOnce(failure);
    await expect(loadRuntimeBundle("python")).rejects.toThrow(message);

    await expect(loadRuntimeBundle("python")).resolves.toHaveProperty(["assets", "a.js"]);
    expect(urls()).toEqual([...fileUrls, ...fileUrls]);
  });

  it("fetches Python's files only when Python is first loaded, and reuses them", async () => {
    vi.resetModules();
    const { loadRuntimeBundle } = await import("./bundles");
    await loadRuntimeBundle("javascript");
    expect(fetchStub).not.toHaveBeenCalled();

    const first = await loadRuntimeBundle("python");
    await expect(loadRuntimeBundle("python")).resolves.toBe(first);
    expect(urls()).toEqual(
      [
        "pyodide.asm.wasm",
        "python_stdlib.zip",
        "pyodide.asm.mjs",
        "pyodide.mjs",
        "pyodide-lock.json",
        "lab_runner.py",
      ].map((name) => `/runtimes/pyodide/${name}`),
    );
  });

  it("fetches sql.js's two files once per session", async () => {
    vi.resetModules();
    const { loadRuntimeBundle } = await import("./bundles");

    const first = await loadRuntimeBundle("sql");
    await expect(loadRuntimeBundle("sql")).resolves.toBe(first);

    expect(urls()).toEqual(["/runtimes/sql/sql-wasm-browser.js", "/runtimes/sql/sql-wasm-browser.wasm"]);
    expect(Object.keys(first?.assets ?? {})).toEqual(["sql-wasm-browser.js", "sql-wasm-browser.wasm"]);
  });

  it("returns undefined and fetches nothing for a runtime with no entry", async () => {
    const loadRuntimeBundle = await load();

    await expect(loadRuntimeBundle("javascript")).resolves.toBeUndefined();
    expect(fetchStub).not.toHaveBeenCalled();
  });
});
