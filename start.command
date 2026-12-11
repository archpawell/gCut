#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

export PATH="$SCRIPT_DIR/local_tools/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

chmod +x "$0" 2>/dev/null || true

PORT="${PORT:-3456}"
URL="http://localhost:${PORT}"

EXISTING_PIDS="$(lsof -iTCP:"${PORT}" -sTCP:LISTEN -t 2>/dev/null || true)"
if [ -n "${EXISTING_PIDS}" ]; then
  echo "Stopping previous gCut instance on port ${PORT} (PID: ${EXISTING_PIDS})..."
  echo "${EXISTING_PIDS}" | xargs kill -TERM 2>/dev/null || true
  for _ in $(seq 1 20); do
    if ! lsof -iTCP:"${PORT}" -sTCP:LISTEN -t >/dev/null 2>&1; then
      break
    fi
    sleep 0.15
  done
  STILL_RUNNING="$(lsof -iTCP:"${PORT}" -sTCP:LISTEN -t 2>/dev/null || true)"
  if [ -n "${STILL_RUNNING}" ]; then
    echo "${STILL_RUNNING}" | xargs kill -9 2>/dev/null || true
    sleep 0.2
  fi
fi

if command -v python3 >/dev/null 2>&1 && [ -f "server.py" ]; then
  (
    for _ in $(seq 1 40); do
      if curl -s "${URL}/api/system/status" >/dev/null 2>&1; then
        if [ "${GCUT_NO_OPEN:-0}" != "1" ]; then
          open "${URL}"
        fi
        break
      fi
      sleep 0.25
    done
  ) &

  echo "Starting gCut (Python 3 backend) on ${URL}..."
  exec python3 server.py
elif command -v node >/dev/null 2>&1 && [ -f "server.js" ]; then
  if [ ! -d "node_modules" ]; then
    echo "Installing dependencies..."
    npm install
  fi

  (
    for _ in $(seq 1 40); do
      if curl -s "${URL}/api/system/status" >/dev/null 2>&1; then
        if [ "${GCUT_NO_OPEN:-0}" != "1" ]; then
          open "${URL}"
        fi
        break
      fi
      sleep 0.25
    done
  ) &

  echo "Starting gCut (Node.js fallback) on ${URL}..."
  exec node server.js
else
  echo "Error: Neither python3 (server.py) nor node (server.js) is available."
  echo "On macOS, install Apple Command Line Tools via: xcode-select --install"
  read -r -p "Press Enter to exit..."
  exit 1
fi
