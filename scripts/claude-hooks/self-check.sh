#!/usr/bin/env bash
# UserPromptSubmit hook —— 关键词命中时注入对应规则提醒 + 结尾三刻锚点；非人类/自动化消息直接静默跳过。
# 支持 session_id 维度去重（默认 10 轮 / 30 分钟内不重复注入同一块或常驻三刻；NOMI_SELF_CHECK_NO_DEDUPE=1 可关闭）。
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

const PRIOR_TAIL = 'A/B 分流照 P5②，A 查 ≥3 个先例，记「出处·做法·改了/确认了」入设计卡 ★0'
const research = (id, re, name, ask) => [id, re, `【调研 · ${name}】${ask}｜${PRIOR_TAIL}`]
const BLOCKS = [
  ['design-card', /付费|扣费|花钱|确认.*生成|批量生成|长跑|队列|取消|中断|断网|新页面|新面板|新界面|画新|新增.*(面板|页面|界面|区域)|从零.*(设计|做)|出个样|样张|mockup/i,
    '【设计卡】动手前先写 docs/engineering/design-card.md：碰花钱 / 长跑 / 可打断 / 新界面填 9 格，合并前由另一条线独立验收；其他改动填 ★1/2/3/4/9｜可见 UI 先看真界面与 docs/design/nomi-design-system.md（加/挪控件看 §1.5），在 Claude Design 画布出高保真稿，没写这份改动的人拍板（命中 AUTO 停下清单的交用户），落 docs/design/boards/ 的 .board.json，再用生产组件和真实宿主数据复刻（docs/engineering/design-pipeline.md）\n'],
  ['model-integration', /接入模型|接模型|新模型|模型档案|模型能力|archetype|供应商模型/i,
    '【接入模型 · R5.1】先按官方现役文档把能力列全，默认全部暴露并能用；对齐已接入型号、默认值够用都不是砍能力的理由，没交付的进能力矩阵写原因和后续，付费封印只排期。正本 docs/engineering/rules.json 的 R5.1，细节 docs/engineering-rules.md\n'],
  ['prior-art', priorArtRe,
    `【先查别人 · R5】默认是接入（P0），凭记忆判断 = 没查｜碰三方库的 API → Context7 查官方文档(R5.1)｜碰已登记核心依赖区（${priorArtScopes}；真源 docs/engineering/framework-boundaries.json）写包装前先查三项：(a) 已装 vs 最新上游版本与 changelog；(b) 官方文档 + 2–3 个同类；(c) 升级或原生 API 能否先删掉既有自写代码｜碰框架/SDK/运行时或它没用过的层 → 四列表 + 参考实现逐层对照(R5.4)｜外部格式/协议先找规范、写偏差与理由\n`],
  research('research-direction', /产品方向|做不做|值不值得做|要不要做|立项|竞品|对标/i, '产品方向', '别人怎么解决、用户怎么凑合？'),
  research('research-interaction', /交互|操作方式|手势|信息架构|快捷键设计/i, '交互', '同类与交互组件、图标语义及踩坑先看再画，摘要放图旁'),
  research('research-tech', /选型|技术方案|架构方案|方案对比|换.{0,4}(库|框架)/i, '技术选型', '开源源码（核 LICENSE 和 file:line）+ 官方文档（Context7），坏先例也写'),
  research('research-format', /文件格式|导出格式|协议规范|OTIO|FCPXML|EDL/i, '外部格式', '先找规范，写我们的偏差与理由'),
  research('research-generic', /自己写|自写|造轮子|重新实现|通用能力/i, '通用能力', '不是我们独有的先找现成的(P0)；自写要登记，理由只认领域约束'),
  research('research-pitfalls', /论坛|issue 里|postmortem|事故复盘|别人踩|踩过的坑/i, '别人踩的坑', '读论坛 / issue / 事故复盘里真实的失败，不只读宣传页'),
  research('research-rules', /改规则|新规则|加一条规则|规则变更|新增门岗|rules\.json/i, '规则本身', '照 docs/engineering-rules.md「规则的增、理、删」；别人的流程模板怎么管这件事？'),
  ['completion', /做完|修好|验收|走查|交付|给你看|可以合了|完成了/i,
    '【报完成前 · R13】Agent/工具/契约改动 → 真实模型跑 2–3 个真任务，写做成没有、哪一步不顺｜功能交付 → 设计卡 ★1 的真实任务跑通闭环、冒出的问题全修掉｜画布/性能/导入/导出测试 → 素材必须是 NOMI_REAL_MEDIA_DIR 登记过的真素材｜判据 docs/engineering-rules.md R13\n'],
  ['root-cause', /bug|回归|根因|修复|崩|卡死|报错/i,
    '【修根因 · P2】三层照 P2 交；动代码前走 .agents/skills/root-cause-remediation/SKILL.md，先答四问：①身份 是不是在入口之后，靠解析、分支、列清单、再算一遍，去找回本该带着的信息？②状态 到点以后归谁跟、谁负责结束？「不知道」和过期的知道，有没有被当成失败、没发生或还对？③目的 目标那句是谁、在改之前写的？什么都不做、全部拦下时，目标测试红不红？④挡 代价落在谁身上？「不做」不是目的的话，在弥补哪一条？同一处近 14 天第 3 个 fix → 先方向检查(RW)\n'],
  ['direction-check', /第 ?([3-9]|[三四五六七八九十]|[0-9]{2,}) ?轮|再修|又坏了|又坏|还是不对|还是有问题|修了又|反复修|越修越/i,
    '【方向检查 · RW】反复修的信号：先 node scripts/fix-churn.mjs <路径>；命中或已是第 3 轮 → 先写特征测试钉住现状，再按 docs/engineering/direction-check-template.md 做类根因复盘（归类表、为什么一直冒、三条路对比），复盘由没参与过这几轮的线先写；谁来定、可见坏结果怎么办照 RW｜fix 提交碰热点要带 Direction-Check: <复盘文档路径>\n'],
  ['dispatch-token', /派工|派活|子 ?agent|任务书|并行|开 ?lane|token|额度/i,
    '【派工 · 省 token】先数轮次：同一处第 3 轮就停，改派复盘｜任务书写清范围 / 不碰清单 / 停点，发前跑 node scripts/check-dispatch-brief.mjs <任务书>｜开写码线前跑 node scripts/line-capacity.mjs，先派 Mac2，默认 Sonnet，不再派子 agent｜读结论不读过程，长输出落文件，卡住 3 次就停下报告（R27，编排手册 §20）\n'],
  ['commands', /gates|check:|门岗|命令|pnpm run/i,
    '【命令全表】在 docs/engineering/commands.md；推送前快检与 CI 怎么分工见 docs/engineering/delivery-and-review.md｜门岗红了先读它红在哪条判据，不许抬基线或预算挤 PR(R17)｜文件超行数按职责拆，压行或删注释不算(R9)\n'],
  ['delivery', /合并|merge|收据|verify-merged|preflight|开 ?PR|交工|推送/i,
    '【交付 · R11/R22】先 pnpm run delivery:preflight｜合并只由协调会话做（开 PR 发号不自合）：CI 绿 + 扫描干净就合，等收据有上限，被取消的 main 运行可由首个全覆盖的绿色后继批验，收据红了立刻停、交人定修或回滚｜docs/engineering/delivery-and-review.md\n'],
]

