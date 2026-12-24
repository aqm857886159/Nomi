#!/usr/bin/env bash
# PreToolUse(Write|Edit)：写 docs/plan/*.md 或动 package.json 时软注入 R5 选型提醒（每个 session_id + 目标只提示一次）。
set +e
INPUT="$(cat)"
case "$INPUT" in
  *package.json*|*docs/plan*|*docs\\plan*|*\\u*) ;;
  *) exit 0 ;;
esac
SC_INPUT="$INPUT" python3 <<'PY' 2>/dev/null
import os, sys, json, re
try:
    d = json.loads(os.environ.get("SC_INPUT", "") or "{}")
except Exception:
    sys.exit(0)
fp = ((d.get("tool_input", {}) or {}).get("file_path", "") or "").replace("\\", "/")
hit_pkg = fp.endswith("package.json")
hit_plan = "/docs/plan/" in fp and fp.endswith(".md")
if not (hit_pkg or hit_plan):
    sys.exit(0)
key = "package.json" if hit_pkg else fp
sid = str(d.get("session_id") or "")
root = os.environ.get("CLAUDE_PROJECT_DIR") or d.get("cwd") or ""
if sid and root:
    safe = re.sub(r"[^a-zA-Z0-9_-]", "_", sid)[:80]
    state_path = os.path.join(root, ".claude", f"stack-currency-seen-{safe}.json")
    try:
        seen = json.load(open(state_path))
        if not isinstance(seen, list):
            seen = []
    except Exception:
        seen = []
    if key in seen:
        sys.exit(0)
    seen.append(key)
    try:
        os.makedirs(os.path.dirname(state_path), exist_ok=True)
        with open(state_path, "w") as f:
            json.dump(seen, f)
    except Exception:
        pass
what = "动 package.json（加依赖）" if hit_pkg else "写 docs/plan 方案"
msg = (
    f"【R5 · 选型实查最新】你正在{what}。若可能引入新框架/技术栈："
    "① 先 Context7 拉最新文档与版本；② web 扫现役框架；③ 别凭记忆判断；"
    "④ 涉及取舍给用户对比表（R5.1 / R5.4）；"
    "⑤ 碰框架/SDK/运行时 → 先四列表「它提供/我们用了/我们另写了/我们拆散了」+ 参考实现逐层对照（R5.4）；碰外部格式/协议 → 写规范与偏差理由。"
)
print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": msg}}))
PY
exit 0
