// @vitest-environment node
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ViteDevServer } from "vite";
import { describe, expect, it, vi } from "vitest";
import { PYODIDE_FILES } from "../src/labs/runtime-files";
import { labRuntimes, runtimeSource } from "./vite-plugin-runtimes";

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

/** The dev server middleware the plugin mounts, and where. */
function mounted() {
  let mount: { path: string; handler: Handler } | undefined;
  const server = {
    middlewares: {
      use: (path: string, handler: Handler) => {
        mount = { path, handler };
      },
    },
  };
  const configure = labRuntimes().configureServer as (server: ViteDevServer) => void;
  configure(server as unknown as ViteDevServer);
  if (!mount) throw new Error("no middleware mounted");
  return mount;
}

function get(url: string) {
  const res = { statusCode: 200, setHeader: vi.fn(), end: vi.fn<(body?: Buffer) => void>() };
  const req: unknown = { url };
  mounted().handler(req as IncomingMessage, res as unknown as ServerResponse);
  return res;
}

describe("labRuntimes", () => {
  it("emits the six runtime files under runtimes/pyodide/ at build time", () => {
    const emitFile = vi.fn<(asset: Asset) => void>();
    const generate = labRuntimes().generateBundle as unknown as (this: { emitFile: typeof emitFile }) => void;
    generate.call({ emitFile });

    const assets = emitFile.mock.calls.map(([asset]) => asset);
    expect(assets.map((asset) => asset.fileName).sort()).toEqual(EXPECTED.map((name) => `runtimes/pyodide/${name}`));
    for (const name of PYODIDE_FILES) {
      const asset = assets.find((found) => found.fileName === `runtimes/pyodide/${name}`);
      expect(asset?.type).toBe("asset");
      expect(asset?.source.equals(readFileSync(runtimeSource(name)))).toBe(true);
    }
  });

  it("serves the same files in dev", () => {
    expect(mounted().path).toBe("/runtimes/pyodide/");
    const res = get("/pyodide.asm.wasm?v=1");
    expect(res.statusCode).toBe(200);
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "application/wasm");
    expect(res.end.mock.calls[0]?.[0]?.equals(readFileSync(runtimeSource("pyodide.asm.wasm")))).toBe(true);
  });

  it.each(["/package.json", "/../package.json", "/", "/pyodide.js"])("answers 404 for %s", (url) => {
    const res = get(url);
    expect(res.statusCode).toBe(404);
    expect(res.end).toHaveBeenCalledWith();
  });
});
