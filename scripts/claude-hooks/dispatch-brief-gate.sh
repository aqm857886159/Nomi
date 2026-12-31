#!/usr/bin/env bash
# PreToolUse(Agent)：派工词里引用的任务书先过派工检查；没引用任务书的，派工词本身查「照谁做 / 为什么不给 Gemini」。缺项阻断。
# 哪些路径算任务书、怎么查，都在 scripts/check-dispatch-brief.mjs（dispatchBriefFiles / checkPrompt），这里只接线。
INPUT="$(cat)"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
printf '%s' "$INPUT" | node "$repo/scripts/check-dispatch-brief.mjs" --prompt
status=$?
[ "$status" -eq 0 ] && exit 0
# 检查脚本自己坏掉时只拦提到任务书的派工（和查出缺项一样退 2）；没提的放行并报错，免得一坏全停。
case "$INPUT" in *briefs*|*任务书*|*派工书*) exit 2 ;; esac
[ "$status" -eq 2 ] && exit 2
exit 1