const FOOTER = [
  '【动手前 · 到这三刻必停（详解 CLAUDE.md）】',
  '① 动手前按序想清楚(P5)：要做成什么 → 谁做得最好 → 约束和会被连带的另一面 → 方案 → 先做一个样 → 再铺开｜不是我们独有的先找现成的接入(P0)｜碰花钱/长跑/可打断/新界面先写设计卡 design-card',
  '② 报完成前：全绿≠完成(P3)。截图要自己亲眼 Read 过、来自用户将跑的那个构建；没闭环别说「做完」(R13)',
  '③ push 前仅冲突或同改文件才并 origin/main。钩子快检，CI 全绿才合(R11/R22)',
  '贯穿：修根因不修症状(P2)｜加新必删旧(P1)｜同一处第 3 次修 → 先做类根因复盘(RW)',
].join('\n')

const noDedupe = process.env.NOMI_SELF_CHECK_NO_DEDUPE === '1'
const useDedupe = !noDedupe && Boolean(sessionId && root)
const windowTurns = Number(process.env.NOMI_SELF_CHECK_DEDUPE_TURNS || 10)
const ttlMs = Number(process.env.NOMI_SELF_CHECK_DEDUPE_MS || 30 * 60 * 1000)
const now = Date.now()
const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
const stateFile = path.join(root, '.claude', `self-check-state-${safeSession}.json`)

let state = { turn: 0, blocks: {}, footer: null }
if (useDedupe) {
  try { state = { turn: 0, blocks: {}, footer: null, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) } } catch {}
}
state.turn = Number(state.turn || 0) + 1
const isRecent = (entry) => entry && (now - entry.at) < ttlMs && (state.turn - entry.turn) < windowTurns

const hitIds = []
const out = []
for (const [id, re, text] of BLOCKS) {
  if (!trimmed || !re.test(trimmed)) continue
  hitIds.push(id)
  if (useDedupe && isRecent(state.blocks[id])) continue
  state.blocks[id] = { turn: state.turn, at: now }
  out.push(text)
}

if (!useDedupe || !isRecent(state.footer)) {
  state.footer = { turn: state.turn, at: now }
  out.push(FOOTER)
}

if (hitIds.length && root) {
  try {
    const logFile = path.join(root, '.claude', 'self-check-hits.log')
    fs.mkdirSync(path.dirname(logFile), { recursive: true })
    const ts = new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z')
    fs.appendFileSync(logFile, hitIds.map((id) => `${ts}|${id}\n`).join(''))
  } catch {}
}

if (useDedupe) {
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true })
    fs.writeFileSync(stateFile, JSON.stringify(state))
  } catch {}
}

if (out.length) process.stdout.write(`${out.join('\n')}\n`)
NODE
)"
SC_RC=$?
[ "$SC_RC" -eq 10 ] && exit 0

[ -n "$SC_OUT" ] && printf '%s\n' "$SC_OUT"
exit 0
