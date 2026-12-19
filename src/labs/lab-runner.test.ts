// @vitest-environment node
// lab_runner.py against the real Pyodide from node_modules, which Node reads from disk. `fetch` throws throughout, so
// nothing can be downloaded. It covers neither the Worker nor the sandbox: `make lab-security` does.
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadPyodide, type PyodideInterface } from "pyodide";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { LabTest } from "./protocol";

let python: PyodideInterface;
const output = { stdout: "", stderr: "" };

beforeAll(async () => {
  vi.stubGlobal("fetch", (url: unknown) => Promise.reject(new TypeError(`network disabled: ${String(url)}`)));
  python = await loadPyodide();
  // As python-worker.js does, with a streaming decoder per stream.
  for (const stream of ["stdout", "stderr"] as const) {
    const decoder = new TextDecoder();
    const handler = {
      write: (bytes: Uint8Array) => {
        output[stream] += decoder.decode(bytes, { stream: true });
        return bytes.length;
      },
    };
    if (stream === "stdout") python.setStdout(handler);
    else python.setStderr(handler);
  }
  python.runPython(readFileSync(path.join(process.cwd(), "src/labs/sandbox/lab_runner.py"), "utf8"));
}, 60_000);

afterAll(() => {
  vi.unstubAllGlobals();
});

interface PyResult {
  toJs(options: { dict_converter: typeof Object.fromEntries }): unknown;
}

function call(name: string, ...args: unknown[]): unknown {
  const globals = python.globals as unknown as { get(key: string): (...a: unknown[]) => PyResult };
  const fn = globals.get(name);
  return fn(...args).toJs({ dict_converter: Object.fromEntries });
}

function run(source: string | Record<string, string>, { stdin = "", entry = "main.py" } = {}) {
  output.stdout = "";
  output.stderr = "";
  const files = typeof source === "string" ? { "main.py": source } : source;
  const result = call("run_lab", python.toPy(files), entry, stdin) as { exitOk: boolean; error?: string };
  return { ...result, ...output };
}

/** `entry: null` sends no entry. */
function test(source: string | Record<string, string>, tests: LabTest[], entry: string | null = "main.py") {
  const files = typeof source === "string" ? { "main.py": source } : source;
  return call("test_lab", python.toPy(files), entry ?? undefined, python.toPy(tests));
}

const assertion = (code: string, testId = "a"): LabTest => ({ testId, kind: "assert", code });
const passed = (testId = "a") => ({ testId, passed: true });
const failed = (message: string, testId = "a") => ({ testId, passed: false, message });

describe("run_lab", () => {
  it("prints, with and without a final newline", () => {
    expect(run("print('hello')\nprint('no newline', end='')")).toEqual({
      exitOk: true,
      stdout: "hello\nno newline",
      stderr: "",
    });
  });

  it("keeps non-ASCII text whole", () => {
    expect(run("print('é » 🐍' * 3000)").stdout).toBe("é » 🐍".repeat(3000) + "\n");
  });

  it("reads stdin line by line, then raises EOFError", () => {
    const source = "print(input('name? '))\nprint(int(input()) * 2)\ninput()";
    const result = run(source, { stdin: "Ada\n21\n" });
    expect(result.stdout).toBe("name? Ada\n42\n");
    expect(result.error).toMatch(/^EOFError/);
  });

  it("writes stderr apart from stdout", () => {
    expect(run("import sys\nprint('oops', file=sys.stderr)")).toMatchObject({ stdout: "", stderr: "oops\n" });
  });

  it("reports an exception with a traceback of the lab's own frames only", () => {
    const result = run("def f():\n    raise ValueError('boom')\nf()");
    expect(result).toMatchObject({ exitOk: false, error: "ValueError: boom" });
    expect(result.stderr).toContain('Traceback (most recent call last):\n  File "main.py", line 3, in <module>');
    expect(result.stderr).toContain('File "main.py", line 2, in f');
    expect(result.stderr).toMatch(/ValueError: boom\n$/);
    expect(result.stderr).not.toContain("lab_runner");
    expect(result.stderr).not.toContain("<exec>");
  });

  it("shows paths in imported files, and in chained errors, relative to the lab folder", () => {
    const result = run({
      "main.py": "import helper\ntry:\n    helper.f()\nexcept KeyError:\n    raise ValueError('boom')",
      "helper.py": "def f():\n    {}['missing']\n",
    });
    expect(result.stderr).toContain('File "helper.py", line 2, in f');
    expect(result.stderr).toContain("During handling of the above exception");
    expect(result.stderr).not.toContain("/home/pyodide");
  });

  it("reports a syntax error with its file and line", () => {
    const result = run("def (:\n");
    expect(result.exitOk).toBe(false);
    expect(result.error).toMatch(/^SyntaxError: /);
    expect(result.stderr).toContain('File "main.py", line 1');
    expect(result.stderr).not.toContain("Traceback");
  });

  it.each([
    ["sys.exit()", true],
    ["sys.exit(0)", true],
    ["sys.exit(1)", false],
  ])("treats %s as exitOk %s", (statement, exitOk) => {
    expect(run(`import sys\n${statement}`)).toMatchObject({ exitOk, stderr: "" });
  });

  it("prints the message of sys.exit('message') to stderr", () => {
    expect(run("import sys\nsys.exit('giving up')")).toMatchObject({ exitOk: false, stderr: "giving up\n" });
  });

  it("runs the entry as __main__ and imports the other files, folders included", () => {
    const files = {
      "main.py": "import helper\nfrom pkg import deep\nif __name__ == '__main__':\n    print(helper.N + deep.N)",
      "helper.py": "N = 1",
      "pkg/deep.py": "N = 2",
    };
    expect(run(files)).toMatchObject({ exitOk: true, stdout: "3\n" });
    // The next run sees the new contents, not the modules imported before.
    expect(run({ ...files, "helper.py": "N = 10", "pkg/deep.py": "N = 20" }).stdout).toBe("30\n");
  });

  it("can use dataclasses, which look their module up by name", () => {
    const source = "from dataclasses import dataclass\n@dataclass\nclass P:\n    x: int\nprint(P(1))";
    expect(run(source).stdout).toBe("P(x=1)\n");
  });

  it("fails for a missing entry file", () => {
    expect(run("", { entry: "other.py" })).toMatchObject({
      exitOk: false,
      error: 'FileNotFoundError: no file "other.py"',
    });
  });

  it.each(["numpy", "micropip"])("has no package %s", (name) => {
    expect(run(`import ${name}`).error).toMatch(/^ModuleNotFoundError: /);
  });
});

