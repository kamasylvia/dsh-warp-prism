#!/usr/bin/env bash
# 只读检查 macOS TCC 预授权状态（CUA 探机用）。不授予任何权限（tccutil reset 仅重置，
# 无任何 API 可静默授予 Accessibility/ScreenCapture，合法路径见文末清单）。
set -u

APP="${1:-/Applications/DeepSeek Harness.app}"
DB="$HOME/Library/Application Support/com.apple.TCC/TCC.db"

echo "== app identity =="
codesign -dv "$APP" 2>&1 | grep -E '^(Identifier|TeamIdentifier)=' || echo "codesign: unavailable"

echo "== TCC.db (read-only) =="
if [ ! -r "$DB" ]; then
  echo "TCC.db unreadable (needs Full Disk Access for this shell): $DB"
  exit 0
fi
q() { sqlite3 "file:$DB?mode=ro" "$1" 2>&1; }
echo "-- Accessibility / ScreenCapture / AppleEvents for DSH-like clients --"
q "SELECT service, client, auth_value, auth_reason FROM access WHERE service IN ('kTCCServiceAccessibility','kTCCServiceScreenCapture','kTCCServiceAppleEvents') AND (lower(client) LIKE '%deep%' OR lower(client) LIKE '%dsh%' OR lower(client) LIKE '%cua%' OR lower(client) LIKE '%harness%');"
echo "-- AppleEvents clients (all, last 20 by rowid) --"
q "SELECT client, auth_value FROM access WHERE service='kTCCServiceAppleEvents' ORDER BY rowid DESC LIMIT 20;"
echo "auth_value: 0=unknown/denied-by-default 1=allowed 2=denied (schema dependent; verify in System Settings)"
echo "== manual grant path (no CLI grant exists) =="
echo "System Settings > Privacy & Security > Accessibility / Screen Recording / Automation:"
echo "  add the DSH app (and the CUA helper) and toggle on. tccutil can only reset, never grant."
