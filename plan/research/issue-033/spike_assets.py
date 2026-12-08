#!/usr/bin/env python3
"""ISSUE-033 spike 2: how can runtime assets reach an opaque-origin srcdoc sandbox?
Tests, under the spec CSP (+ bootstrap hash): <script src> from the app origin via 'self', fetch of an app
asset, and importScripts(blob:) / WebAssembly from bytes handed over by the parent via postMessage.
Run like spike.py (inside kwin_wayland --virtual). Prints JSON.
"""
import base64
import hashlib
import json

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gio, GLib, Gtk, WebKit2  # noqa: E402

BOOT = r"""
(function(){
const out = {};
const send = (m) => parent.postMessage(m, '*');
async function trya(f){ try { return String(await f()); } catch(e){ return 'REJECT ' + e.name + ': ' + e.message; } }
onmessage = async (ev) => {
  if (ev.source !== parent) return;
  const code = ev.data.runtimeJs;            // runtime source handed over by the parent
  out.selfScriptTagRan = typeof window.SELF_RT;
  out.fetchAppAsset = await trya(async () => (await fetch('tauri://localhost/runtime.js')).status);
  const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}));
  const wsrc = `onmessage = async (e) => { const r = {};
     try { importScripts(e.data.url); r.importBlob = typeof self.BLOB_RT; } catch (x) { r.importBlob = 'THROW ' + x.name + ': ' + x.message; }
     try { const m = await WebAssembly.compile(e.data.wasm); r.wasmFromTransferredBytes = (await WebAssembly.instantiate(m)).exports.f(); } catch (x) { r.wasmFromTransferredBytes = 'THROW ' + x.message; }
     postMessage(r); };`;
  const w = new Worker(URL.createObjectURL(new Blob([wsrc])));
  out.worker = await new Promise(res => { w.onmessage = e => res(e.data); w.onerror = e => res('worker error ' + e.message); w.postMessage({url, wasm: ev.data.wasm}, [ev.data.wasm]); setTimeout(() => res('timeout'), 3000); });
  send({op: 'result', out});
};
send({op: 'ready'});
})();
"""
H = "'sha256-" + base64.b64encode(hashlib.sha256(BOOT.encode()).digest()).decode() + "'"
CSP = f"default-src 'none'; script-src 'self' 'unsafe-eval' blob: {H}; worker-src blob:; connect-src 'none'"
SRCDOC = (
    f'<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="{CSP}"></head>'
    f'<body><script src="tauri://localhost/runtime-tag.js"></script><script>{BOOT}</script></body></html>'
)
HOST = """<!doctype html><html><body><script>
const ipc = (m) => window.webkit.messageHandlers.ipc.postMessage(JSON.stringify(m));
(async () => {
  const runtimeJs = await (await fetch('/runtime.js')).text();   // parent CAN read its own app assets
  const f = document.createElement('iframe'); f.setAttribute('sandbox', 'allow-scripts'); f.srcdoc = %SRCDOC%;
  addEventListener('message', (e) => {
    if (e.source !== f.contentWindow) return;
    if (e.data.op === 'ready') {
      const wasm = new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,3,2,1,0,7,5,1,1,102,0,0,10,6,1,4,0,65,42,11]).buffer;
      f.contentWindow.postMessage({runtimeJs, wasm}, '*', [wasm]);
    } else { ipc(e.data); }
  });
  document.body.appendChild(f);
  setTimeout(() => ipc({op: 'timeout'}), 6000);
})();
</script></body></html>""".replace("%SRCDOC%", json.dumps(SRCDOC).replace("</", "<\\/"))

FILES = {
    "/index.html": ("text/html", HOST),
    "/runtime.js": ("text/javascript", "self.BLOB_RT = 1;"),
    "/runtime-tag.js": ("text/javascript", "window.SELF_RT = 1;"),
}


def main():
    ctx = WebKit2.WebContext.get_default()

    def on_scheme(req):
        ct, body = FILES.get(req.get_path(), ("text/plain", "nf"))
        b = body.encode()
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
        print(res.get_js_value().to_string(), flush=True)
        Gtk.main_quit()

    ucm.connect("script-message-received::ipc", on_msg)
    ucm.register_script_message_handler("ipc")
    win = Gtk.Window()
    win.add(wv)
    win.show_all()
    wv.load_uri("tauri://localhost/index.html")
    GLib.timeout_add_seconds(20, Gtk.main_quit)
    Gtk.main()


main()
