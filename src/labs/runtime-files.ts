// The files of the lab runtimes the app ships. The build copies them to `runtimes/<dir>/`
// (scripts/vite-plugin-runtimes.ts) and the host fetches them from there (bundles.ts).

export interface RuntimeFile {
  name: string;
  /** Where it is copied from, relative to the repository root. */
  from: string;
}

export interface RuntimeDirectory {
  dir: string;
  files: RuntimeFile[];
}

const fromPyodide = (name: string): RuntimeFile => ({ name, from: `node_modules/pyodide/${name}` });

export const PYODIDE_FILES: RuntimeFile[] = [
  fromPyodide("pyodide.asm.wasm"),
  fromPyodide("python_stdlib.zip"),
  fromPyodide("pyodide.asm.mjs"),
  fromPyodide("pyodide.mjs"),
  fromPyodide("pyodide-lock.json"),
  { name: "lab_runner.py", from: "src/labs/sandbox/lab_runner.py" },
];

const fromSqlJs = (name: string): RuntimeFile => ({ name, from: `node_modules/sql.js/dist/${name}` });

export const SQLJS_FILES: RuntimeFile[] = [fromSqlJs("sql-wasm-browser.js"), fromSqlJs("sql-wasm-browser.wasm")];

export const RUNTIME_DIRECTORIES: RuntimeDirectory[] = [
  { dir: "pyodide", files: PYODIDE_FILES },
  { dir: "sql", files: SQLJS_FILES },
];
