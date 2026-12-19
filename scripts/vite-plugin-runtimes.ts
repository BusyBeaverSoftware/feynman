// Ships the files the lab runtimes load at run time (spec: Platform & Stack » Lab runtimes and sandboxing): the build
// copies each directory in src/labs/runtime-files.ts to `runtimes/<dir>/`, and the dev server serves it from there.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { RUNTIME_DIRECTORIES, type RuntimeFile } from "../src/labs/runtime-files.ts";

const ROOT = path.join(import.meta.dirname, "..");

export const readRuntimeFile = ({ from }: RuntimeFile) => readFileSync(path.join(ROOT, from));

export function labRuntimes(directories = RUNTIME_DIRECTORIES): Plugin {
  return {
    name: "lab-runtimes",
    generateBundle() {
      for (const { dir, files } of directories) {
        for (const file of files) {
          this.emitFile({ type: "asset", fileName: `runtimes/${dir}/${file.name}`, source: readRuntimeFile(file) });
        }
      }
    },
    configureServer(server) {
      for (const { dir, files } of directories) {
        // The mount path is stripped from `req.url`.
        server.middlewares.use(`/runtimes/${dir}/`, (req, res) => {
          const requested = req.url?.split("?")[0]?.slice(1);
          // Only a listed name is read, so a request cannot name any other path.
          const file = files.find(({ name }) => name === requested);
          if (!file) {
            res.statusCode = 404;
            res.end();
            return;
          }
          res.setHeader("Content-Type", file.name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
          res.end(readRuntimeFile(file));
        });
      }
    },
  };
}
