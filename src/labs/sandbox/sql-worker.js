// @ts-check
// The SQL lab runtime (spec: Platform & Stack » Lab runtimes and sandboxing), inlined into lab.html ahead of boot.js.
// boot.js puts sql.js's script in front of it in the Worker, which makes `initSqlJs` a global there. Like boot.js, it
// must never contain a closing script tag.
/* global initSqlJs */

// Runs inside the Worker, from its source text, so it cannot use anything declared outside itself.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- boot.js uses it, in the same inline script
function sqlWorker() {
  /** @typedef {number | string | Uint8Array | null} Value */
  /**
   * The parts of sql.js used here.
   * @typedef {{ getColumnNames: () => string[], step: () => boolean, get: () => Value[], free: () => void }} Statement
   * @typedef {{ exec: (sql: string) => unknown, iterateStatements: (sql: string) => Iterable<Statement>,
   *   close: () => void }} Database
   * @typedef {{ Database: new () => Database }} Sql
   */
  /** @typedef {(chunk: string) => void} Write */

  /** @param {unknown} thrown */
  const messageOf = (thrown) => (thrown instanceof Error ? thrown.message : String(thrown));

  /** @param {Value} value */
  const cell = (value) => {
    if (value === null) return "NULL";
    if (typeof value === "string") return value;
    if (typeof value === "number") {
      // 15 significant digits, so that 0.1+0.2 prints as 0.3.
      return String(Number.isInteger(value) ? value : Number(value.toPrecision(15)));
    }
    return "X'" + Array.from(value, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join("") + "'";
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
   * Runs `body` with a database of its own, seeded with `setup`. Throws an error with the text to report.
   * @template T
   * @param {Sql} SQL
   * @param {string | undefined} setup
   * @param {(db: Database) => T} body
   * @returns {T}
   */
  const withDatabase = (SQL, setup, body) => {
    const db = new SQL.Database();
    try {
      try {
        if (setup) db.exec(setup);
      } catch (thrown) {
        throw new Error("Error in sqlSetup: " + messageOf(thrown));
      }
      try {
        return body(db);
      } catch (thrown) {
        throw new Error("Error: " + messageOf(thrown));
      }
    } finally {
      db.close();
    }
  };

  /**
   * Runs `sql` one statement at a time, writing each result set as a text table. Returns the first row of the last
   * result set, or undefined if that set is empty or there is none.
   * @param {Database} db
   * @param {string} sql
   * @param {Write} write
   */
  const execute = (db, sql, write) => {
    let firstRow = /** @type {Value[] | undefined} */ (undefined);
    let separator = "";
    for (const statement of db.iterateStatements(sql)) {
      try {
        const columns = statement.getColumnNames();
        if (columns.length === 0) {
          statement.step();
          continue;
        }
        let table = separator + columns.join("|") + "\n";
        separator = "\n";
        firstRow = undefined;
        try {
          while (statement.step()) {
            const row = statement.get();
            firstRow ??= row;
            table += row.map(cell).join("|") + "\n";
          }
        } finally {
          // The rows read before a failing one are still printed.
          write(table);
        }
      } finally {
        statement.free();
      }
    }
    return firstRow;
  };

  /**
   * @param {Sql} SQL
   * @param {string | undefined} setup
   * @param {import("../protocol").LabTest} test
   * @param {string} body
   */
  const runTest = (SQL, setup, { testId, kind, expectedStdout = "", code = "" }, body) => {
    /** @param {string} message */
    const failed = (message) => ({ testId, passed: false, message });
    try {
      return withDatabase(SQL, setup, (db) => {
        let stdout = "";
        execute(db, body, (chunk) => {
          stdout += chunk;
        });
        if (kind === "stdout") {
          // The expected text stays out of the message: it would give away a hidden test.
          return stdout.trimEnd() === expectedStdout.trimEnd()
            ? { testId, passed: true }
            : failed("stdout did not match");
        }
        const row = execute(db, code, () => {});
        if (!row) return failed("assert returned no rows");
        const [value] = row;
        return value === null || value === 0 || value === "" ? failed("assertion failed") : { testId, passed: true };
      });
    } catch (thrown) {
      return failed(messageOf(thrown));
    }
  };

  /**
   * @typedef {Extract<import("../protocol").HostToSandbox, { t: "run" | "test" }>} Command
   * @typedef {{ command: Command, files: Record<string, string>, setup?: string,
   *   assets: Record<string, ArrayBuffer> }} Request
   * @param {MessageEvent<Request>} event
   */
  self.onmessage = async (event) => {
    const { command, files, setup, assets } = event.data;
    /** @param {string} chunk */
    const stdout = (chunk) => {
      self.postMessage({ t: "stdout", chunk });
    };
    /** @param {string} error */
    const runFailed = (error) => {
      self.postMessage({ t: "stderr", chunk: error + "\n" });
      self.postMessage({ t: "run-done", exitOk: false, error });
    };
    /** @param {string} message */
    const failAll = (message) => {
      if (command.t === "run") {
        runFailed(message);
        return;
      }
      const results = command.tests.map(({ testId }) => ({ testId, passed: false, message }));
      self.postMessage({ t: "test-done", results });
    };

    let SQL;
    try {
      // @ts-expect-error -- declared by the sql.js script in front of this function
      SQL = /** @type {Sql} */ (await initSqlJs({ wasmBinary: assets["sql-wasm-browser.wasm"] }));
    } catch (thrown) {
      failAll("the SQL runtime did not start: " + messageOf(thrown));
      return;
    }

    if (command.t === "test") {
      const body = join(files);
      const results = command.tests.map((test) => runTest(SQL, setup, test, body));
      self.postMessage({ t: "test-done", results });
      return;
    }
    try {
      if (!Object.hasOwn(files, command.entry)) throw new Error(`Error: no file "${command.entry}"`);
      withDatabase(SQL, setup, (db) => execute(db, join(files, command.entry), stdout));
      self.postMessage({ t: "run-done", exitOk: true });
    } catch (thrown) {
      runFailed(messageOf(thrown));
    }
  };
}
