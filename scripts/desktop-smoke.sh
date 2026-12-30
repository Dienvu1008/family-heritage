#!/usr/bin/env bash
# Desktop launch smoke test: start the release binary (first run shows the bundled setup page), wait,
# and fail if the process exited. Linux runs under a virtual X server.
set -uo pipefail
BIN=apps/desktop/src-tauri/target/release/gia-pha
[ "${RUNNER_OS:-}" = "Windows" ] && BIN="$BIN.exe"
[ -x "$BIN" ] || { echo "missing binary $BIN"; exit 1; }

if [ "${RUNNER_OS:-}" = "Linux" ]; then
  xvfb-run -a "$BIN" > desktop-smoke.log 2>&1 &
else
  "$BIN" > desktop-smoke.log 2>&1 &
fi
PID=$!
sleep 20
if [ "${RUNNER_OS:-}" = "Windows" ]; then
  alive() { tasklist //FI "IMAGENAME eq gia-pha.exe" | grep -qi gia-pha.exe; }
else
  alive() { kill -0 "$PID" 2> /dev/null; }
fi
if ! alive; then
  echo "Desktop app exited during startup:"; cat desktop-smoke.log; exit 1
fi
echo "Desktop smoke test passed: app is running after 20 s."
if [ "${RUNNER_OS:-}" = "Windows" ]; then taskkill //F //IM gia-pha.exe > /dev/null 2>&1 || true; else pkill -f "$BIN" || true; kill "$PID" 2> /dev/null || true; fi
exit 0
