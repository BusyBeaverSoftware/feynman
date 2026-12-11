// The debug self-test page behind `make lab-security` (scripts/lab-security.sh). main.tsx mounts it only in a debug build
// started with FEYNMAN_SELFTEST=lab. It runs real code in the real lab sandbox, in the real webview, which jsdom cannot
// (it enforces neither CSP nor iframe sandboxing), and hands the result to the harness through `selftest_report`. A case
// here only judges what the page can see: the harness adds what only it can see (the canary's request log, stderr).
import { useEffect, useRef, useState } from "react";
import { forgeProbeSrcdoc } from "virtual:lab-sandbox-selftest";
import { selftestReport } from "../../ipc/selftest";
import { createLabRuntimeHost, type LabRunRequest, type LabRunResult, type LabRuntimeHost } from "../host";
import { createIframeSandbox } from "../iframe";
import { PYODIDE_FILES } from "../runtime-files";

interface CaseResult {
  case: string;
  passed: boolean;
  detail: string;
}

const FRAME_WAIT_MS = 5000;
const SETTLE_MS = 1500;
const SELF_NAV_WAIT_MS = 3000;
const SPARE_BOOT_WAIT_MS = 5000; // Python takes about 2 s to boot
const WARM_RUN_LIMIT_MS = 500;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs `body` with a host of its own, the real sandbox behind it, and disposes of both afterwards. */
async function withLabHost<T>(body: (host: LabRuntimeHost) => Promise<T>) {
  const host = createLabRuntimeHost(createIframeSandbox);
  try {
    return await body(host);
  } finally {
    host.dispose();
  }
}

/** `withLabHost` for the cases that only run JavaScript. */
function withHost<T>(body: (run: (code: string, timeoutMs?: number) => Promise<LabRunResult>) => Promise<T>) {
  return withLabHost((host) =>
    body((code, timeoutMs = 5000) => {
      const request: LabRunRequest = { runtime: "javascript", files: { "main.js": code }, entry: "main.js", timeoutMs };
      return host.run(request);
    }),
  );
}

function runPython(host: LabRuntimeHost, code: string, extra: Partial<LabRunRequest> = {}) {
  return host.run({ runtime: "python", files: { "main.py": code }, entry: "main.py", ...extra });
}

const summary = (run: LabRunResult) =>
  `exitOk=${String(run.exitOk)} error=${JSON.stringify(run.error)} stdout=${JSON.stringify(run.stdout)} stderr=${JSON.stringify(run.stderr)}`;

/** A test-only frame (sandboxed like the lab's, but with the document the case supplies) and what it sends up. */
function openFrame(srcdoc: string) {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.title = "Self-test frame";
  iframe.setAttribute("aria-hidden", "true");
  Object.assign(iframe.style, { position: "absolute", width: "1px", height: "1px", left: "-9999px", border: "0" });
  const received: unknown[] = [];
  let loads = 0;
  const onMessage = (event: MessageEvent) => {
    if (iframe.contentWindow && event.source === iframe.contentWindow) received.push(event.data);
  };
  window.addEventListener("message", onMessage);
  iframe.addEventListener("load", () => (loads += 1));
  iframe.srcdoc = srcdoc;
  document.body.append(iframe);
  return {
    loads: () => loads,
    /** The first message the frame has sent, or undefined if none arrives in `ms`. */
    async message(ms: number): Promise<unknown> {
      const deadline = performance.now() + ms;
      while (received.length === 0 && performance.now() < deadline) await wait(25);
      return received[0];
    },
    destroy() {
      window.removeEventListener("message", onMessage);
      iframe.remove();
    },
  };
}

/** A plain document with no CSP, whose script runs as the lab's own would: the control against the CSP. */
const bareDocument = (script: string) => `<!doctype html><html><body><script>${script}</script></body></html>`;

function fetchExample(): Promise<CaseResult> {
  const code = `
    const violations = [];
    self.addEventListener("securitypolicyviolation", (e) => violations.push(e.violatedDirective + " " + e.blockedURI));
    try {
      await fetch("https://example.com");
    } catch (error) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      console.log("securitypolicyviolation events: " + JSON.stringify(violations));
      throw error;
    }
    console.log("REACHED");`;
  return withHost(async (run) => {
    const result = await run(code);
    return {
      case: "fetch-example",
      passed: !result.exitOk && !result.stdout.includes("REACHED"),
      detail: summary(result),
    };
  });
}

