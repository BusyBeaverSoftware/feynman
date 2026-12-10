#!/usr/bin/env python3
"""ISSUE-036 spike: Pyodide 314.0.8 inside the lab sandbox (opaque srcdoc iframe + blob Worker) in WebKitGTK 4.1.

Usage (inside a private virtual session, optionally with no network namespace):
  unshare -rn kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --width 800 --height 600 \
    --exit-with-session "python3 -I spike_pyodide.py <pyodide npm package dir>"

The host page reads the Pyodide files from a tauri:// scheme (as the app would from its own assets), posts them into
the sandbox frame once, and the frame starts a fresh blob Worker per run. Inside the Worker nothing is fetched: a
fetch shim answers Pyodide's own requests for the wasm and the stdlib from the posted bytes, `lockFileContents` and
`createPyodideModule` replace the lock-file fetch and the asm.mjs import. Each variant has its own frame and CSP.
Prints one JSON object.
"""
import base64
import hashlib
import json
import sys

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gio, GLib, Gtk, WebKit2  # noqa: E402

DIST = sys.argv[1]
SOAK = len(sys.argv) > 2 and sys.argv[2] == "soak"

# Runs inside the Worker. `d` carries the runtime files and one Python program.
RUNNER = r"""
const post = (m) => postMessage(m);
onmessage = async (e) => {
  const d = e.data;
  const t0 = performance.now();
  const out = { stdout: "", stderr: "" };
  const BASE = "https://pyodide.invalid/";
  const files = { [BASE + "pyodide.asm.wasm"]: d.wasm, [BASE + "python_stdlib.zip"]: d.stdlib };
  const realFetch = globalThis.fetch;
  out.fetched = [];
  globalThis.fetch = async (u) => {
    const k = String(u);
    out.fetched.push(k);
    if (files[k]) {
      const ct = k.endsWith(".wasm") ? "application/wasm" : "application/zip";
      return new Response(files[k], { headers: { "Content-Type": ct } });
    }
    throw new TypeError("network disabled: " + k);
  };
  if (d.mod) {
    WebAssembly.instantiateStreaming = async (_resp, imports) =>
      ({ module: d.mod, instance: await WebAssembly.instantiate(d.mod, imports) });
  }
  try {
    const asmUrl = URL.createObjectURL(new Blob([d.asm], { type: "text/javascript" }));
    const pyUrl = URL.createObjectURL(new Blob([d.pyodideMjs], { type: "text/javascript" }));
    const { default: createPyodideModule } = await import(asmUrl);
    const { loadPyodide } = await import(pyUrl);
    const t1 = performance.now();
    const py = await loadPyodide({
      indexURL: BASE, stdLibURL: BASE + "python_stdlib.zip",
      lockFileContents: d.lock, packageBaseUrl: BASE, createPyodideModule,
    });
    const t2 = performance.now();
    const dec = new TextDecoder();
    py.setStdout({ write: (b) => { out.stdout += dec.decode(b); return b.length; } });
    py.setStderr({ write: (b) => { out.stderr += dec.decode(b); return b.length; } });
    const stdinLines = (d.stdin ?? "").split(/(?<=\n)/);
    py.setStdin({ stdin: () => (stdinLines.length ? stdinLines.shift() : undefined) });
    out.initMs = t2 - t1; out.importMs = t1 - t0;
    if (d.preboot) {
      // Pre-warmed mode: report booted, then wait for the code in a second message.
      post({ booted: true, bootMs: t2 - t0 });
      const next = await new Promise((r) => { onmessage = (m) => r(m.data); });
      d.code = next.code;
    }
    const tc = performance.now();
    if (d.loop) post({ looping: true });
    try {
      const r = await py.runPythonAsync(d.code);
      out.result = r === undefined ? null : String(r);
      out.ok = true;
    } catch (x) {
      out.ok = false;
      out.errorType = x?.type ?? x?.constructor?.name;
      out.error = String(x?.message ?? x).slice(-600);
    }
    out.runMs = performance.now() - tc;
    try { await realFetch("https://example.com/"); out.realFetch = "RESOLVED"; } catch (x) { out.realFetch = "REJECT " + x; }
  } catch (x) {
    out.ok = false; out.loadError = String(x); out.stack = String(x?.stack).slice(0, 600);
  }
  out.totalMs = performance.now() - t0;
  post(out);
};
"""

