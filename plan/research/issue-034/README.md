# ISSUE-034 research: sql.js in the lab sandbox

Run on 2026-12-08 against **sql.js 1.17.0** (npm, published 2026-11-19, SQLite 3.54.1) and **WebKitGTK 2.52.6**
(webkit2gtk-4.1, the webview Tauri links on Linux).

- `spike_sqljs.py`: loads sql.js into an opaque `srcdoc` iframe with the sandbox CSP, posts the runtime text and wasm
  bytes in from the host page, and starts a fresh blob Worker per run (4 runs per variant). Run it inside a private
  session:
  `kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --width 800 --height 600 --exit-with-session "python3 -I plan/research/issue-034/spike_sqljs.py <sql.js>/dist"`
- `spike-sqljs-output.json`: its output.
- `format_proto.cjs.txt`: a prototype of the proposed stdout format, run with Node against the same sql.js
  (`node format_proto.cjs <sql.js>/dist`; saved as `.txt` so ESLint's project service does not try to lint it).
- `format-proto-output.txt`: its output.

The findings and recommendation are in the research report on issue #34.
