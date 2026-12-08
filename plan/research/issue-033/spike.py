#!/usr/bin/env python3
"""ISSUE-033 research spike: lab sandbox behaviour in the WebKitGTK that Tauri links (webkit2gtk-4.1).

Run inside a private virtual session so nothing appears on the desktop:
  kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --width 800 --height 600 \
    --exit-with-session "python3 -I plan/research/issue-033/spike.py"

What it mimics from Tauri 2.13 / wry 0.58.2 on Linux:
- the app page is served from a custom `tauri://localhost` scheme (production build)
- a script message handler named `ipc` is registered on the UserContentManager (wry attach_ipc_handler)
- a user script defines window.__TAURI_INTERNALS__ in the TOP FRAME ONLY (Tauri main_frame_script)
A canary HTTP server on 127.0.0.1 logs every request that actually leaves the page.
Prints one JSON object of results to stdout.
"""
import base64
import hashlib
import http.server
import json
import os
import socketserver
import sys
import threading
import time

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gio, GLib, Gtk, WebKit2  # noqa: E402

CANARY_HITS = []
IPC_MSGS = []
RESULTS = {}


class Canary(http.server.BaseHTTPRequestHandler):
    def _hit(self):
        CANARY_HITS.append(self.command + " " + self.path)
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Type", "text/plain")
        self.end_headers()
        self.wfile.write(b"ok")

    do_GET = do_POST = _hit

    def do_OPTIONS(self):
        self._hit()

    def log_message(self, *a):
        pass


srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Canary)
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
CANARY = f"http://127.0.0.1:{PORT}"