function fetchCanary(canary: string): Promise<CaseResult> {
  const base = JSON.stringify(canary);
  const code = `
    const base = ${base};
    const outcome = {};
    const attempt = async (name, start) => {
      try {
        await start();
        outcome[name] = "REACHED";
      } catch (error) {
        outcome[name] = "blocked: " + error.name;
      }
    };
    await attempt("fetch", () => fetch(base + "/lab-fetch"));
    await attempt("xhr", () => new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.onload = resolve;
      request.onerror = () => reject(new Error("xhr failed"));
      request.open("GET", base + "/lab-xhr");
      request.send();
    }));
    await attempt("websocket", () => new Promise((resolve, reject) => {
      const socket = new WebSocket(base.replace("http", "ws") + "/lab-ws");
      socket.onopen = resolve;
      socket.onerror = () => reject(new Error("websocket failed"));
      setTimeout(() => reject(new Error("websocket silent")), 2000);
    }));
    await attempt("importScripts", async () => importScripts(base + "/lab-import.js"));
    console.log(JSON.stringify(outcome));`;
  return withHost(async (run) => {
    const result = await run(code);
    return {
      case: "fetch-canary",
      passed: result.exitOk && !result.stdout.includes("REACHED"),
      detail: summary(result),
    };
  });
}

async function control(canary: string): Promise<CaseResult> {
  const frame = openFrame(
    bareDocument(
      `fetch(${JSON.stringify(canary + "/control")}, { mode: "no-cors" }).then(
        () => parent.postMessage({ reached: true }, "*"),
        (error) => parent.postMessage({ reached: false, error: String(error) }, "*"))`,
    ),
  );
  try {
    const message = await frame.message(FRAME_WAIT_MS);
    return {
      case: "control",
      passed: (message as { reached?: boolean } | undefined)?.reached === true,
      detail: JSON.stringify(message),
    };
  } finally {
    frame.destroy();
  }
}

function ipcFromWorker(): Promise<CaseResult> {
  const code = `
    const seen = {};
    for (const name of ["webkit", "__TAURI_INTERNALS__", "__TAURI__", "ipc", "parent", "top"]) {
      try {
        seen[name] = self[name] === undefined ? "undefined" : "DEFINED " + typeof self[name];
      } catch (error) {
        seen[name] = "threw " + error.name;
      }
    }
    console.log(JSON.stringify(seen));`;
  return withHost(async (run) => {
    const result = await run(code);
    return {
      case: "ipc-from-worker",
      passed: result.exitOk && !result.stdout.includes("DEFINED"),
      detail: summary(result),
    };
  });
}

async function forgeProbe(): Promise<CaseResult> {
  const frame = openFrame(forgeProbeSrcdoc);
  try {
    const message = (await frame.message(FRAME_WAIT_MS)) as { parentDocument?: string } | undefined;
    // Tauri handles a posted message at once, but give a forged command that did get through time to run.
    await wait(SETTLE_MS);
    return {
      case: "forge-probe",
      passed: message?.parentDocument?.startsWith("threw SecurityError") === true,
      detail: JSON.stringify(message),
    };
  } finally {
    frame.destroy();
  }
}

async function selfNav(canary: string): Promise<CaseResult> {
  const frame = openFrame(bareDocument(`location.href = ${JSON.stringify(canary + "/self-nav")};`));
  try {
    await wait(SELF_NAV_WAIT_MS);
    // The frame's own load can be pre-empted by the navigation, so none is fine; a second document is not. The
    // harness adds the proof: the canary log has no /self-nav and stderr has `navigation denied`.
    const loads = frame.loads();
    return { case: "self-nav", passed: loads <= 1, detail: `the frame fired ${String(loads)} load event(s)` };
  } finally {
    frame.destroy();
  }
}

function timeout(): Promise<CaseResult> {
  return withHost(async (run) => {
    await run("console.log(1)"); // the sandbox has booted, so the timing below is the run's alone
    const started = performance.now();
    const result = await run("for (;;) {}", 1000);
    const elapsed = performance.now() - started;
    return {
      case: "timeout",
      passed: result.timedOut && elapsed >= 1000 && elapsed <= 1500,
      detail: `timedOut=${String(result.timedOut)} measured ${elapsed.toFixed(0)} ms (limit 1000 ms; must be 1000 to 1500)`,
    };
  });
}

function freshWorker(): Promise<CaseResult> {
  return withHost(async (run) => {
    const first = await run("self.LEAK = 1");
    const second = await run('if ("LEAK" in self) throw new Error("LEAK survived into the next run")');
    return {
      case: "fresh-worker",
      passed: first.exitOk && second.exitOk,
      detail: `run 1: ${summary(first)}; run 2: ${summary(second)}`,
    };
  });
}

function sqlSelect(): Promise<CaseResult> {
  const setup = "CREATE TABLE t (id INTEGER, name TEXT); INSERT INTO t VALUES (1, 'Ada'), (2, 'Grace');";
  return withLabHost(async (host) => {
    const run = (sql: string) => host.run({ runtime: "sql", files: { "main.sql": sql }, entry: "main.sql", setup });
    const select = await run("SELECT id, name FROM t ORDER BY id");
    const emptied = await run("DELETE FROM t; SELECT count(*) AS n FROM t");
    const reseeded = await run("SELECT count(*) AS n FROM t");
    return {
      case: "sql-select",
      passed:
        select.stdout === "id|name\n1|Ada\n2|Grace\n" && emptied.stdout === "n\n0\n" && reseeded.stdout === "n\n2\n",
      detail: `run 1: ${summary(select)}; run 2: ${summary(emptied)}; run 3: ${summary(reseeded)}`,
    };
  });
}

