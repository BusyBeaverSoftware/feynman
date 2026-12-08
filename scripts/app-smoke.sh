#!/usr/bin/env bash
# Builds the app and proves it runs: launches the real binary inside a private, invisible KWin session
# (no window on the user's desktop, no focus stealing), then checks the window and the data directory
# and saves a screenshot. Data goes to a throwaway XDG_DATA_HOME, so the real library is never touched.
#
#   scripts/app-smoke.sh [out-dir]       # default out-dir: a new temp directory, printed at the end
#   SMOKE_NO_BUILD=1 scripts/app-smoke.sh # reuse the last debug build
#
# Exit 0 when every check passes. Each check prints `PASS <what>` or `FAIL <what>: <why>`.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

target_dir="${CARGO_TARGET_DIR:-$PWD/src-tauri/target}"
binary="$target_dir/debug/feynman"

if [ "${1:-}" != "--inner" ]; then
  out="${1:-$(mktemp -d "${TMPDIR:-/tmp}/feynman-smoke-XXXX")}"
  mkdir -p "$out" || exit 1
  out="$(cd "$out" && pwd)"
  if [ -z "${SMOKE_NO_BUILD:-}" ]; then
    echo "building debug app (npx tauri build --debug --no-bundle)..."
    if ! npx tauri build --debug --no-bundle >"$out/build.log" 2>&1; then
      echo "FAIL build: see $out/build.log"
      tail -20 "$out/build.log"
      exit 1
    fi
  fi
  [ -x "$binary" ] || { echo "FAIL build: no binary at $binary"; exit 1; }
  command -v kwin_wayland >/dev/null || { echo "FAIL setup: kwin_wayland is not installed"; exit 1; }
  status_file="$out/.status"
  rm -f "$status_file"
  inner="$(printf '%q ' "$PWD/scripts/app-smoke.sh" --inner "$out") > $(printf '%q' "$out/smoke.log") 2>&1; echo \$? > $(printf '%q' "$status_file")"
  kwin_wayland --virtual --xwayland --no-lockscreen --no-global-shortcuts --width 1920 --height 1080 \
    --socket "wl-feynman-smoke-$$" --exit-with-session "bash -c $(printf '%q' "$inner")" >/dev/null 2>&1
  cat "$out/smoke.log"
  status="$(cat "$status_file" 2>/dev/null || echo 1)"
  echo "artifacts: $out (screenshot.png, app.log, smoke.log)"
  exit "$status"
fi

# --- inside the private session ---
out="$2"
fails=0
pass() { echo "PASS $1"; }
fail() { echo "FAIL $1"; fails=$((fails + 1)); }

data_home="$out/xdg-data"
mkdir -p "$data_home"
for _ in $(seq 1 50); do [ -n "${DISPLAY:-}" ] && xdpyinfo >/dev/null 2>&1 && break; sleep 0.2; done

XDG_DATA_HOME="$data_home" GDK_BACKEND=x11 "$binary" >"$out/app.log" 2>&1 &
app=$!
trap 'kill "$app" 2>/dev/null; wait "$app" 2>/dev/null' EXIT

win=""
for _ in $(seq 1 60); do
  win="$(xdotool search --name '^Feynman$' 2>/dev/null | head -1)"
  [ -n "$win" ] && break
  kill -0 "$app" 2>/dev/null || break
  sleep 0.5
done
if [ -z "$win" ]; then
  fail "window: no window titled Feynman within 30 s (see app.log)"
  exit 1
fi
pass "window titled Feynman opened"
sleep 2 # let the webview paint

size() { xwininfo -id "$win" | awk '/Width:/{w=$2} /Height:/{h=$2} END{print w "x" h}'; }
s="$(size)"
[ "$s" = "1280x800" ] && pass "default size 1280x800" || fail "default size: got $s, want 1280x800"

xdotool windowsize "$win" 500 400; sleep 1
s="$(size)"
[ "$s" = "960x640" ] && pass "minimum size 960x640 enforced" || fail "minimum size: resized to 500x400, got $s, want 960x640"
xdotool windowsize "$win" 1280 800; sleep 1

if [ -d "$data_home/com.feynman.app.dev" ]; then
  pass "dev data directory com.feynman.app.dev created"
else
  fail "data directory: $data_home/com.feynman.app.dev missing (found: $(ls "$data_home" 2>/dev/null | tr '\n' ' '))"
fi
[ -e "$data_home/com.feynman.app" ] && fail "data directory: the release directory com.feynman.app was created by a dev build"

if import -window "$win" "$out/screenshot.png" 2>/dev/null; then pass "screenshot saved"; else fail "screenshot: import failed"; fi

kill -0 "$app" 2>/dev/null && pass "app still running after checks" || fail "app exited during the checks (see app.log)"
if grep -qiE 'panicked|error while running' "$out/app.log"; then fail "app.log contains a panic or fatal error"; fi

[ "$fails" -eq 0 ] && echo "SMOKE: pass" || echo "SMOKE: fail ($fails)"
exit $((fails > 0))
