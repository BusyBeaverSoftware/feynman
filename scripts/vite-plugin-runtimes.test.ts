// @vitest-environment node
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ViteDevServer } from "vite";
import { describe, expect, it, vi } from "vitest";
import { PYODIDE_FILES, SQLJS_FILES, type RuntimeDirectory } from "../src/labs/runtime-files";
import { labRuntimes, readRuntimeFile } from "./vite-plugin-runtimes";

const EXPECTED = [
  "lab_runner.py",
  "pyodide-lock.json",
  "pyodide.asm.mjs",
  "pyodide.asm.wasm",
  "pyodide.mjs",
  "python_stdlib.zip",
];

interface Asset {
  type: string;
  fileName: string;
  source: Buffer;
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

function emitted(directories?: RuntimeDirectory[]): Asset[] {
  const emitFile = vi.fn<(asset: Asset) => void>();
  const generate = labRuntimes(directories).generateBundle as unknown as (this: { emitFile: typeof emitFile }) => void;
  generate.call({ emitFile });
  return emitFile.mock.calls.map(([asset]) => asset);
}

/** The dev server middlewares the plugin mounts, by path. */
function mounted(directories?: RuntimeDirectory[]) {
  const mounts = new Map<string, Handler>();
  const server = { middlewares: { use: (path: string, handler: Handler) => mounts.set(path, handler) } };
  const configure = labRuntimes(directories).configureServer as (server: ViteDevServer) => void;
  configure(server as unknown as ViteDevServer);
  return mounts;
}

function get(url: string, dir = "pyodide") {
  const res = { statusCode: 200, setHeader: vi.fn(), end: vi.fn<(body?: Buffer) => void>() };
  const req: unknown = { url };
  mounted().get(`/runtimes/${dir}/`)?.(req as IncomingMessage, res as unknown as ServerResponse);
  return res;
}

const wasm = PYODIDE_FILES.filter(({ name }) => name === "pyodide.asm.wasm");

describe("labRuntimes", () => {
  it("emits the six Python runtime files under runtimes/pyodide/ at build time", () => {
    const assets = emitted().filter((asset) => asset.fileName.startsWith("runtimes/pyodide/"));

    expect(assets.map((asset) => asset.fileName).sort()).toEqual(EXPECTED.map((name) => `runtimes/pyodide/${name}`));
    for (const file of PYODIDE_FILES) {
      const asset = assets.find((found) => found.fileName === `runtimes/pyodide/${file.name}`);
      expect(asset?.type).toBe("asset");
      expect(asset?.source.equals(readRuntimeFile(file))).toBe(true);
    }
  });

  it("emits sql.js's two files from its package under runtimes/sql/", () => {
    const assets = emitted().filter((asset) => asset.fileName.startsWith("runtimes/sql/"));

    expect(assets.map((asset) => asset.fileName)).toEqual([
      "runtimes/sql/sql-wasm-browser.js",
      "runtimes/sql/sql-wasm-browser.wasm",
    ]);
    for (const asset of assets) {
      const from = asset.fileName.replace("runtimes/sql/", "node_modules/sql.js/dist/");
      expect(asset.source.equals(readFileSync(from))).toBe(true);
    }
  });

  it("copies lab_runner.py from the sandbox sources", () => {
    const asset = emitted().find((found) => found.fileName.endsWith("lab_runner.py"));
    expect(asset?.source.equals(readFileSync("src/labs/sandbox/lab_runner.py"))).toBe(true);
  });

  it("ships and serves every directory it is given", () => {
    const directories = [
      { dir: "one", files: wasm },
      { dir: "two", files: [{ name: "renamed.json", from: "package.json" }] },
    ];

    expect(emitted(directories).map((asset) => asset.fileName)).toEqual([
      "runtimes/one/pyodide.asm.wasm",
      "runtimes/two/renamed.json",
    ]);
    expect([...mounted(directories).keys()]).toEqual(["/runtimes/one/", "/runtimes/two/"]);
  });

  it("serves the same files in dev", () => {
    const res = get("/pyodide.asm.wasm?v=1");
    expect(res.statusCode).toBe(200);
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "application/wasm");
    expect(wasm.map((file) => res.end.mock.calls[0]?.[0]?.equals(readRuntimeFile(file)))).toEqual([true]);
  });

  it.each(SQLJS_FILES)("serves $name in dev", (file) => {
    const res = get(`/${file.name}`, "sql");
    expect(res.statusCode).toBe(200);
    expect(res.end.mock.calls[0]?.[0]?.equals(readRuntimeFile(file))).toBe(true);
  });

  it.each(["/package.json", "/../package.json", "/", "/pyodide.js"])("answers 404 for %s", (url) => {
    const res = get(url);
    expect(res.statusCode).toBe(404);
    expect(res.end).toHaveBeenCalledWith();
  });
});
