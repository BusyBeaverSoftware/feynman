// @ts-check
// The JavaScript and TypeScript lab runtime (spec: Platform & Stack » Lab runtimes and sandboxing), inlined into
// lab.html ahead of boot.js. TypeScript arrives already transpiled by the host. Like boot.js, it must never contain a
// closing script tag.

// Runs inside the Worker, from its source text, so it cannot use anything declared outside itself.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- boot.js uses it, in the same inline script
function javascriptWorker() {
  /** @typedef {(stream: "stdout" | "stderr", chunk: string) => void} Write */

  /** @param {unknown} thrown */
  const describe = (thrown) => (thrown instanceof Error ? thrown.name + ": " + thrown.message : String(thrown));

  /** @param {unknown} value */
  const format = (value) => {
    if (typeof value === "string") return value;
    try {
      // Undefined for undefined, functions and symbols, whatever the declared type says.
      return /** @type {string | undefined} */ (JSON.stringify(value)) ?? String(value);
    } catch {
      return String(value);
    }
  };

  /** @param {Write} write */
  const consoleFor = (write) => {
    /** @param {"stdout" | "stderr"} stream */
    const to =
      (stream) =>
      /** @param {unknown[]} values */
      (...values) => {
        write(stream, values.map(format).join(" ") + "\n");
      };
    const out = to("stdout");
    const err = to("stderr");
    return { log: out, info: out, debug: out, warn: err, error: err };
  };

  /**
   * The files as one script: in path order, with the entry (if given) last.
   * @param {Record<string, string>} files
   * @param {string} [entry]
   */
  const join = (files, entry) => {
    const paths = Object.keys(files).sort();
    const ordered = entry === undefined ? paths : [...paths.filter((path) => path !== entry), entry];
    return ordered.map((path) => files[path]).join("\n;\n");
  };

  /**
   * Runs `body` in a scope of its own, with `console` and `stdin` as its only extras.
   * @param {string} body
   * @param {string} stdin
   * @param {Write} write
   * @returns {Promise<unknown>}
   */
  const execute = async (body, stdin, write) =>
    new Function("console", "stdin", "return (async () => {\n" + body + "\n})()")(consoleFor(write), stdin);

  /**
   * @param {import("../protocol").LabTest} test
   * @param {string} body
   */
  const runTest = async ({ testId, kind, stdin = "", expectedStdout = "", code = "" }, body) => {
    let stdout = "";
    /** @type {Write} */
    const collect = (stream, chunk) => {
      if (stream === "stdout") stdout += chunk;
    };
    try {
      await execute(kind === "assert" ? body + "\n;\n" + code : body, stdin, collect);
    } catch (thrown) {
      return { testId, passed: false, message: describe(thrown) };
    }
    if (kind === "assert" || stdout.trimEnd() === expectedStdout.trimEnd()) return { testId, passed: true };
    // The expected text stays out of the message: it would give away a hidden test.
    return { testId, passed: false, message: "stdout did not match" };
  };

  /**
   * @typedef {Extract<import("../protocol").HostToSandbox, { t: "run" | "test" }>} Command
   * @param {MessageEvent<{ command: Command, files: Record<string, string> }>} event
   */
  self.onmessage = async (event) => {
    const { command, files } = event.data;
    if (command.t === "test") {
      const body = join(files);
      const results = [];
      for (const test of command.tests) results.push(await runTest(test, body));
      self.postMessage({ t: "test-done", results });
      return;
    }
    /** @type {Write} */
    const post = (stream, chunk) => {
      self.postMessage({ t: stream, chunk });
    };
    try {
      if (!Object.hasOwn(files, command.entry)) throw new Error(`no file "${command.entry}"`);
      await execute(join(files, command.entry), command.stdin ?? "", post);
      self.postMessage({ t: "run-done", exitOk: true });
    } catch (thrown) {
      const error = describe(thrown);
      post("stderr", error + "\n");
      self.postMessage({ t: "run-done", exitOk: false, error });
    }
  };
}