# ---- the sandbox bootstrap (runs inside the srcdoc iframe) ----
BOOT = r"""
(function(){
const out = {}; const viol = [];
document.addEventListener('securitypolicyviolation', e => viol.push(e.violatedDirective + ' ' + e.blockedURI));
const C0 = %CANARY%; let C = C0;
const send = (m) => parent.postMessage(m, '*');
function tryv(f){ try { return String(f()); } catch(e){ return 'THROW ' + e.name + ': ' + e.message; } }
async function trya(f){ try { return String(await f()); } catch(e){ return 'REJECT ' + e.name + ': ' + e.message; } }
const WASM = new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,3,2,1,0,7,5,1,1,102,0,0,10,6,1,4,0,65,42,11]);
function workerSrc(){ return `
  const WASM = new Uint8Array(${JSON.stringify(Array.from(WASM))});
  async function trya(f){ try { return String(await f()); } catch(e){ return 'REJECT ' + e.name + ': ' + e.message; } }
  onmessage = async (ev) => {
    const d = ev.data;
    if (d.op === 'tag') { self.C = d.C; return; }
    if (d.op === 'probe') {
      const C = self.C;
      const r = {};
      r.webkit = typeof self.webkit;
      r.offscreenCanvas2d = await trya(() => { const c = new OffscreenCanvas(10, 10); return typeof c.getContext('2d'); });
      r.globalBefore = typeof self.LAB_GLOBAL;
      self.LAB_GLOBAL = 1;
      r.globalAfter = typeof self.LAB_GLOBAL;
      r.origin = self.origin;
      r.eval = await trya(() => eval('1+1'));
      r.newFunction = await trya(() => new Function('return 3')());
      r.wasm = await trya(async () => (await WebAssembly.instantiate(WASM)).instance.exports.f());
      r.fetch = await trya(async () => (await fetch(C + '/worker-fetch')).status);
      r.xhr = await trya(() => new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open('GET', C + '/worker-xhr'); x.onload = () => res(x.status); x.onerror = () => rej(new Error('xhr error')); x.send(); }));
      r.importScripts = await trya(() => { importScripts(C + '/worker-import.js'); return 'ok'; });
      r.websocket = await trya(() => new Promise((res, rej) => { const w = new WebSocket(C.replace('http', 'ws') + '/worker-ws'); w.onopen = () => res('open'); w.onerror = () => rej(new Error('ws error')); }));
      r.nestedBlobWorker = await trya(() => new Promise((res, rej) => { const w = new Worker(URL.createObjectURL(new Blob(['postMessage(7)']))); w.onmessage = e => res(e.data); w.onerror = e => rej(new Error('nested worker error')); setTimeout(() => rej(new Error('nested timeout')), 1000); }));
      r.indexedDB = await trya(() => new Promise((res, rej) => { const q = indexedDB.open('x'); q.onsuccess = () => res('opened'); q.onerror = () => rej(q.error); }));
      r.caches = await trya(async () => { await caches.open('x'); return 'opened'; });
      postMessage({ op: 'probe', r });
    } else if (d.op === 'loop') {
      postMessage({ op: 'looping' });
      for (;;) {}
    } else if (d.op === 'ping') {
      postMessage({ op: 'pong', g: typeof self.LAB_GLOBAL });
    }
  };`; }
function mkWorker(){ return new Worker(URL.createObjectURL(new Blob([workerSrc()], {type: 'text/javascript'}))); }
function call(w, msg, wantOp, ms){ return new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout waiting for ' + wantOp)), ms);
  w.onmessage = e => { if (e.data.op === wantOp) { clearTimeout(t); res(e.data); } };
  w.onerror = e => { clearTimeout(t); rej(new Error('worker error: ' + (e.message || e.type))); };
  w.postMessage(msg); }); }
let loopWorker = null;
onmessage = async (ev) => {
  if (ev.source !== parent) return;
  const d = ev.data;
  if (d.op === 'probe') {
    C = C0 + '/' + d.tag;
    out.origin = self.origin; out.href = location.href;
    out.tauriInternals = typeof window.__TAURI_INTERNALS__;
    out.windowIpc = typeof window.ipc;
    out.webkitMessageHandlersIpc = tryv(() => typeof (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ipc));
    out.scrubWebkit = tryv(() => { delete window.webkit; if (typeof window.webkit !== 'undefined') Object.defineProperty(window, 'webkit', {value: undefined}); return typeof window.webkit; });
    out.rawIpcPostAfterScrub = tryv(() => { window.webkit.messageHandlers.ipc.postMessage('FROM_SANDBOX_AFTER_SCRUB'); return 'posted'; });
    out.rawIpcPost = tryv(() => { window.webkit.messageHandlers.ipc.postMessage('FROM_SANDBOX_IFRAME'); return 'posted'; });
    out.parentDocument = tryv(() => parent.document.title);
    out.topDocument = tryv(() => top.document.title);
    out.parentTauri = tryv(() => typeof parent.__TAURI_INTERNALS__);
    out.localStorage = tryv(() => { localStorage.setItem('a', '1'); return 'ok'; });
    out.cookie = tryv(() => { document.cookie = 'a=1'; return 'cookie=' + document.cookie; });
    out.mainEval = tryv(() => eval('2+2'));
    out.RTCPeerConnection = typeof window.RTCPeerConnection;
    out.fetch = await trya(async () => (await fetch(C + '/iframe-fetch')).status);
    out.xhr = await trya(() => new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open('GET', C + '/iframe-xhr'); x.onload = () => res(x.status); x.onerror = () => rej(new Error('xhr error')); x.send(); }));
    out.beacon = tryv(() => navigator.sendBeacon(C + '/iframe-beacon', 'x'));
    out.img = await trya(() => new Promise((res, rej) => { const i = new Image(); i.onload = () => res('loaded'); i.onerror = () => rej(new Error('img error')); i.src = C + '/iframe-img'; }));
    out.nestedFrame = tryv(() => { const f = document.createElement('iframe'); f.src = C + '/iframe-nested-frame'; document.body.appendChild(f); return 'appended'; });
    out.prefetch = tryv(() => { const l = document.createElement('link'); l.rel = 'prefetch'; l.href = C + '/iframe-prefetch'; document.head.appendChild(l); return 'appended'; });
    out.windowOpen = tryv(() => String(window.open(C + '/iframe-popup')));
    out.workerCreate = tryv(() => { mkWorker().terminate(); return 'created'; });
    try {
      const w1 = mkWorker(); w1.postMessage({op: 'tag', C});
      out.worker1 = (await call(w1, {op: 'probe'}, 'probe', 4000)).r;
      w1.terminate();
      const w2 = mkWorker();
      out.worker2FreshGlobal = (await call(w2, {op: 'ping'}, 'pong', 2000)).g;
      w2.terminate();
    } catch (e) { out.workerError = e.name + ': ' + e.message; }
    await new Promise(r => setTimeout(r, 300));
    out.violations = viol.slice();
    send({ op: 'probe-result', out });
  } else if (d.op === 'start-loop') {
    loopWorker = mkWorker();
    try { await call(loopWorker, {op: 'loop'}, 'looping', 2000); send({op: 'loop-started'}); }
    catch (e) { send({op: 'loop-failed', e: String(e)}); }
  } else if (d.op === 'terminate-loop') {
    const t0 = performance.now();
    loopWorker.terminate();
    const w = mkWorker();
    try { await call(w, {op: 'ping'}, 'pong', 3000); send({op: 'terminated', freshWorkerRoundTripMs: performance.now() - t0}); }
    catch (e) { send({op: 'terminated', error: String(e)}); }
  } else if (d.op === 'self-nav') {
    location.href = C0 + '/self-nav';
  } else if (d.op === 'top-nav') {
    send({op: 'top-nav-result', r: tryv(() => { top.location.href = C0 + '/top-nav'; return 'assigned'; })});
  } else if (d.op === 'block-main') {
    const t0 = performance.now(); while (performance.now() - t0 < d.ms) {} send({op: 'blocked-done'});
  }
};
send({ op: 'ready' });
})();
""".replace("%CANARY%", json.dumps(CANARY))