describe("test_lab", () => {
  const add = "def add(a, b):\n    return a - b\n";

  it("reports a failing assert with its message", () => {
    expect(test(add, [assertion("assert add(1, 2) == 3, f'add(1, 2) returned {add(1, 2)}'")])).toEqual([
      failed("AssertionError: add(1, 2) returned -1"),
    ]);
  });

  it("reports a bare assert, and any other exception, by its type", () => {
    expect(test(add, [assertion("assert add(1, 2) == 3"), assertion("missing", "b")])).toEqual([
      failed("AssertionError"),
      failed("NameError: name 'missing' is not defined", "b"),
    ]);
  });

  it("runs assert tests against the learner's names, without the __main__ block", () => {
    const source = "def two():\n    return 2\nif __name__ == '__main__':\n    raise RuntimeError('ran')\n";
    expect(test(source, [assertion("assert two() == 2\nassert __name__ == 'main'")])).toEqual([passed()]);
  });

  it("compares stdout for a stdout test, with the test's stdin, ignoring trailing space", () => {
    const source = "if __name__ == '__main__':\n    print(input().upper())";
    expect(
      test(source, [
        { testId: "a", kind: "stdout", stdin: "hi\n", expectedStdout: "HI" },
        { testId: "b", kind: "stdout", stdin: "hi\n", expectedStdout: "SECRET" },
      ]),
    ).toEqual([passed(), failed("stdout did not match", "b")]);
  });

  it("counts sys.exit() as success for a stdout test but not for an assert test", () => {
    const source = "import sys\nprint(1)\nsys.exit()";
    expect(
      test(source, [{ testId: "a", kind: "stdout", expectedStdout: "1" }, assertion("assert False", "b")]),
    ).toEqual([passed(), failed("SystemExit", "b")]);
  });

  it("gives every test fresh globals and freshly imported files", () => {
    const files = { "main.py": "import helper\nseen = []\n", "helper.py": "items = []\n" };
    const code = "assert seen == [] and helper.items == []\nseen.append(1)\nhelper.items.append(1)\n";
    expect(test(files, [assertion(code), assertion(code, "b")])).toEqual([passed(), passed("b")]);
  });

  it("reports an entry that does not run as the failure of each test", () => {
    expect(test("raise ValueError('boom')", [assertion("pass")])).toEqual([failed("ValueError: boom")]);
  });

  it("takes the only Python file as the entry when none is named", () => {
    expect(test({ "solution.py": "x = 1", "data.txt": "" }, [assertion("assert x == 1")], null)).toEqual([passed()]);
  });

  it("fails every test when there is no entry to take", () => {
    expect(test({ "a.py": "", "b.py": "" }, [assertion("pass")], null)).toEqual([failed("no entry file")]);
    expect(test("", [assertion("pass")], "gone.py")).toEqual([failed('no file "gone.py"')]);
  });
});
