#!/usr/bin/env bash
# SessionStart hook —— 工程体系的数，一行（和每日雷达同一个位置）。判断与格式全在 scripts/eng-metrics.mjs。
# 只看趋势，**不作为任何通过条件**：任何一项拿不到就在行里明说「—（原因）」，脚本自己永远 exit 0；
# CI 数据一天只打一次 API（缓存在 .claude/eng-metrics-cache.json）。脚本跑不起来不拦开工，但要说没算出来，不印一行空的。
set +e
ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
echo "【工程数】$(node "$ROOT/scripts/eng-metrics.mjs" 2>/dev/null || echo '没算出来，跑 node scripts/eng-metrics.mjs 看原因')"
exit 0
