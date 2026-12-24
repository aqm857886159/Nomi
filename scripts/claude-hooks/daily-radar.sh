#!/usr/bin/env bash
# SessionStart hook —— 每日雷达（仅在主/协调会话触发；worker subagent 静默跳过）。
# 判断与格式全在 scripts/daily-radar-session.mjs（细则见 docs/engineering/daily-radars.md）。
set +e
[ -n "${CLAUDE_AGENT_ID:-}${CLAUDE_SUBAGENT:-}${CLAUDE_CODE_AGENT_TYPE:-}" ] && exit 0
if [ ! -t 0 ]; then
  INPUT="$(cat)"
  case "$INPUT" in
    *agent_id*|*agent_type*|*parent_session_id*)
      if command -v node >/dev/null 2>&1; then
        printf '%s' "$INPUT" | node -e '
          let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{
            try{const o=JSON.parse(d);if(o&&(o.agent_id||o.agent_type||o.parent_session_id))process.exit(10)}catch{}
          })
        ' 2>/dev/null
        [ $? -eq 10 ] && exit 0
      fi
      ;;
  esac
fi
ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
[ -f "$ROOT/scripts/daily-radar-session.mjs" ] || exit 0
exec node "$ROOT/scripts/daily-radar-session.mjs"
