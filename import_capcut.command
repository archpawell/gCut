#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

export PATH="$SCRIPT_DIR/local_tools/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
chmod +x "$0" 2>/dev/null || true

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 was not found. On macOS, run: xcode-select --install"
  read -r -p "Press Enter to exit..."
  exit 1
fi

exec python3 "$SCRIPT_DIR/capcut_importer.py" "$@"
