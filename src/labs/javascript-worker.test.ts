// @vitest-environment node
// The Worker harness: the real worker source, started the way boot.js starts it, against a stubbed `self`. It covers
// neither the CSP nor a real Worker.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLabRuntimeHost } from "./host";
import type { HostToSandbox, LabTest } from "./protocol";
import { FakeSandbox } from "./testing";
import { transpileTypeScript } from "./transpile";

type Command = Extract<HostToSandbox, { t: "run" | "test" }>;
interface WorkerSelf {
  postMessage: (msg: object) => void;
  onmessage: ((event: { data: { command: Command; files: Record<string, string> } }) => Promise<void>) | null;
}

const source = readFileSync(path.join(process.cwd(), "src/labs/sandbox/javascript-worker.js"), "utf8");

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What the worker posts in answer to `command`. */
async function send(command: Command, files: Record<string, string>): Promise<object[]> {
  const posted: object[] = [];
  const self: WorkerSelf = { postMessage: (msg) => posted.push(msg), onmessage: null };
  vi.stubGlobal("self", self);
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the worker source is the point
  const start = new Function(`${source}\nnew Function("(" + javascriptWorker.toString() + ")();")();`) as () => void;
  start();
  if (!self.onmessage) throw new Error("the worker did not listen");
  await self.onmessage({ data: { command, files } });
  return posted;
}

function run(files: Record<string, string>, { entry = "main.js", stdin }: { entry?: string; stdin?: string } = {}) {
  return send({ t: "run", runId: "r", entry, stdin, timeoutMs: 1000 }, files);
}

async function test(files: Record<string, string>, tests: LabTest[]) {
  const [done] = await send({ t: "test", runId: "r", tests, timeoutMs: 1000 }, files);
  return (done as { results: unknown }).results;
}

const out = (chunk: string) => ({ t: "stdout", chunk });
const err = (chunk: string) => ({ t: "stderr", chunk });
const ok = { t: "run-done", exitOk: true };

describe("run", () => {
  it("delivers console output to onOutput in call order", async () => {
    const frame = new FakeSandbox();
    const host = createLabRuntimeHost(() => frame);
    const onOutput = vi.fn();
    const files = { "main.js": 'console.log("a"); console.error("b"); console.log("c")' };
    const result = host.run({ runtime: "javascript", files, entry: "main.js", onOutput });
    frame.bootReady();
    await vi.waitFor(() => {
      expect(frame.posted).toHaveLength(2);
    });

    // Stands in for boot.js, which forwards the Worker's messages under the run's id.
    for (const msg of await run(files)) frame.emit({ ...msg, runId: "run-1", durationMs: 1 });

    await expect(result).resolves.toMatchObject({ stdout: "a\nc\n", stderr: "b\n", exitOk: true });
    expect(onOutput.mock.calls).toEqual([
      ["stdout", "a\n"],
      ["stderr", "b\n"],
      ["stdout", "c\n"],
    ]);
  });

  it("sends log, info and debug to stdout, and warn and error to stderr", async () => {
    const code = "console.info(1); console.debug(2); console.warn(3)";
    await expect(run({ "main.js": code })).resolves.toEqual([out("1\n"), out("2\n"), err("3\n"), ok]);
  });

  it("joins arguments with spaces, as JSON where it can", async () => {
    const code = `
      const loop = {}; loop.self = loop;
      console.log("s", 1, true, null, { a: [1] });
      console.log(undefined, Symbol("x"), 10n, loop);
      console.log();
    `;
    await expect(run({ "main.js": code })).resolves.toEqual([
      out('s 1 true null {"a":[1]}\n'),
      out("undefined Symbol(x) 10 [object Object]\n"),
      out("\n"),
      ok,
    ]);
  });

  it("gives the code `stdin` as a string, empty when there is none", async () => {
    const files = { "main.js": "console.log(typeof stdin, stdin)" };
    await expect(run(files, { stdin: "x\ny" })).resolves.toEqual([out("string x\ny\n"), ok]);
    await expect(run(files)).resolves.toEqual([out("string \n"), ok]);
  });

  it("runs the files as one script, in path order with the entry last", async () => {
    const files = {
      "a.js": "console.log(shared)",
      "c.js": 'console.log("c") // a trailing comment',
      "b.js": 'const shared = "from b"; console.log("b")',
    };
    await expect(run(files, { entry: "a.js" })).resolves.toEqual([out("b\n"), out("c\n"), out("from b\n"), ok]);
  });

  it("waits for top-level await", async () => {
    const code = 'await new Promise((resolve) => setTimeout(resolve, 0)); console.log("later")';
    await expect(run({ "main.js": code })).resolves.toEqual([out("later\n"), ok]);
  });

  it.each([
    ['throw new RangeError("too big")', "RangeError: too big"],
    ['throw "bare"', "bare"],
    ['await Promise.reject(new Error("later"))', "Error: later"],
  ])("reports %s on stderr and as the error", async (code, error) => {
    await expect(run({ "main.js": code })).resolves.toEqual([
      err(`${error}\n`),
      { t: "run-done", exitOk: false, error },
    ]);
  });

  it.each(['import x from "./other.js"', "export const x = 1", "const = 1"])(
    "reports %s as a SyntaxError",
    async (code) => {
      const posted = await run({ "main.js": code });
      expect(posted.at(-1)).toMatchObject({ exitOk: false, error: expect.stringMatching(/^SyntaxError: /) as string });
    },
  );

  it("reports a missing entry", async () => {
    const error = 'Error: no file "gone.js"';
    await expect(run({ "main.js": "" }, { entry: "gone.js" })).resolves.toEqual([
      err(`${error}\n`),
      { t: "run-done", exitOk: false, error },
    ]);
  });
});

