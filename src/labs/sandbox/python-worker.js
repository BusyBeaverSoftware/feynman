// @ts-check
// The Python lab runtime (spec: Platform & Stack » Lab runtimes and sandboxing), inlined into lab.html ahead of
// boot.js. It runs as a module Worker, which Pyodide requires. It boots Pyodide from the files the host posted, then
// runs one command with lab_runner.py. Like boot.js, it must never contain a closing script tag.

// Runs inside the Worker, from its source text, so it cannot use anything declared outside itself.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- boot.js uses it, in the same inline script
function pythonWorker() {
  // Never resolves: it only gives Pyodide's two requests a name that the shim below answers.
  const BASE = "https://pyodide.invalid/";
  /** @type {any} */
  let pyodide;

  /** @param {Record<string, ArrayBuffer>} assets */
  const boot = async (assets) => {
    const text = (/** @type {string} */ name) => new TextDecoder().decode(assets[name]);
    /** @type {Record<string, [ArrayBuffer | undefined, string]>} */
    const served = {
      [BASE + "pyodide.asm.wasm"]: [assets["pyodide.asm.wasm"], "application/wasm"],
      [BASE + "python_stdlib.zip"]: [assets["python_stdlib.zip"], "application/zip"],
    };
    self.fetch = async (url) => {
      const found = served[String(url)];
      if (!found) throw new TypeError("network disabled");
      return new Response(found[0], { headers: { "Content-Type": found[1] } });
    };
    const importAsset = async (/** @type {string} */ name) => {
      const url = URL.createObjectURL(new Blob([text(name)], { type: "text/javascript" }));
      try {
        return await import(url);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    const { default: createPyodideModule } = await importAsset("pyodide.asm.mjs");
    const { loadPyodide } = await importAsset("pyodide.mjs");
    pyodide = await loadPyodide({
      indexURL: BASE,
      stdLibURL: BASE + "python_stdlib.zip",
      lockFileContents: text("pyodide-lock.json"),
      packageBaseUrl: BASE,
      createPyodideModule,
    });
    pyodide.runPython(text("lab_runner.py"));
  };

  /** Posts what Python writes. @param {"stdout" | "stderr"} stream */
  const forward = (stream) => {
    const decoder = new TextDecoder(); // streaming, since a write can end inside a character
    return {
      write: (/** @type {Uint8Array} */ bytes) => {
        const chunk = decoder.decode(bytes, { stream: true });
        if (chunk) self.postMessage({ t: stream, chunk });
        return bytes.length;
      },
    };
  };

  const discard = { write: (/** @type {Uint8Array} */ bytes) => bytes.length };

  /**
   * @param {string} name a function of lab_runner.py
   * @param {unknown[]} args
   */
  const call = (name, ...args) =>
    pyodide.globals
      .get(name)(...args)
      .toJs({ dict_converter: Object.fromEntries });

  /**
   * @typedef {Extract<import("../protocol").HostToSandbox, { t: "run" | "test" }>} Command
   * @param {Command} command
   * @param {Record<string, string>} files
   */
  const execute = (command, files) => {
    if (command.t === "test") {
      pyodide.setStdout(discard);
      pyodide.setStderr(discard);
      const results = call("test_lab", pyodide.toPy(files), command.entry, pyodide.toPy(command.tests));
      self.postMessage({ t: "test-done", results });
      return;
    }
    pyodide.setStdout(forward("stdout"));
    pyodide.setStderr(forward("stderr"));
    const result = call("run_lab", pyodide.toPy(files), command.entry, command.stdin ?? "");
    self.postMessage({ t: "run-done", ...result });
  };

  /**
   * First `{ t: "boot", assets }`, answered with `booted` or `boot-failed`; then one `{ command, files }`.
   * @param {MessageEvent<any>} event
   */
  self.onmessage = async ({ data }) => {
    if (data.t === "boot") {
      try {
        await boot(data.assets);
        self.postMessage({ t: "booted" });
      } catch (thrown) {
        self.postMessage({ t: "boot-failed", error: String(thrown) });
      }
      return;
    }
    const { command, files } = data;
    try {
      execute(command, files);
    } catch (thrown) {
      // Python's own errors are caught in lab_runner.py; this is the interpreter itself failing.
      const error = String(thrown);
      if (command.t === "run") {
        self.postMessage({ t: "stderr", chunk: error + "\n" });
        self.postMessage({ t: "run-done", exitOk: false, error });
      } else {
        const results = command.tests.map((/** @type {{ testId: string }} */ { testId }) => ({
          testId,
          passed: false,
          message: error,
        }));
        self.postMessage({ t: "test-done", results });
      }
    }
  };
}