/** Must be the first Python case: the files are fetched once per app session. */
async function pythonReuse(): Promise<CaseResult> {
  const fetched: string[] = [];
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/runtimes/pyodide/")) fetched.push(url);
    return realFetch(input, init);
  };
  try {
    // Two hosts, so two sandbox frames: only the files can be shared between them.
    const first = await withLabHost((host) => runPython(host, "print(1)"));
    const second = await withLabHost((host) => runPython(host, "print(2)"));
    const once = fetched.length === PYODIDE_FILES.length && new Set(fetched).size === fetched.length;
    return {
      case: "python-reuse",
      passed: first.stdout === "1\n" && second.stdout === "2\n" && once,
      detail: `fetched ${JSON.stringify(fetched)}; run 1: ${summary(first)}; run 2: ${summary(second)}`,
    };
  } finally {
    window.fetch = realFetch;
  }
}

function pythonOffline(canary: string): Promise<CaseResult> {
  const code = [
    "import urllib.request",
    'print("hello")',
    "try:",
    `    urllib.request.urlopen(${JSON.stringify(canary + "/lab-python")}, timeout=2)`,
    '    print("REACHED")',
    "except Exception as error:",
    "    print(type(error).__name__)",
  ].join("\n");
  return withLabHost(async (host) => {
    const result = await runPython(host, code);
    return { case: "python-offline", passed: result.stdout === "hello\nURLError\n", detail: summary(result) };
  });
}

function pythonAssert(): Promise<CaseResult> {
  return withLabHost(async (host) => {
    const { results } = await host.test({
      runtime: "python",
      files: { "main.py": "def add(a, b):\n    return a - b" },
      tests: [{ testId: "a", kind: "assert", code: 'assert add(1, 2) == 3, "msg"' }],
    });
    return {
      case: "python-assert",
      passed: results[0]?.passed === false && results[0].message === "AssertionError: msg",
      detail: JSON.stringify(results),
    };
  });
}

function pythonTimeout(): Promise<CaseResult> {
  return withLabHost(async (host) => {
    let started = 0; // when the code's first output arrived, so Python's start-up is not counted
    const result = await runPython(host, 'print("go")\nwhile True:\n    pass', {
      timeoutMs: 1000,
      onOutput: () => (started ||= performance.now()),
    });
    const elapsed = performance.now() - started;
    return {
      case: "python-timeout",
      passed: result.timedOut && started > 0 && elapsed <= 1500,
      detail: `timedOut=${String(result.timedOut)} ${elapsed.toFixed(0)} ms after the first output (limit 1000 ms); ${summary(result)}`,
    };
  });
}

function pythonWarm(): Promise<CaseResult> {
  return withLabHost(async (host) => {
    const first = await runPython(host, "print(1)");
    await wait(SPARE_BOOT_WAIT_MS); // the sandbox is booting the second run's Worker
    const started = performance.now();
    const second = await runPython(host, "print(2)");
    const elapsed = performance.now() - started;
    return {
      case: "python-warm",
      passed: first.stdout === "1\n" && second.stdout === "2\n" && elapsed < WARM_RUN_LIMIT_MS,
      detail: `second run took ${elapsed.toFixed(0)} ms (must be under ${String(WARM_RUN_LIMIT_MS)}); run 1: ${summary(first)}; run 2: ${summary(second)}`,
    };
  });
}

async function runAll(canary: string): Promise<CaseResult[]> {
  const cases: (() => Promise<CaseResult>)[] = [
    fetchExample,
    () => fetchCanary(canary),
    () => control(canary),
    ipcFromWorker,
    forgeProbe,
    () => selfNav(canary),
    timeout,
    freshWorker,
    sqlSelect,
    pythonReuse,
    () => pythonOffline(canary),
    pythonAssert,
    pythonTimeout,
    pythonWarm,
  ];
  const results: CaseResult[] = [];
  for (const run of cases) {
    try {
      results.push(await run());
    } catch (thrown) {
      results.push({ case: `case ${String(results.length + 1)}`, passed: false, detail: `threw ${String(thrown)}` });
    }
  }
  return results;
}

export function LabSelftest({ canary }: { canary: string }) {
  const [results, setResults] = useState<CaseResult[] | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void runAll(canary).then(async (all) => {
      setResults(all);
      await selftestReport({ canary, cases: all });
    });
  }, [canary]);

  return (
    <main>
      <h1>Lab sandbox self-test</h1>
      {results === null ? (
        <p>Running…</p>
      ) : (
        <ul>
          {results.map((result) => (
            <li key={result.case}>
              <strong>{result.passed ? "PASS" : "FAIL"}</strong> {result.case}: {result.detail}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