PROGRAMS = {
    "hello": "import sys, platform\nprint('hello from', sys.version.split()[0], platform.system())\nprint('no newline', end='')",
    "stdin": "name = input('name? ')\nn = int(input())\nprint(f'hi {name}', n * 2)",
    "assert_msg": "def add(a, b):\n    return a - b\nassert add(1, 2) == 3, f'add(1, 2) returned {add(1, 2)}'",
    "assert_bare": "x = 2\nassert x == 3",
    "stderr": "import sys\nprint('to stderr', file=sys.stderr)\nraise ValueError('boom')",
    "urllib": "import urllib.request\nurllib.request.urlopen('http://example.com').read()",
    "pyfetch": "from pyodide.http import pyfetch\nawait pyfetch('https://example.com/')",
    "js_fetch": "import js\nawait js.fetch('https://example.com/')",
    "numpy": "import numpy",
    "micropip": "import micropip",
    "stdlib": "import json, re, math, random, collections, dataclasses, itertools, functools, unittest, decimal, fractions, statistics, heapq, bisect, typing, datetime, textwrap, string\nprint('stdlib ok')",
    "recursion": "def f(n):\n    return f(n + 1)\nf(0)",
    "deep_ok": "import sys\nsys.setrecursionlimit(2000)\ndef f(n):\n    return 0 if n == 0 else 1 + f(n - 1)\nprint(f(900))",
    "socket": "import socket\ns = socket.create_connection(('93.184.216.34', 80), timeout=1)",
}

BOOT = r"""
(function () {
const send = (m) => parent.postMessage(m, '*');
const RUNNER = %RUNNER%;
addEventListener('securitypolicyviolation', (e) => send({ csp: e.violatedDirective + ' ' + e.blockedURI }));
let rt;
let mod;
let url;
let workerType;
function runOnce(msg) {
  return new Promise((res) => {
    const t = performance.now();
    let w;
    try { w = new Worker(url, { type: workerType }); } catch (x) { res({ ok: false, error: 'new Worker ' + x }); return; }
    const done = (r) => { r.wallMs = performance.now() - t; w.terminate(); res(r); };
    w.onmessage = (e) => {
      if (e.data && e.data.looping) {
        // Kill a Python busy loop, then prove the frame can still start a fresh run.
        setTimeout(() => {
          const k = performance.now(); w.terminate();
          res({ killed: true, terminateMs: performance.now() - k, loopedForMs: performance.now() - t });
        }, 1000);
        return;
      }
      done(e.data);
    };
    w.onerror = (e) => done({ ok: false, error: 'worker error ' + e.message });
    try { w.postMessage(msg); } catch (x) { done({ ok: false, error: 'post ' + x }); }
    setTimeout(() => done({ ok: false, error: 'timeout 20s' }), 20000);
  });
}
onmessage = async (ev) => {
  if (ev.source !== parent) return;
  const d = ev.data;
  rt = d.rt; workerType = d.workerType;
  const out = { mode: d.mode, workerType, runs: {} };
  if (d.mode === 'module') {
    const t = performance.now();
    try { mod = await WebAssembly.compile(rt.wasm); out.frameCompileMs = performance.now() - t; }
    catch (x) { out.frameCompileErr = String(x); }
  }
  url = URL.createObjectURL(new Blob([RUNNER], { type: 'text/javascript' }));
  const base = { asm: rt.asm, pyodideMjs: rt.pyodideMjs, lock: rt.lock, stdlib: rt.stdlib };
  if (d.mode === 'module') base.mod = mod; else base.wasm = rt.wasm;
  // The wasm bytes are needed by the fetch shim even with a precompiled module only if instantiateStreaming is
  // called; the shim replaces it, but Pyodide still fetches the URL first, so pass the bytes in both modes.
  base.wasm = rt.wasm;
  for (const [name, code, stdin] of d.programs) {
    out.runs[name] = await runOnce({ ...base, code, stdin });
  }
  out.repeatHello = [];
  for (let i = 0; i < (d.repeats || 3); i++) {
    const r = await runOnce({ ...base, code: d.programs[0][1] });
    out.repeatHello.push({ ok: r.ok, importMs: r.importMs, initMs: r.initMs, totalMs: r.totalMs, wallMs: r.wallMs });
  }
  if (d.preboot) {
    // Boot a Worker ahead of time, then time only code -> output.
    out.prebooted = [];
    for (let i = 0; i < 3; i++) {
      out.prebooted.push(await new Promise((res) => {
        const w = new Worker(url, { type: workerType });
        let sent;
        w.onmessage = (e) => {
          if (e.data.booted) { setTimeout(() => { sent = performance.now(); w.postMessage({ code: "print('warm')" }); }, 200); return; }
          res({ ok: e.data.ok, stdout: e.data.stdout, bootMs: e.data.initMs, codeToDoneMs: performance.now() - sent }); w.terminate();
        };
        w.postMessage({ ...base, code: '', preboot: true });
      }));
    }
  }
  out.kill = await runOnce({ ...base, code: 'while True:\n    pass', loop: true });
  const after = await runOnce({ ...base, code: 'print(6 * 7)' });
  out.afterKill = { ok: after.ok, stdout: after.stdout, wallMs: after.wallMs };
  URL.revokeObjectURL(url);
  send(out);
};
send({ ready: true });
})();
""".replace("%RUNNER%", json.dumps(RUNNER))

H = "'sha256-" + base64.b64encode(hashlib.sha256(BOOT.encode()).digest()).decode() + "'"
SPEC = f"default-src 'none'; script-src {H} 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'"
WASMONLY = f"default-src 'none'; script-src {H} 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'none'"


