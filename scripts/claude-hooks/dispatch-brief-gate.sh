#!/usr/bin/env bash
# PreToolUse(Agent)：派工词里引用的任务书先过派工检查；缺项阻断，补齐后可重新派线。
# 哪些路径算任务书、怎么查，都在 scripts/check-dispatch-brief.mjs（dispatchBriefFiles / checkPrompt），这里只接线。
command -v node >/dev/null 2>&1 || exit 0
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
node "$repo/scripts/check-dispatch-brief.mjs" --prompt || exit 2
exit 0