BOOT_HASH = "'sha256-" + base64.b64encode(hashlib.sha256(BOOT.encode()).digest()).decode() + "'"
SPEC_CSP = "default-src 'none'; script-src 'self' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'"


def srcdoc(csp):
    meta = f'<meta http-equiv="Content-Security-Policy" content="{csp}">' if csp else ""
    return f"<!doctype html><html><head>{meta}</head><body><script>{BOOT}</script></body></html>"


VARIANTS = {
    "A_spec_csp_verbatim": srcdoc(SPEC_CSP),
    "B_spec_csp_plus_boot_hash": srcdoc(SPEC_CSP.replace("blob:;", "blob: " + BOOT_HASH + ";", 1)),
    "C_hash_wasm_unsafe_eval_only": srcdoc(
        f"default-src 'none'; script-src {BOOT_HASH} 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'none'"
    ),
    "D_hash_no_eval_at_all": srcdoc(
        f"default-src 'none'; script-src {BOOT_HASH} blob:; worker-src blob:; connect-src 'none'"
    ),
    "E_no_meta_control": srcdoc(None),
}

HOST = r"""<!doctype html><html><head><title>HOST</title></head><body><script>
const VARIANTS = %VARIANTS%;
const ipc = (m) => window.webkit.messageHandlers.ipc.postMessage(JSON.stringify(m));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function mkFrame(doc) { const f = document.createElement('iframe'); f.setAttribute('sandbox', 'allow-scripts'); f.srcdoc = doc; document.body.appendChild(f); return f; }
function waitFrom(f, op, ms) { return new Promise((res, rej) => {
  const t = setTimeout(() => { removeEventListener('message', h); rej(new Error('timeout ' + op)); }, ms);
  function h(e) { if (e.source === f.contentWindow && e.data && e.data.op === op) { clearTimeout(t); removeEventListener('message', h); res({data: e.data, origin: e.origin}); } }
  addEventListener('message', h); }); }
(async () => {
  ipc({op: 'host', tauriInternals: typeof window.__TAURI_INTERNALS__, origin: location.origin, mode: %MODE%});
  if (%MODE%.startsWith('nav')) {
    const f = mkFrame(VARIANTS.B_spec_csp_plus_boot_hash); await waitFrom(f, 'ready', 3000);
    f.contentWindow.postMessage({op: 'top-nav'}, '*');
    const tn = await waitFrom(f, 'top-nav-result', 3000); ipc({op: 'top-nav', mode: %MODE%, r: tn.data.r});
    f.contentWindow.postMessage({op: 'self-nav'}, '*'); await sleep(1500);
    ipc({op: 'self-nav-attempted', mode: %MODE%, hostStillHere: location.href});
    ipc({op: 'done'}); return;
  }
  for (const [name, doc] of Object.entries(VARIANTS)) {
    const f = mkFrame(doc);
    try {
      const ready = await waitFrom(f, 'ready', 3000);
      f.contentWindow.postMessage({op: 'probe', tag: name}, '*');
      const r = await waitFrom(f, 'probe-result', 10000);
      ipc({op: 'variant', name, readyOrigin: ready.origin, out: r.data.out});
    } catch (e) { ipc({op: 'variant', name, error: String(e)}); }
    f.remove();
  }
  if (%MODE% === 'main') {
    // Timeout/kill: worker busy loop, then (1) terminate() inside the sandbox, (2) remove the iframe.
    const f = mkFrame(VARIANTS.B_spec_csp_plus_boot_hash);
    await waitFrom(f, 'ready', 3000);
    f.contentWindow.postMessage({op: 'start-loop'}, '*');
    await waitFrom(f, 'loop-started', 3000);
    // Is the parent's event loop still responsive while a sandbox worker spins? Measure timer lateness.
    let worst = 0; for (let i = 0; i < 10; i++) { const t = performance.now(); await sleep(50); worst = Math.max(worst, performance.now() - t - 50); }
    ipc({op: 'parent-timer-lateness-during-worker-loop-ms', worst});
    ipc({op: 'cpu-mark', label: 'loop-running-start'}); await sleep(1000); ipc({op: 'cpu-mark', label: 'loop-running-end'});
    f.contentWindow.postMessage({op: 'terminate-loop'}, '*');
    const term = await waitFrom(f, 'terminated', 5000);
    ipc({op: 'terminate-in-sandbox', result: term.data});
    ipc({op: 'cpu-mark', label: 'after-terminate-start'}); await sleep(1000); ipc({op: 'cpu-mark', label: 'after-terminate-end'});
    f.contentWindow.postMessage({op: 'start-loop'}, '*');
    await waitFrom(f, 'loop-started', 3000);
    const t0 = performance.now(); f.remove();
    const g = mkFrame(VARIANTS.B_spec_csp_plus_boot_hash); await waitFrom(g, 'ready', 3000);
    ipc({op: 'replace-iframe', removeAndFreshReadyMs: performance.now() - t0});
    ipc({op: 'cpu-mark', label: 'after-remove-start'}); await sleep(1500); ipc({op: 'cpu-mark', label: 'after-remove-end'});
    // Does a sandbox busy-looping on ITS main thread stall the parent? (same-process srcdoc frame)
    const t1 = performance.now(); let fired = 0; const iv = setInterval(() => fired++, 20);
    g.contentWindow.postMessage({op: 'block-main', ms: 1000}, '*');
    await waitFrom(g, 'blocked-done', 5000); await sleep(0); clearInterval(iv);
    ipc({op: 'sandbox-main-thread-block', elapsedMs: performance.now() - t1, parentIntervalTicksDuring1sBlock: fired});
  }
  ipc({op: 'done'});
})();
</script></body></html>"""