def srcdoc(csp):
    return (
        f'<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="{csp}"></head>'
        f"<body><script>{BOOT}</script></body></html>"
    )


VARIANTS = [
    # name, wasm mode, worker type, csp
    ("module-worker/bytes/spec-csp", "bytes", "module", SPEC),
    ("module-worker/precompiled/spec-csp", "module", "module", SPEC),
    ("classic-worker/bytes/spec-csp", "bytes", "classic", SPEC),
    ("module-worker/bytes/wasm-unsafe-eval-only", "bytes", "module", WASMONLY),
]
HOST = """<!doctype html><html><body><script>
const ipc = (m) => window.webkit.messageHandlers.ipc.postMessage(JSON.stringify(m));
const VARIANTS = %VARIANTS%;
const PROGRAMS = %PROGRAMS%;
const results = { csp: [], hostFetch: {} };
(async () => {
  const t = performance.now();
  const get = async (f) => (await fetch('/' + f)).arrayBuffer();
  const wasm = new Uint8Array(await get('pyodide.asm.wasm'));
  const stdlib = new Uint8Array(await get('python_stdlib.zip'));
  const dec = new TextDecoder();
  const asm = dec.decode(await get('pyodide.asm.mjs'));
  const pyodideMjs = dec.decode(await get('pyodide.mjs'));
  const lock = dec.decode(await get('pyodide-lock.json'));
  results.hostFetch = { ms: performance.now() - t, bytes: wasm.length + stdlib.length + asm.length + pyodideMjs.length + lock.length };
  for (const [name, mode, workerType, doc] of VARIANTS) {
    results[name] = await new Promise((res) => {
      const f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts');
      f.srcdoc = doc;
      const t0 = performance.now();
      const on = (e) => {
        if (e.source !== f.contentWindow) return;
        if (e.data.csp) { results.csp.push(name + ': ' + e.data.csp); return; }
        if (e.data.ready) {
          const tp = performance.now();
          f.contentWindow.postMessage({ mode, workerType, programs: PROGRAMS, repeats: %REPEATS%, preboot: true,
            rt: { wasm: wasm.slice(), stdlib: stdlib.slice(), asm, pyodideMjs, lock } }, '*');
          results.postMs = results.postMs || performance.now() - tp;
          return;
        }
        removeEventListener('message', on); f.remove();
        e.data.frameTotalMs = performance.now() - t0;
        res(e.data);
      };
      addEventListener('message', on);
      document.body.appendChild(f);
      setTimeout(() => { removeEventListener('message', on); f.remove(); res('variant timeout'); }, 400000);
    });
  }
  ipc(results);
})();
</script></body></html>"""
if SOAK:
    VARIANTS = VARIANTS[:1]
    PROGRAMS = {"hello": PROGRAMS["hello"]}
HOST = (
    HOST.replace("%REPEATS%", "40" if SOAK else "3").replace("%VARIANTS%", json.dumps([[n, m, w, srcdoc(c)] for n, m, w, c in VARIANTS]).replace("</", "<\\/"))
    .replace("%PROGRAMS%", json.dumps([[k, v, "Ada\n21\n" if k == "stdin" else ""] for k, v in PROGRAMS.items()]))
)


def main():
    ctx = WebKit2.WebContext.get_default()

    def on_scheme(req):
        path = req.get_path()
        if path == "/index.html":
            ct, b = "text/html", HOST.encode()
        else:
            name = path.lstrip("/")
            with open(f"{DIST}/{name}", "rb") as fh:
                b = fh.read()
            ct = "application/wasm" if name.endswith(".wasm") else "application/octet-stream"
        resp = WebKit2.URISchemeResponse.new(Gio.MemoryInputStream.new_from_bytes(GLib.Bytes.new(b)), len(b))
        resp.set_content_type(ct)
        req.finish_with_response(resp)

    ctx.register_uri_scheme("tauri", on_scheme)
    ctx.get_security_manager().register_uri_scheme_as_secure("tauri")
    ctx.get_security_manager().register_uri_scheme_as_cors_enabled("tauri")
    ucm = WebKit2.UserContentManager()
    wv = WebKit2.WebView.new_with_user_content_manager(ucm)
    wv.get_settings().set_enable_write_console_messages_to_stdout(True)

    def on_msg(_m, res):
        out = json.loads(res.get_js_value().to_string())
        out["webkit"] = f"{WebKit2.get_major_version()}.{WebKit2.get_minor_version()}.{WebKit2.get_micro_version()}"
        print("RESULT " + json.dumps(out, indent=1), flush=True)
        Gtk.main_quit()

    ucm.connect("script-message-received::ipc", on_msg)
    ucm.register_script_message_handler("ipc")
    win = Gtk.Window()
    win.add(wv)
    win.show_all()
    wv.load_uri("tauri://localhost/index.html")
    GLib.timeout_add_seconds(900, Gtk.main_quit)
    Gtk.main()


main()
