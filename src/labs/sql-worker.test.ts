// @vitest-environment node
// The Worker harness: the shipped sql.js and the real worker source, joined the way boot.js joins them, against a
// stubbed `self`. It covers neither the CSP nor a real Worker.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostToSandbox, LabTest } from "./protocol";

type Command = Extract<HostToSandbox, { t: "run" | "test" }>;
interface Request {
  command: Command;
  files: Record<string, string>;
  setup?: string;
  assets: Record<string, ArrayBuffer>;
}
interface WorkerSelf {
  postMessage: (msg: object) => void;
  onmessage: ((event: { data: Request }) => Promise<void>) | null;
}

const read = (file: string) => readFileSync(path.join(process.cwd(), file));
const library = read("node_modules/sql.js/dist/sql-wasm-browser.js").toString("utf8");
const source = read("src/labs/sandbox/sql-worker.js").toString("utf8");
const wasm = new Uint8Array(read("node_modules/sql.js/dist/sql-wasm-browser.wasm")).buffer;

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What the worker posts in answer to `command`. */
async function send(
  command: Command,
  files: Record<string, string>,
  setup?: string,
  script = library,
): Promise<object[]> {
  const posted: object[] = [];
  const self: WorkerSelf = { postMessage: (msg) => posted.push(msg), onmessage: null };
  vi.stubGlobal("self", self);
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the worker source is the point
  const start = new Function(`${script}\n;\n${source}\nsqlWorker();`) as () => void;
  start();
  if (!self.onmessage) throw new Error("the worker did not listen");
  await self.onmessage({ data: { command, files, setup, assets: { "sql-wasm-browser.wasm": wasm } } });
  return posted;
}

const runCommand: Command = { t: "run", runId: "r", entry: "main.sql", timeoutMs: 1000 };

function run(sql: string, setup?: string) {
  return send(runCommand, { "main.sql": sql }, setup);
}

async function test(sql: string, tests: LabTest[], setup?: string) {
  const [done] = await send({ t: "test", runId: "r", tests, timeoutMs: 1000 }, { "main.sql": sql }, setup);
  return (done as { results: unknown }).results;
}

const out = (chunk: string) => ({ t: "stdout", chunk });
const err = (chunk: string) => ({ t: "stderr", chunk });
const ok = { t: "run-done", exitOk: true };
const failed = (error: string) => [err(`${error}\n`), { t: "run-done", exitOk: false, error }];

const seed = "CREATE TABLE people (id INTEGER, name TEXT); INSERT INTO people VALUES (1, 'Ada'), (2, 'Grace');";
const select = "SELECT id, name FROM people ORDER BY id;";
const table = "id|name\n1|Ada\n2|Grace\n";

describe("run", () => {
  it("prints the rows of a SELECT from the seeded table, under a header", async () => {
    await expect(run(select, seed)).resolves.toEqual([out(table), ok]);
  });

  it("starts each run from a freshly seeded database", async () => {
    await expect(run("DELETE FROM people;", seed)).resolves.toEqual([ok]);
    await expect(run(select, seed)).resolves.toEqual([out(table), ok]);
  });

  it("runs without a setup", async () => {
    await expect(run("SELECT 1 AS one")).resolves.toEqual([out("one\n1\n"), ok]);
  });

  it("reports a SQL error on stderr", async () => {
    await expect(run("SELEC 1")).resolves.toEqual(failed('Error: near "SELEC": syntax error'));
  });

  it("keeps the output from before an error, and runs nothing after it", async () => {
    await expect(run("SELECT 1 AS one; SELEC 2; SELECT 3;")).resolves.toEqual([
      out("one\n1\n"),
      ...failed('Error: near "SELEC": syntax error'),
    ]);
  });

  it("keeps the rows read before a row that fails", async () => {
    const sql = "SELECT abs(n) AS a FROM (SELECT 1 AS n UNION ALL SELECT -9223372036854775808)";
    await expect(run(sql)).resolves.toEqual([out("a\n1\n"), ...failed("Error: integer overflow")]);
  });

  it("says when it is the setup that failed", async () => {
    await expect(run("SELECT 1", "CREATE TABLE")).resolves.toEqual(failed("Error in sqlSetup: incomplete input"));
  });

  it("prints only the header for a result with no rows", async () => {
    await expect(run("SELECT id, name FROM people WHERE 0", seed)).resolves.toEqual([out("id|name\n"), ok]);
  });

  it("separates result sets with an empty line, and prints nothing for other statements", async () => {
    const sql = "CREATE TABLE t (n); SELECT 1 AS a; INSERT INTO t VALUES (2); SELECT n FROM t; -- done";
    await expect(run(sql)).resolves.toEqual([out("a\n1\n"), out("\nn\n2\n"), ok]);
  });

  it.each([
    ["NULL", "NULL"],
    ["'a|b'", "a|b"],
    ["x'00ff'", "X'00FF'"],
    ["42", "42"],
    ["0.1+0.2", "0.3"],
    ["2.50", "2.5"],
    ["7.0", "7"],
    ["1e300*10", "1e+301"],
  ])("prints %s as %s", async (expression, printed) => {
    await expect(run(`SELECT ${expression} AS v`)).resolves.toEqual([out(`v\n${printed}\n`), ok]);
  });

  it("runs the other files in path order, then the entry", async () => {
    const files = {
      "a.sql": "INSERT INTO t VALUES (3) -- no semicolon",
      "main.sql": "SELECT n FROM t",
      "z.sql": "INSERT INTO t VALUES (4)",
    };
    await expect(send(runCommand, files, "CREATE TABLE t (n)")).resolves.toEqual([out("n\n3\n4\n"), ok]);
  });

  it("reports a missing entry file", async () => {
    await expect(send(runCommand, {})).resolves.toEqual(failed('Error: no file "main.sql"'));
  });

  it("reports a runtime that does not start", async () => {
    // A stand-in for sql.js: the real one also leaves a rejection of its own unhandled when it cannot start.
    const broken = 'var initSqlJs = () => Promise.reject(new Error("no wasm"));';
    await expect(send(runCommand, {}, undefined, broken)).resolves.toEqual(
      failed("the SQL runtime did not start: no wasm"),
    );
  });
});

