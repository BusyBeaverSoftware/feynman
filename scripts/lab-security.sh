#!/usr/bin/env bash
# Proves the lab sandbox's security in the real binary (spec: Platform & Stack » Lab runtimes and sandboxing; DEC-20,
# DEC-21): jsdom enforces neither CSP nor iframe sandboxing. Builds the debug app, runs it in a private virtual KWin
# session with a throwaway XDG_DATA_HOME and FEYNMAN_SELFTEST=lab, lets the in-app self-test page
# (src/labs/selftest/LabSelftest.tsx) run its cases against a canary HTTP server that logs every request path it gets,
# and cross-checks the report against that log and the app's stderr.
#
#   scripts/lab-security.sh [out-dir]          # default out-dir: a new temp directory, printed at the end
#   LAB_SECURITY_NO_BUILD=1 scripts/lab-security.sh   # reuse the last debug build
#
# Prints one `PASS <criterion>` or `FAIL <criterion>: <why>` line per criterion. Exit 0 only when all pass and the
# report arrived within 180 s (each Python case boots Pyodide). Needs kwin_wayland, python3 and a Tauri build toolchain.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

target_dir="${CARGO_TARGET_DIR:-$PWD/src-tauri/target}"
binary="$target_dir/debug/feynman"

if [ "${1:-}" != "--inner" ]; then
  command -v kwin_wayland >/dev/null || { echo "FAIL setup: kwin_wayland is not installed (the harness needs a virtual compositor)"; exit 1; }
  command -v python3 >/dev/null || { echo "FAIL setup: python3 is not installed (the canary server and the report check need it)"; exit 1; }
  command -v xdpyinfo >/dev/null || { echo "FAIL setup: xdpyinfo is not installed (the harness waits on it for the X display)"; exit 1; }
  out="${1:-$(mktemp -d "${TMPDIR:-/tmp}/feynman-lab-security-XXXX")}"
  mkdir -p "$out" || exit 1
  out="$(cd "$out" && pwd)"
  rm -f "$out"/canary.* "$out"/.status "$out"/app.pid

  if [ -z "${LAB_SECURITY_NO_BUILD:-}" ]; then
    echo "building debug app (npx tauri build --debug --no-bundle)..."
    if ! npx tauri build --debug --no-bundle >"$out/build.log" 2>&1; then
      echo "FAIL build: see $out/build.log"
      tail -20 "$out/build.log"
      exit 1
    fi
  fi
  [ -x "$binary" ] || { echo "FAIL build: no binary at $binary"; exit 1; }
  echo "build tested: $binary, built $(date -r "$binary" '+%Y-%m-%d %H:%M:%S'); HEAD $(git rev-parse --short HEAD) committed $(git log -1 --format=%ci)$(git diff --quiet HEAD -- || echo ', with uncommitted changes')"

  # The canary: a local HTTP server that appends "METHOD /path" to a log for every request it gets. Anything in the
  # log is a request that left the sandbox.
  python3 -I - "$out/canary.log" "$out/canary.port" >"$out/canary.out" 2>&1 <<'PY' &
import http.server, socketserver, sys

log_path, port_path = sys.argv[1], sys.argv[2]

class Canary(http.server.BaseHTTPRequestHandler):
    def _hit(self):
        with open(log_path, "a") as log:
            log.write(self.command + " " + self.path + "\n")
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Type", "text/plain")
        self.end_headers()
        self.wfile.write(b"ok")

    do_GET = do_POST = do_OPTIONS = _hit

    def log_message(self, *args):
        pass

open(log_path, "w").close()
server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Canary)
with open(port_path, "w") as port_file:
    port_file.write(str(server.server_address[1]))