describe("stdout tests", () => {
  const files = { "main.js": 'console.log("got " + stdin + "  "); console.error("noise"); console.log()' };

  it("pass when stdout matches apart from trailing whitespace, and post no output", async () => {
    const posted = await send(
      {
        t: "test",
        runId: "r",
        tests: [{ testId: "a", kind: "stdout", stdin: "1", expectedStdout: "got 1\n\n\n" }],
        timeoutMs: 1000,
      },
      files,
    );
    expect(posted).toEqual([{ t: "test-done", results: [{ testId: "a", passed: true }] }]);
  });

  it("fail with `stdout did not match` otherwise", async () => {
    await expect(
      test(files, [
        { testId: "a", kind: "stdout", stdin: "1", expectedStdout: "got 2" },
        { testId: "b", kind: "stdout", stdin: "1", expectedStdout: " got 1" },
        { testId: "c", kind: "stdout" },
      ]),
    ).resolves.toEqual(["a", "b", "c"].map((testId) => ({ testId, passed: false, message: "stdout did not match" })));
  });

  it("fail with the error when the code throws", async () => {
    await expect(
      test({ "main.js": 'throw new Error("boom")' }, [{ testId: "a", kind: "stdout", expectedStdout: "" }]),
    ).resolves.toEqual([{ testId: "a", passed: false, message: "Error: boom" }]);
  });
});

describe("assert tests", () => {
  const files = { "main.js": "let count = 0; const add = (a, b) => a + b // no newline" };

  it("pass when the code returns and fail with its message when it throws", async () => {
    await expect(
      test(files, [
        { testId: "a", kind: "assert", code: 'if (add(1, 2) !== 3) throw new Error("bad sum")' },
        { testId: "b", kind: "assert", code: 'throw new Error("expected 4")' },
        { testId: "c", kind: "assert", code: "missing()" },
      ]),
    ).resolves.toEqual([
      { testId: "a", passed: true },
      { testId: "b", passed: false, message: "Error: expected 4" },
      { testId: "c", passed: false, message: "ReferenceError: missing is not defined" },
    ]);
  });

  it("run each test in a fresh scope", async () => {
    const code = 'count += 1; if (count !== 1) throw new Error("shared")';
    await expect(
      test(files, [
        { testId: "a", kind: "assert", code },
        { testId: "b", kind: "assert", code },
      ]),
    ).resolves.toEqual([
      { testId: "a", passed: true },
      { testId: "b", passed: true },
    ]);
  });
});

describe("transpiled TypeScript", () => {
  async function transpile(files: Record<string, string>, tests?: LabTest[]) {
    const result = await transpileTypeScript(files, tests);
    if (!result.ok) throw new Error(result.error);
    return result;
  }

  it("runs", async () => {
    const { files } = await transpile({ "main.ts": "const n: number = 2; console.log(n * 3)" });
    await expect(run(files, { entry: "main.ts" })).resolves.toEqual([out("6\n"), ok]);
  });

  it("runs typed assert tests against typed files", async () => {
    const { files, tests } = await transpile({ "main.ts": "interface P { n: number } const p: P = { n: 1 }" }, [
      { testId: "a", kind: "assert", code: 'const n: number = p.n; if (n !== 1) throw new Error("n")' },
    ]);
    await expect(test(files, tests)).resolves.toEqual([{ testId: "a", passed: true }]);
  });
});
