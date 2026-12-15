#!/usr/bin/env bash
# SessionStart only warms the advisory edit index.
ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
if [ -f "$ROOT/scripts/edit-time-index.mjs" ]; then
  node "$ROOT/scripts/edit-time-index.mjs" --build --background
fi
exit 0
