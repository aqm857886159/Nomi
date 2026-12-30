#!/usr/bin/env bash
# 每个会话每个文件提醒一次 R5.1。
set +e
INPUT="$(cat)"
case "$INPUT" in
  *catalog*|*connectors*|*videoCapabilities*|*imageCapabilities*|*audioCapabilities*|*textModelCapabilities.ts*|*modelArchetypes*|*\\u*) ;;
  *) exit 0 ;;
esac
SC_INPUT="$INPUT" python3 <<'PY' 2>/dev/null
import os, sys, json, re
try:
    d = json.loads(os.environ.get("SC_INPUT", "") or "{}")
except Exception:
    sys.exit(0)
fp = ((d.get("tool_input", {}) or {}).get("file_path", "") or "").replace("\\", "/")
WIRE_DIRS = ("electron/catalog/", "electron/connectors/", "electron/shared/videoCapabilities/",
             "electron/shared/imageCapabilities/", "electron/shared/audioCapabilities/", "electron/shared/textModelCapabilities.ts", "electron/shared/modelArchetypes/")
if not fp.endswith(".ts") or not any(w in fp for w in WIRE_DIRS):
    sys.exit(0)
name = fp.rsplit("/", 1)[-1]
if ".test." in name or name.endswith(".generated.ts"):
    sys.exit(0)
INFRA = ("catalogStore.ts", "catalogCommit.ts",
         "modelLabel.ts", "modelKindHeuristic.ts", "archetypeInput.ts", "assetLocalization.ts",
         "connectorPrefsStore.ts", "registry.ts",
         "credentialConfigFields.ts", "networkConfigStore.ts")
if name in INFRA:
    sys.exit(0)
sid = str(d.get("session_id") or "")
root = os.environ.get("CLAUDE_PROJECT_DIR") or d.get("cwd") or ""
state_path = ""
seen = []
if sid and root:
    safe = re.sub(r"[^a-zA-Z0-9_-]", "_", sid)[:80]
    state_path = os.path.join(root, ".claude", f"model-doc-seen-{safe}.json")
    try:
        seen = json.load(open(state_path))
        if not isinstance(seen, list):
            seen = []
    except Exception:
        seen = []
    if fp in seen:
        sys.exit(0)
    seen.append(fp)
    try:
        os.makedirs(os.path.dirname(state_path), exist_ok=True)
        with open(state_path, "w") as f:
            json.dump(seen, f)
    except Exception:
        pass
msg = (
    f"【R5.1】正在改 {name}。"
    "①先抓真实官方现役文档（WebFetch/Context7，禁凭记忆），{变体×模式×参数}逐字段对账；"
    "②合同测试 + 请求构造干跑逐字段比对文档 + 免费探针覆盖全部模式；"
    "③前两段全绿、且这笔花费批过，每个模型才发一次最小真实生成，双验提示词与参考特征；没批过就停在离线，写未封印。"
    "官方能力默认全暴露（R5.1，docs/engineering/rules.json），未交付写原因和后续。"
)
print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": msg}}))
PY
exit 0
