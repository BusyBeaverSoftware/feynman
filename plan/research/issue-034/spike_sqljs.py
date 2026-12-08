#!/usr/bin/env python3
"""ISSUE-034 spike: sql.js 1.17.0 inside the lab sandbox (opaque srcdoc iframe + blob Worker) in WebKitGTK 4.1.

Usage (inside a private virtual session):
  kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --width 800 --height 600 \
    --exit-with-session "python3 -I spike_sqljs.py <sql.js dist dir>"

The host page reads the sql.js files from a tauri:// scheme (as the app would from its own assets), posts the runtime
text (and wasm bytes) into the sandbox frame, and the frame starts a fresh blob Worker per run built from
[runtime text + runner]. Each variant has its own frame and CSP. Prints one JSON object.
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

RUNNER = r"""
onmessage = async (e) => {
  const t0 = performance.now();
  const d = e.data;
  const cfg = d.mod
    ? { instantiateWasm(imports, ok) { WebAssembly.instantiate(d.mod, imports).then((i) => ok(i, d.mod)); return {}; } }
    : d.wasm ? { wasmBinary: d.wasm } : {};
  try {
    const SQL = await initSqlJs(cfg);
    const t1 = performance.now();
    const db = new SQL.Database();
    db.exec(d.setup);
    const t2 = performance.now();
    const res = db.exec(d.query);
    const errs = [];
    for (const bad of ["SELEC 1", "SELECT * FROM missing", "INSERT INTO t(id) VALUES (1)", "SELECT nope FROM t"]) {
      try { db.exec(bad); errs.push("no error"); } catch (x) { errs.push(x.name + ": " + x.message); }
    }
    const v = db.exec("select sqlite_version()")[0].values[0][0];
    const types = db.exec("select 1, 1.5, 'x', NULL, x'00ff', 1e300*10")[0].values[0].map((c) => c === null ? "null" : c instanceof Uint8Array ? "Uint8Array" : typeof c + ":" + String(c));
    const multi = db.exec("select 1 as a; select 2 as b, 3 as c").map((r) => r.columns.join(","));
    const empty = db.exec("select * from t where 0");
    db.close();
    postMessage({ ok: true, initMs: t1 - t0, setupMs: t2 - t1, totalMs: performance.now() - t0, res, errs, v, types, multi, empty });
  } catch (x) {
    postMessage({ ok: false, error: String(x), stack: String(x && x.stack).slice(0, 300) });
  }
};
"""

BOOT = r"""
(function () {
const send = (m) => parent.postMessage(m, '*');
const RUNNER = %RUNNER%;
addEventListener('securitypolicyviolation', (e) => send({ csp: e.violatedDirective + ' ' + e.blockedURI }));
onmessage = async (ev) => {
  if (ev.source !== parent) return;
  const { js, wasm, mode, setup, query, runs } = ev.data;
  const out = { mode, runs: [] };
  let mod;
  if (mode === 'module') {
    const t = performance.now();
    try { mod = await WebAssembly.compile(wasm); out.frameCompileMs = performance.now() - t; }
    catch (x) { out.frameCompileErr = String(x); }
  }
  const url = URL.createObjectURL(new Blob([js, '\n;\n', RUNNER], { type: 'text/javascript' }));
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    let w;
    const r = await new Promise((res) => {
      try { w = new Worker(url); } catch (x) { res({ ok: false, error: 'new Worker ' + x }); return; }
      w.onmessage = (e) => res(e.data);
      w.onerror = (e) => res({ ok: false, error: 'worker error ' + e.message });
      const msg = { setup, query };
      if (mode === 'bytes') msg.wasm = wasm;          // structured-clone copy: the frame keeps its own
      if (mode === 'module') msg.mod = mod;
      try { w.postMessage(msg); } catch (x) { res({ ok: false, error: 'post ' + x }); }
      setTimeout(() => res({ ok: false, error: 'timeout' }), 8000);
    });
    r.wallMs = performance.now() - t;
    if (w) w.terminate();
    if (i > 0) { delete r.res; delete r.errs; delete r.types; delete r.multi; delete r.empty; delete r.stack; }
    out.runs.push(r);
  }
  URL.revokeObjectURL(url);
  send(out);
};
send({ ready: true });
})();
""".replace("%RUNNER%", json.dumps(RUNNER))

H = "'sha256-" + base64.b64encode(hashlib.sha256(BOOT.encode()).digest()).decode() + "'"
SPEC = f"default-src 'none'; script-src {H} 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'"
NOEVAL = f"default-src 'none'; script-src {H} blob:; worker-src blob:; connect-src 'none'"
WASMONLY = f"default-src 'none'; script-src {H} 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'none'"


def srcdoc(csp):
    return (
        f'<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="{csp}"></head>'
        f"<body><script>{BOOT}</script></body></html>"
    )


SETUP = (
    "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL, score REAL);"
    "INSERT INTO t VALUES (1, 'Ada', 9.5), (2, 'Grace', NULL), (3, 'Linus', 7);"
)
VARIANTS = [
    ("wasm-bytes/spec-csp", "sql-wasm.js", "bytes", SPEC),
    ("wasm-module/spec-csp", "sql-wasm.js", "module", SPEC),
    ("asm/spec-csp", "sql-asm.js", "none", SPEC),
    ("inline/spec-csp", "sql-wasm-inline.js", "none", SPEC),
    ("browser-build-bytes/spec-csp", "sql-wasm-browser.js", "bytes-browser", SPEC),
    ("wasm-bytes/no-unsafe-eval", "sql-wasm.js", "bytes", NOEVAL),
    ("wasm-bytes/wasm-unsafe-eval-only", "sql-wasm.js", "bytes", WASMONLY),
    ("asm/no-unsafe-eval", "sql-asm.js", "none", NOEVAL),
]
HOST = """<!doctype html><html><body><script>
const ipc = (m) => window.webkit.messageHandlers.ipc.postMessage(JSON.stringify(m));
const VARIANTS = %VARIANTS%;
const results = { csp: [] };
(async () => {
  const wasm = new Uint8Array(await (await fetch('/sql-wasm.wasm')).arrayBuffer());
  const wasmB = new Uint8Array(await (await fetch('/sql-wasm-browser.wasm')).arrayBuffer());
  for (const [name, file, mode, doc] of VARIANTS) {
    const js = await (await fetch('/' + file)).text();
    results[name] = await new Promise((res) => {
      const f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts');
      f.srcdoc = doc;
      const t0 = performance.now();
      const on = (e) => {
        if (e.source !== f.contentWindow) return;
        if (e.data.csp) { results.csp.push(name + ': ' + e.data.csp); return; }
        if (e.data.ready) {
          const m = mode.startsWith('bytes') ? 'bytes' : mode;
          const bytes = mode === 'bytes-browser' ? wasmB : wasm;
          const msg = { js, mode: m, setup: %SETUP%, query: 'SELECT id, name, score FROM t ORDER BY id', runs: 4 };
          if (m !== 'none') msg.wasm = bytes.slice().buffer;
          f.contentWindow.postMessage(msg, '*');
          return;
        }
        removeEventListener('message', on); f.remove();
        e.data.frameTotalMs = performance.now() - t0;
        res(e.data);
      };
      addEventListener('message', on);
      document.body.appendChild(f);
      setTimeout(() => { removeEventListener('message', on); f.remove(); res('variant timeout'); }, 30000);
    });
  }
  ipc(results);
})();
</script></body></html>"""
HOST = HOST.replace(
    "%VARIANTS%", json.dumps([[n, f, m, srcdoc(c)] for n, f, m, c in VARIANTS]).replace("</", "<\\/")
).replace("%SETUP%", json.dumps(SETUP))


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
            ct = "application/wasm" if name.endswith(".wasm") else "text/javascript"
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
        print(json.dumps(out, indent=1), flush=True)
        Gtk.main_quit()

    ucm.connect("script-message-received::ipc", on_msg)
    ucm.register_script_message_handler("ipc")
    win = Gtk.Window()
    win.add(wv)
    win.show_all()
    wv.load_uri("tauri://localhost/index.html")
    GLib.timeout_add_seconds(240, Gtk.main_quit)
    Gtk.main()


main()