describe("stdout tests", () => {
  it("passes on matching output, ignoring trailing whitespace", async () => {
    const tests: LabTest[] = [{ testId: "a", kind: "stdout", expectedStdout: `${table}\n  ` }];
    await expect(test(select, tests, seed)).resolves.toEqual([{ testId: "a", passed: true }]);
  });

  it("fails without giving away the expected text", async () => {
    const tests: LabTest[] = [{ testId: "a", kind: "stdout", expectedStdout: "SECRET" }];
    await expect(test(select, tests, seed)).resolves.toEqual([
      { testId: "a", passed: false, message: "stdout did not match" },
    ]);
  });

  it("fails with the SQL error", async () => {
    await expect(test("SELEC 1", [{ testId: "a", kind: "stdout" }])).resolves.toEqual([
      { testId: "a", passed: false, message: 'Error: near "SELEC": syntax error' },
    ]);
  });
});

describe("assert tests", () => {
  const assert = (code: string): LabTest => ({ testId: "a", kind: "assert", code });
  const passed = [{ testId: "a", passed: true }];
  const failedWith = (message: string) => [{ testId: "a", passed: false, message }];
  const remove = "DELETE FROM people WHERE id = 2";

  it.each(["SELECT count(*) = 1 FROM people", "SELECT 'yes'", "SELECT 0; SELECT 1"])("passes on %s", async (code) => {
    await expect(test(remove, [assert(code)], seed)).resolves.toEqual(passed);
  });

  it.each(["SELECT count(*) = 2 FROM people", "SELECT NULL", "SELECT ''", "SELECT 0, 1", "SELECT 1; SELECT 0"])(
    "fails on %s",
    async (code) => {
      await expect(test(remove, [assert(code)], seed)).resolves.toEqual(failedWith("assertion failed"));
    },
  );

  it.each(["SELECT 1 FROM people WHERE 0", "SELECT 1; SELECT 1 WHERE 0", "DELETE FROM people", ""])(
    "says there are no rows for %j",
    async (code) => {
      await expect(test(remove, [assert(code)], seed)).resolves.toEqual(failedWith("assert returned no rows"));
    },
  );

  it("reports a SQL error in the test's code", async () => {
    await expect(test(remove, [assert("SELECT * FROM nope")], seed)).resolves.toEqual(
      failedWith("Error: no such table: nope"),
    );
  });

  it("gives each test its own freshly seeded database", async () => {
    const tests: LabTest[] = [
      { testId: "a", kind: "assert", code: "DELETE FROM people; SELECT 1" },
      { testId: "b", kind: "assert", code: "SELECT count(*) = 2 FROM people" },
    ];
    await expect(test("", tests, seed)).resolves.toEqual([
      { testId: "a", passed: true },
      { testId: "b", passed: true },
    ]);
  });

  it("fails every test when the setup fails", async () => {
    await expect(test("", [assert("SELECT 1")], "CREATE TABLE")).resolves.toEqual(
      failedWith("Error in sqlSetup: incomplete input"),
    );
  });
});
