#!/usr/bin/env bash
# UserPromptSubmit hook —— 关键词命中时给一条指路：一次最多一条、不超过两行，同一会话说过的不再说。
# 开工页已经写着的不在这里重复。自动化消息静默跳过；NOMI_SELF_CHECK_NO_DEDUPE=1 关掉去重。
# 正本：CLAUDE.md 与 docs/engineering/rules.json。
set +e

ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
RAW_INPUT=""
if [ -n "${CLAUDE_USER_PROMPT+x}" ] && [ -n "$CLAUDE_USER_PROMPT" ]; then
  # 纯 bash 快速跳过 5 类明确固定外层自动化信封（测试兜底路径）
  _trimmed="${CLAUDE_USER_PROMPT#"${CLAUDE_USER_PROMPT%%[![:space:]]*}"}"
  case "$_trimmed" in
    "<task-notification>"*|"<SYSTEM_MESSAGE>"*|"[Message] timestamp="*|"[plan review due]"*|"Quiet 5-min "*)
      exit 0
      ;;
  esac
elif [ ! -t 0 ]; then
  RAW_INPUT="$(cat)"
  # 纯 bash 预筛：仅跳过 5 类明确固定外层信封；空/空白/不确定一律放行进提醒（兼容 t-text 评测与宁多发不漏发）
  if [[ "$RAW_INPUT" =~ \"prompt\"[[:space:]]*:[[:space:]]*\"[[:space:]]*(\<task-notification\>|\<SYSTEM_MESSAGE\>|\[Message\]\ timestamp=|\[plan\ review\ due\]|Quiet\ 5-min\ ) ]]; then
    exit 0
  fi
fi

command -v node >/dev/null 2>&1 || exit 0
SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

SC_OUT="$(SC_ROOT="$ROOT" SC_SCRIPT_ROOT="$SCRIPT_ROOT" SC_ENV_PROMPT="${CLAUDE_USER_PROMPT:-}" SC_RAW="$RAW_INPUT" node <<'NODE'
const fs = require('node:fs')
const path = require('node:path')

const SKIP_RE = /^(?:<task-notification>|<SYSTEM_MESSAGE>|\[Message\] timestamp=|\[plan review due\]|Quiet 5-min )/
const root = process.env.SC_ROOT || ''
const scriptRoot = process.env.SC_SCRIPT_ROOT || ''
const raw = process.env.SC_RAW || ''
let prompt = process.env.SC_ENV_PROMPT || ''
let sessionId = ''
let badJson = false

if (!prompt && raw) {
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') {
      prompt = parsed.prompt == null ? '' : String(parsed.prompt)
      sessionId = parsed.session_id == null ? '' : String(parsed.session_id)
    }
  } catch {
    badJson = true
  }
}

const trimmed = prompt.trim()
if (!badJson && trimmed && SKIP_RE.test(trimmed)) process.exit(10)

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
let fbFile = path.join(root, 'docs/engineering/framework-boundaries.json')
if (!fs.existsSync(fbFile)) fbFile = path.join(scriptRoot, 'docs/engineering/framework-boundaries.json')
let topScopes = []
if (fs.existsSync(fbFile)) {
  try {
    const fb = JSON.parse(fs.readFileSync(fbFile, 'utf8'))
    const all = new Set()
    for (const fw of fb.frameworks || []) {
      for (const c of fw.capabilities || []) for (const s of c.scope || []) all.add(String(s).replace(/\/+$/, ''))
      for (const s of fw.surface?.scope || []) all.add(String(s).replace(/\/+$/, ''))
    }
    const sorted = [...all].filter(Boolean).sort()
    topScopes = sorted.filter((s) => !sorted.some((p) => p !== s && s.startsWith(p + '/')))
  } catch {}
}

// 目录范围一律要求左边界 + 尾部斜杠，防止 bare `src` 等根名误伤 "check src" / "description" / "resource"
const scopeParts = topScopes.map((s) => `(?:^|[^\\w-])${esc(s)}\\/`)
const priorArtBase = 'package\\.json|SDK|框架|三方库|第三方|依赖升级|MCP|供应商 ?API|@xyflow|pi-coding-agent|pi-agent-core|mcpProtocol|核心依赖'
const priorArtRe = new RegExp(scopeParts.length ? `${priorArtBase}|${scopeParts.join('|')}` : priorArtBase, 'i')
const priorArtScopes = topScopes.length
  ? topScopes.map((s) => `${s}/`).join('、')
  : 'docs/engineering/framework-boundaries.json 登记目录'

const BLOCKS = [
  ['model-integration', /接入模型|接模型|新模型|模型档案|模型能力|archetype|供应商模型/i,
    '【接模型】规则 R5.1：官方能力全接，没交付的写原因。正本 docs/engineering/rules.json\n'],
  ['prior-art', priorArtRe,
    `【先查别人】先用现成的；碰三方库先查官方文档。核心依赖区：${priorArtScopes}\n`],
  ['direction-check', /第 ?([3-9]|[三四五六七八九十]|[0-9]{2,}) ?轮|又坏了|又坏|还是不对|还是有问题|修了又|反复修|越修越/i,
    '【反复修】照规则 RW「反复修先停下看类根因」；先跑 node scripts/fix-churn.mjs <路径>\n'],
  ['dispatch', /派工|派活|子 ?agent|任务书|开 ?lane/i,
    '【派工】规则 R27「派工」；开写码线前跑 node scripts/line-capacity.mjs\n'],
]

const noDedupe = process.env.NOMI_SELF_CHECK_NO_DEDUPE === '1'
const useDedupe = !noDedupe && Boolean(sessionId && root)
const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
const stateFile = path.join(root, '.claude', `self-check-state-${safeSession}.json`)

let said = []
if (useDedupe) {
  try { said = JSON.parse(fs.readFileSync(stateFile, 'utf8')).said || [] } catch {}
}

const hit = BLOCKS.find(([id, re]) => trimmed && re.test(trimmed) && !said.includes(id))
if (hit) {
  const [id, , text] = hit
  process.stdout.write(text)
  if (root) {
    try {
      fs.mkdirSync(path.join(root, '.claude'), { recursive: true })
      fs.appendFileSync(path.join(root, '.claude', 'self-check-hits.log'), `${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}|${id}\n`)
      if (useDedupe) fs.writeFileSync(stateFile, JSON.stringify({ said: [...said, id] }))
    } catch {}
  }
}
NODE
)"
SC_RC=$?
[ "$SC_RC" -eq 10 ] && exit 0

[ -n "$SC_OUT" ] && printf '%s\n' "$SC_OUT"
exit 0
