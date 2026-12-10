// The files of the Python runtime. The build copies them to `runtimes/pyodide/` (scripts/vite-plugin-runtimes.ts) and
// the host fetches them from there (bundles.ts).
export const PYODIDE_DIR = "runtimes/pyodide/";

export const PYODIDE_FILES = [
  "pyodide.asm.wasm",
  "python_stdlib.zip",
  "pyodide.asm.mjs",
  "pyodide.mjs",
  "pyodide-lock.json",
  "lab_runner.py", // ours, from src/labs/sandbox/; the rest are the `pyodide` package's
] as const;