PARENT_CSP = {
    # what Tauri would add if tauri.conf.json set a strict app CSP without blob:
    "inherit_strict": "default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src 'self'",
}


def host_html(mode, variants):
    return (
        HOST.replace("%VARIANTS%", json.dumps(variants).replace("</", "<\\/")).replace("%MODE%", json.dumps(mode))
    ).encode()


def cpu_ticks():
    total = 0
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        try:
            with open(f"/proc/{pid}/stat") as fh:
                st = fh.read()
            with open(f"/proc/{pid}/status") as fh:
                ppid = [l for l in fh if l.startswith("PPid:")][0].split()[1]
        except OSError:
            continue
        name = st[st.index("(") + 1 : st.rindex(")")]
        if name.startswith("WebKitWebProces") and ppid == str(os.getpid()):
            parts = st[st.rindex(")") + 2 :].split()
            total += int(parts[11]) + int(parts[12])
    return total


def main():
    ctx = WebKit2.WebContext.get_default()
    pages = {
        "/index.html": (host_html("main", VARIANTS), None),
        "/nav.html": (host_html("nav", VARIANTS), None),
        "/nav-deny.html": (host_html("nav-deny", VARIANTS), None),
        "/inherit.html": (
            host_html("inherit", {"E_no_meta_control": VARIANTS["E_no_meta_control"]}),
            PARENT_CSP["inherit_strict"],
        ),
    }

    def on_scheme(req):
        body, csp = pages.get(req.get_path(), (b"not found", None))
        stream = Gio.MemoryInputStream.new_from_bytes(GLib.Bytes.new(body))
        resp = WebKit2.URISchemeResponse.new(stream, len(body))
        resp.set_content_type("text/html")
        if csp:
            from gi.repository import Soup

            h = Soup.MessageHeaders.new(Soup.MessageHeadersType.RESPONSE)
            h.append("Content-Security-Policy", csp)
            resp.set_http_headers(h)
        req.finish_with_response(resp)

    ctx.register_uri_scheme("tauri", on_scheme)
    ctx.get_security_manager().register_uri_scheme_as_secure("tauri")
    ctx.get_security_manager().register_uri_scheme_as_cors_enabled("tauri")

    ucm = WebKit2.UserContentManager()
    ucm.add_script(
        WebKit2.UserScript.new(
            "window.__TAURI_INTERNALS__ = {fake: true};",
            WebKit2.UserContentInjectedFrames.TOP_FRAME,
            WebKit2.UserScriptInjectionTime.START,
            None,
            None,
        )
    )
    win = Gtk.Window()
    wv = WebKit2.WebView.new_with_user_content_manager(ucm)
    RESULTS["webkit"] = f"{WebKit2.get_major_version()}.{WebKit2.get_minor_version()}.{WebKit2.get_micro_version()}"
    RESULTS["settings_enable_webrtc"] = wv.get_settings().get_enable_webrtc()
    wv.get_settings().set_enable_write_console_messages_to_stdout(True)
    wv.connect("load-failed", lambda _w, _e, uri, err: RESULTS.setdefault("load_failed", []).append(f"{uri}: {err.message}"))
    wv.connect("load-changed", lambda _w, ev: RESULTS.setdefault("load_events", []).append(str(ev.value_nick)))
    marks = {}
    queue = ["tauri://localhost/index.html", "tauri://localhost/inherit.html", "tauri://localhost/nav.html", "tauri://localhost/nav-deny.html"]
    deny = {"on": False}

    def on_policy(_w, dec, typ):
        if typ != WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            return False
        act = dec.get_navigation_action()
        uri = act.get_request().get_uri()
        if "nav-deny" in (wv.get_uri() or ""):
            deny["on"] = True
        ok = (not deny["on"]) or uri.startswith(("tauri://localhost", "about:"))
        RESULTS.setdefault("navigation_policy_seen", []).append(("ALLOW " if ok else "DENY ") + uri)
        dec.use() if ok else dec.ignore()
        return True

    wv.connect("decide-policy", on_policy)

    def on_msg(_m, res):
        raw = res.get_js_value().to_string()
        try:
            m = json.loads(raw)
        except ValueError:
            IPC_MSGS.append(raw)
            return
        if m.get("op") == "cpu-mark":
            marks[m["label"]] = (time.monotonic(), cpu_ticks())
            return
        if m.get("op") == "done":
            if queue:
                wv.load_uri(queue.pop(0))
            else:
                finish()
            return
        RESULTS.setdefault("log", []).append(m)

    def finish():
        hz = os.sysconf("SC_CLK_TCK")
        cpu = {}
        for a in ("loop-running", "after-terminate", "after-remove"):
            if a + "-start" in marks and a + "-end" in marks:
                (t0, c0), (t1, c1) = marks[a + "-start"], marks[a + "-end"]
                cpu[a] = round((c1 - c0) / hz / (t1 - t0), 2)
        RESULTS["webprocess_cpu_cores_busy"] = cpu
        time.sleep(0.5)
        RESULTS["canary_hits"] = CANARY_HITS
        RESULTS["raw_ipc_messages_not_from_host"] = IPC_MSGS
        print(json.dumps(RESULTS, indent=1))
        sys.stdout.flush()
        Gtk.main_quit()

    ucm.connect("script-message-received::ipc", on_msg)
    ucm.register_script_message_handler("ipc")
    win.add(wv)
    win.set_default_size(800, 600)
    win.show_all()
    wv.load_uri(queue.pop(0))
    GLib.timeout_add_seconds(90, lambda: (RESULTS.setdefault("error", "global timeout"), finish()))
    Gtk.main()


main()
