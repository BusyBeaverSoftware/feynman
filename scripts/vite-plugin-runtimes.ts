// Ships the lab runtimes the app loads at run time (spec: Platform & Stack » Lab runtimes and sandboxing): the build
// copies them to `runtimes/pyodide/`, and the dev server serves them from the same path.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { PYODIDE_DIR, PYODIDE_FILES } from "../src/labs/runtime-files.ts";

const ROOT = path.join(import.meta.dirname, "..");

export function runtimeSource(name: (typeof PYODIDE_FILES)[number]): string {
  const dir = name === "lab_runner.py" ? "src/labs/sandbox" : "node_modules/pyodide";
  return path.join(ROOT, dir, name);
}

export function labRuntimes(): Plugin {
  return {
    name: "lab-runtimes",
    generateBundle() {
      for (const name of PYODIDE_FILES) {
        this.emitFile({ type: "asset", fileName: PYODIDE_DIR + name, source: readFileSync(runtimeSource(name)) });
      }
    },
    configureServer(server) {
      // The mount path is stripped from `req.url`.
      server.middlewares.use(`/${PYODIDE_DIR}`, (req, res) => {
        const requested = req.url?.split("?")[0]?.slice(1);
        const name = PYODIDE_FILES.find((file) => file === requested);
        if (!name) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        res.end(readFileSync(runtimeSource(name)));
      });
    },
  };
}