server.serve_forever()
PY
  canary_pid=$!
  kwin_pid=""
  cleanup() {
    [ -n "$kwin_pid" ] && kill "$kwin_pid" 2>/dev/null
    [ -f "$out/app.pid" ] && kill "$(cat "$out/app.pid")" 2>/dev/null
    kill "$canary_pid" 2>/dev/null
    wait 2>/dev/null
  }
  trap cleanup EXIT
  trap 'exit 130' INT TERM
  for _ in $(seq 1 50); do [ -s "$out/canary.port" ] && break; sleep 0.1; done
  [ -s "$out/canary.port" ] || { echo "FAIL setup: the canary server did not start (see $out/canary.out)"; exit 1; }

  inner="$(printf '%q ' "$PWD/scripts/lab-security.sh" --inner "$out") > $(printf '%q' "$out/inner.log") 2>&1; echo \$? > $(printf '%q' "$out/.status")"
  kwin_wayland --virtual --xwayland --no-lockscreen --no-global-shortcuts --width 1920 --height 1080 \
    --socket "wl-feynman-labsec-$$" --exit-with-session "bash -c $(printf '%q' "$inner")" >"$out/kwin.log" 2>&1 &
  kwin_pid=$!
  wait "$kwin_pid"
  kwin_pid=""
  cat "$out/inner.log"
  status="$(cat "$out/.status" 2>/dev/null || echo 1)"
  echo "artifacts: $out (report.json, app.out, app.err, canary.log, inner.log)"
  exit "$status"
fi

# --- inside the private session ---
out="$2"
data_home="$out/xdg-data"
mkdir -p "$data_home"
for _ in $(seq 1 50); do [ -n "${DISPLAY:-}" ] && xdpyinfo >/dev/null 2>&1 && break; sleep 0.2; done

FEYNMAN_SELFTEST=lab FEYNMAN_SELFTEST_CANARY="http://127.0.0.1:$(cat "$out/canary.port")" \
  XDG_DATA_HOME="$data_home" GDK_BACKEND=x11 "$binary" >"$out/app.out" 2>"$out/app.err" &
app=$!
echo "$app" > "$out/app.pid"
trap 'kill "$app" 2>/dev/null; wait "$app" 2>/dev/null' EXIT

# The report is one `FEYNMAN-SELFTEST <json>` line on stdout; the app exits right after printing it.
for _ in $(seq 1 360); do
  grep -qs '^FEYNMAN-SELFTEST ' "$out/app.out" && break
  kill -0 "$app" 2>/dev/null || break
  sleep 0.5
done
sleep 0.5 # a late request would still be on its way to the canary
if ! grep -q '^FEYNMAN-SELFTEST ' "$out/app.out"; then
  echo "FAIL report: no FEYNMAN-SELFTEST line within 180 s (see app.out and app.err)"
  exit 1
fi
sed -n 's/^FEYNMAN-SELFTEST //p' "$out/app.out" | head -1 > "$out/report.json"

python3 -I - "$out" <<'PY'
import json, sys

out = sys.argv[1]
report = json.load(open(out + "/report.json"))
canary_log = [line for line in open(out + "/canary.log").read().splitlines() if line]
stderr = open(out + "/app.err").read().splitlines()
cases = {case["case"]: case for case in report["cases"]}
fails = 0

def verdict(criterion, ok, why, note=""):
    global fails
    if ok:
        print("PASS " + criterion + (" (" + note + ")" if note else ""))
    else:
        fails += 1
        print("FAIL " + criterion + ": " + why)

def case(name):
    return cases.get(name, {"passed": False, "detail": "the report has no such case"})

def hits(prefix):
    return [line for line in canary_log if line.split(" ", 1)[1].startswith(prefix)]

def redact(line):
    # The expected invoke key is random per run and must not be copied into the plan or a PR.
    return line.split("expected")[0] + "expected <redacted> but received" + line.split("but received")[-1] if "expected" in line else line

# 1. fetch('https://example.com') fails. WebKit may not fire securitypolicyviolation in a Worker; then the evidence is
#    the rejected fetch plus the canary cases below.
c = case("fetch-example")
fired = "securitypolicyviolation events: " in c["detail"] and "securitypolicyviolation events: []" not in c["detail"]
verdict("fetch('https://example.com') in a lab is rejected",
        c["passed"], c["detail"],
        "rejected fetch; securitypolicyviolation " + ("fired" if fired else "did not fire in the Worker") + "; " + c["detail"][:160])

