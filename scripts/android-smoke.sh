#!/usr/bin/env bash
# Android launch smoke test: install the release APK on a running emulator, start it, and fail if the
# process dies or React Native reports a fatal JS error. Writes a screenshot and logcat for review.
set -euo pipefail
APK="${1:?usage: android-smoke.sh <apk>}"
PKG=vn.familyheritage.app
OUT=android-smoke
mkdir -p "$OUT"

adb wait-for-device
adb install -r "$APK"
adb logcat -c
adb shell am start -W -n "$PKG/.MainActivity"
sleep 25

adb logcat -d > "$OUT/logcat.txt" || true
adb exec-out screencap -p > "$OUT/launch.png" || true

if ! adb shell pidof "$PKG" > /dev/null; then
  echo "App process is not running after launch"; grep -E "FATAL|AndroidRuntime" "$OUT/logcat.txt" | head -50 || true; exit 1
fi
if grep -E "FATAL EXCEPTION|ReactNativeJS.*(Error|Invariant)" "$OUT/logcat.txt" | grep -v "Network request failed" > "$OUT/errors.txt"; then
  echo "Fatal errors in logcat:"; head -50 "$OUT/errors.txt"; exit 1
fi
echo "Android smoke test passed: $PKG launched and stayed alive."
