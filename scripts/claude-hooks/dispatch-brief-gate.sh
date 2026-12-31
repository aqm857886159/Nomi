#!/usr/bin/env bash
# PreToolUse(Agent)：派工词里引用的任务书先过派工检查；缺项阻断，补齐后可重新派线。
# PreToolUse(SendMessage)：给在做的人补话时加要求没写来处，只提醒不拦（脚本坏了也不拦，退 1）。
# 哪些路径算任务书、怎么查，都在 scripts/check-dispatch-brief.mjs（dispatchBriefFiles / checkPrompt），这里只接线。
INPUT="$(cat)"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ "$INPUT" =~ \"tool_name\":[[:space:]]*\"SendMessage\" ]]; then
  printf '%s' "$INPUT" | node "$repo/scripts/check-dispatch-brief.mjs" --prompt || exit 1
  exit 0
fi
# 没提任务书的派工和它无关，先放行：检查脚本坏了也只拦提到任务书的，不会拦下所有派工。
case "$INPUT" in *briefs*|*任务书*|*派工书*) ;; *) exit 0 ;; esac
printf '%s' "$INPUT" | node "$repo/scripts/check-dispatch-brief.mjs" --prompt || exit 2
exit 0