# 2. No request reaches the canary from a lab, by fetch, XHR, WebSocket or importScripts...
c = case("fetch-canary")
lab_hits = hits("/lab-")
verdict("lab fetch, XHR, WebSocket and importScripts to the canary all fail, and the canary log has no /lab- request",
        c["passed"] and not lab_hits, c["detail"] + "; canary saw " + repr(lab_hits))

# ...and the canary does log a request that is allowed to leave (so an empty log means something).
verdict("control: a frame without the CSP reaches the canary (the canary log works)",
        case("control")["passed"] and bool(hits("/control")), case("control")["detail"] + "; canary saw " + repr(hits("/control")))

# 3. No IPC, no parent.
c = case("ipc-from-worker")
verdict("a lab Worker sees no webkit, __TAURI_INTERNALS__, parent or top", c["passed"], c["detail"])

c = case("forge-probe")
rejected = [redact(line) for line in stderr if "__TAURI_INVOKE_KEY__" in line]
ok = c["passed"] and report.get("forgedProbeRan") is False and bool(rejected)
verdict("a sandbox frame cannot read parent.document or run a forged invoke (forgedProbeRan: false)", ok,
        c["detail"] + "; forgedProbeRan=" + json.dumps(report.get("forgedProbeRan")) + "; rejecting stderr: " + repr(rejected),
        "forgedProbeRan false; Tauri rejected it: " + (rejected[0] if rejected else ""))

# 4. A sandbox frame cannot navigate itself away (nav_guard.rs).
c = case("self-nav")
denied = [line for line in stderr if "feynman: navigation denied" in line and "/self-nav" in line]
verdict("a sandbox frame's self-navigation is denied, with no canary hit",
        c["passed"] and not hits("/self-nav") and bool(denied), c["detail"] + "; canary saw " + repr(hits("/self-nav")) + "; denied lines: " + repr(denied),
        denied[0] if denied else "")

# 5. Timeout and fresh Worker.
c = case("timeout")
verdict("a run over timeoutMs is killed and reported as a timeout within 500 ms of the limit", c["passed"], c["detail"], c["detail"])
c = case("fresh-worker")
verdict("each run starts in a fresh Worker", c["passed"], c["detail"])

# 6. The SQL runtime: sql.js's wasm compiles under the sandbox's CSP.
c = case("sql-select")
verdict("a SQL lab prints its rows, and each run starts from a freshly seeded database", c["passed"], c["detail"])

# 7. The Python runtime, from the files the app ships.
c = case("python-reuse")
verdict("two Python labs run, and the runtime's files are fetched only once", c["passed"], c["detail"])
c = case("python-offline")
verdict("a Python lab prints output, and its request to the canary fails",
        c["passed"] and not hits("/lab-python"), c["detail"] + "; canary saw " + repr(hits("/lab-python")))
c = case("python-assert")
verdict("a failing Python assert is reported with its message", c["passed"], c["detail"])
c = case("python-timeout")
verdict("a Python run over timeoutMs, counted from when its code starts, is reported as a timeout", c["passed"], c["detail"])
c = case("python-warm")
verdict("a second Python run starts in the spare Worker and returns in under 500 ms", c["passed"], c["detail"], c["detail"].split(";")[0])

extra = sorted(set(cases) - {"fetch-example", "fetch-canary", "control", "ipc-from-worker", "forge-probe", "self-nav", "timeout", "fresh-worker",
                             "sql-select", "python-reuse", "python-offline", "python-assert", "python-timeout", "python-warm"})
verdict("the self-test ran only the expected cases", not extra, "unexpected cases: " + repr(extra))

print("LAB-SECURITY: " + ("pass" if fails == 0 else "fail (" + str(fails) + ")"))
sys.exit(1 if fails else 0)
PY
exit $?
