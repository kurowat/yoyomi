#!/usr/bin/env bash
# GUI soak: launch native app with RM_SOAK=1 (JS cycles pages/filters/modals),
# sample RSS of app + WebKit web process. Usage: scripts/leak-soak.sh [seconds]
set -u
DUR="${1:-120}"
cd "$(dirname "$0")/.." || exit 1
RM_DEBUG=1 RM_SOAK=1 ./native/reading-manager >/tmp/opencode/leak-soak.log 2>&1 &
APP=$!
trap 'kill "$APP" 2>/dev/null' EXIT
sleep 5
WEB=$(pgrep -P "$APP" | head -1)
echo "app=$APP webprocess=${WEB:-none} sampling ${DUR}s every 5s"
end=$((SECONDS + DUR))
while [ "$SECONDS" -lt "$end" ]; do
  a=$(awk '/VmRSS/{print $2}' "/proc/$APP/status" 2>/dev/null || echo "?")
  w="-"
  [ -n "${WEB:-}" ] && w=$(awk '/VmRSS/{print $2}' "/proc/$WEB/status" 2>/dev/null || echo "?")
  echo "$(date +%H:%M:%S) app=${a}KB web=${w}KB"
  sleep 5
done
