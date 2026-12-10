# ISSUE-036 research: Pyodide in the lab sandbox

Run on 2026-12-08 against **Pyodide 314.0.8** (npm `pyodide@314.0.8`, published 2026-11-13, CPython 3.14.2) and
**WebKitGTK 2.52.6** (webkit2gtk-4.1, the webview Tauri 2.13 / wry 0.58.2 links on Linux).

- `spike_pyodide.py`: loads Pyodide into an opaque `srcdoc` iframe with the sandbox CSP. The host page reads the five
  runtime files from a `tauri://` scheme and posts them into the frame once; the frame starts a fresh blob Worker per
  run. Inside the Worker nothing is fetched from the network: a `fetch` shim answers Pyodide's own two requests (wasm,
  stdlib) from the posted bytes, `lockFileContents` replaces the lock-file fetch, and the glue module is imported from
  a blob URL and handed over as `createPyodideModule`. Four variants: module vs classic Worker, wasm bytes vs a
  precompiled `WebAssembly.Module`, spec CSP vs a CSP with only `'wasm-unsafe-eval'`. Run it inside a private session:
  `kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --width 800 --height 600 --exit-with-session "python3 -I plan/research/issue-036/spike_pyodide.py <pyodide package dir>"`
  Add `soak` after the package dir for 40 back-to-back runs plus pre-booted Workers.
- `spike-output.json`: the four-variant run. `spike-soak-output.json`: the soak run. `spike-soak-rss.txt`: summed RSS
  of the WebKitWebProcess, sampled every 5 s during the soak.

The findings and recommendation are in the research report on issue #36.
