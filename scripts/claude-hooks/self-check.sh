#!/usr/bin/env bash
# UserPromptSubmit hook —— 关键词命中时注入对应规则提醒 + 结尾三刻锚点；非人类/自动化消息直接静默跳过。
# 支持 session_id 维度去重（默认 10 轮 / 30 分钟内不重复注入同一块或常驻三刻；NOMI_SELF_CHECK_NO_DEDUPE=1 可关闭）。
# 正本：CLAUDE.md 与 docs/engineering/rules.json。
set +e

ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
RAW_INPUT=""
if [ -n "${CLAUDE_USER_PROMPT+x}" ] && [ -n "$CLAUDE_USER_PROMPT" ]; then
  # 纯 bash 快速跳过自动化/空白环境变量输入（测试兜底路径）
  _trimmed="${CLAUDE_USER_PROMPT#"${CLAUDE_USER_PROMPT%%[![:space:]]*}"}"
  [ -z "$_trimmed" ] && exit 0
  case "$_trimmed" in
    "<task-notification>"*|"<SYSTEM_MESSAGE>"*|"[Message] timestamp="*|"[plan review due]"*|"Quiet 5-min "*)
      exit 0
      ;;
  esac
elif [ ! -t 0 ]; then
  RAW_INPUT="$(cat)"
  _raw_trim="${RAW_INPUT#"${RAW_INPUT%%[![:space:]]*}"}"
  [ -z "$_raw_trim" ] && exit 0
  # 纯 bash 预筛：仅跳过明确的固定外层信封格式或空白 prompt；不确定一律放行进提醒
  if [[ "$RAW_INPUT" =~ \"prompt\"[[:space:]]*:[[:space:]]*\"[[:space:]]*(\<task-notification\>|\<SYSTEM_MESSAGE\>|\[Message\]\ timestamp=|\[plan\ review\ due\]|Quiet\ 5-min\ |\") ]]; then
    exit 0
  fi
else
  exit 0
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
if (!badJson && (!trimmed || SKIP_RE.test(trimmed))) process.exit(10)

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

const PRIOR_TAIL = 'A/B分流→A走L1机制跨界/L2同类/L3交互组件Icon→L4落点，查 ≥3 个先例记「出处·做法·改了/确认了」入 ★0'
const BLOCKS = [
  ['design-card', /付费|扣费|花钱|确认.*生成|批量生成|长跑|队列|取消|中断|断网|新页面|新面板|新界面|画新|新增.*(面板|页面|界面|区域)|从零.*(设计|做)|出个样|样张|mockup/i,
    '【设计卡】碰花钱 / 长跑 / 可打断 / 新界面 → 动手前先写设计卡 docs/engineering/design-card.md（四类 9 格全填，其他改动只填 ★1/2/3/4/9），PR 正文 ## 设计卡 放链接；四类合并前还要另一条线独立验收（## 独立验收，验收线编号不能与实现线相同）｜可见 UI 按 P5/R8 先看真界面与 docs/design/nomi-design-system.md（加/挪控件看 §1.5），在 Claude Design 画布出高保真稿，核对后拍板（大改交用户，见 AUTO），落 docs/design/boards/ 下的 .board.json 清单，再用生产组件和真实宿主数据复刻。手写 HTML/widget 只作 exploration；跑 check:board-parity 和 check:mockup-contracts（docs/engineering/design-pipeline.md）\n'],
  ['model-integration', /接入模型|接模型|新模型|模型档案|模型能力|archetype|供应商模型/i,
    '【接入模型 · R5.1】先按官方现役文档把能力列全。默认全部暴露并能用：改控件、节点、请求映射、花费预估、预览和测试去适应模型。对齐最近已接入型号、不新开机制、不新增参数、节点一次一张、默认值够用，都不是砍能力的理由。没在本次交付的写进能力矩阵（官方能力、出处、Nomi 落点、状态），未交付要有具体原因和后续；付费封印只排期，不砍范围。正本 docs/engineering/rules.json 的 R5.1，细节 docs/engineering-rules.md。\n'],
  ['prior-art', priorArtRe,
    `【先查别人 · R5】结论默认是接入（P0），凭记忆判断 = 没查｜碰三方库的 API → Context7 查官方文档(R5.1)｜碰已登记核心依赖区（${priorArtScopes}；真源 docs/engineering/framework-boundaries.json）写包装前必先查三项：(a) 已装 vs 最新上游 npm 版本与 changelog；(b) 官方文档 + 2–3 个同类世界一流产品；(c) 升级或框架原生 API 能否先删掉既有自写代码｜碰框架/SDK/运行时或它没用过的层 → 四列表「它提供/我们用了/我们另写了/我们拆散了」＋参考实现逐层对照（一致·有意不同[理由须是领域约束]·没想到）(R5.4)｜外部也读写的格式/协议先找规范、写偏差与理由（建议档）\n`],
  ['research-direction', /产品方向|做不做|值不值得做|要不要做|立项|竞品|对标/i,
    `【调研 · 产品方向】别人怎么解决、用户怎么凑合？${PRIOR_TAIL}`],
  ['research-interaction', /交互|操作方式|手势|信息架构|快捷键设计/i,
    `【调研 · 交互】L2同类与L3交互组件Icon语义及踩坑先看再画，摘要放图旁｜${PRIOR_TAIL}`],
  ['research-tech', /选型|技术方案|架构方案|方案对比|换.{0,4}(库|框架)/i,
    `【调研 · 技术选型】L1机制跨界开源源码(核LICENSE/file:line)+官方文档(Context7)，坏先例也写｜${PRIOR_TAIL}`],
  ['research-format', /文件格式|导出格式|协议规范|OTIO|FCPXML|EDL/i,
    `【调研 · 外部格式】先找规范，写我们的偏差与理由｜${PRIOR_TAIL}`],
  ['research-generic', /自己写|自写|造轮子|重新实现|通用能力/i,
    `【调研 · 通用能力】不是我们独有的 → 先找现成的(P0)；自写要登记，理由只认领域约束｜${PRIOR_TAIL}`],
  ['research-pitfalls', /论坛|issue 里|postmortem|事故复盘|别人踩|踩过的坑/i,
    `【调研 · 别人踩的坑】读论坛 / issue / 事故复盘里真实的失败，不只读宣传页｜${PRIOR_TAIL}`],
  ['research-metrics', /指标|量具|埋点|成功率|基线/i,
    '【调研 · 指标】每个指标点名量具(evals/<功能>/ · perf 场景 id · 走查脚本 · 使用遥测事件)，没有就写「未验证：缺量具」；按 目标→信号→指标 写，用比例不用计数｜别人怎么量同类东西(HEART / GSM)先看'],
  ['research-rules', /改规则|新规则|加一条规则|规则变更|新增门岗|rules\.json/i,
    `【调研 · 规则本身】别人的流程模板(RFC / KEP / GOV.UK / 事故复盘)怎么管这件事？${PRIOR_TAIL}；存在性门岗会被事后补文档刷过，优先把调研放在做决定的地方`],
  ['completion', /做完|修好|验收|走查|交付|给你看|可以合了|完成了/i,
    '【报完成前 · R13】（P3 见 CLAUDE.md / docs/engineering/rules.json）Agent/工具/契约改动 → 要有真实模型数字：工具写对率 + 回合成功率，实验室基线只证外观｜功能交付 → 设计卡 ★1 的 ≥2-3 条真实用户任务跑通闭环、冒出的问题全修掉｜画布/性能/导入/导出测试 → 素材必须是 NOMI_REAL_MEDIA_DIR 登记过的真素材，合成夹具证明不了任何事\n'],
  ['root-cause', /bug|回归|根因|修复|崩|卡死|报错/i,
    '【修根因 · P2】三层照 CLAUDE.md P2 与 docs/engineering/rules.json 交；动代码前走 .agents/skills/root-cause-remediation，先答四问：①身份 这段代码是不是在入口之后，靠解析、按类型或名字分支、列清单、自己再算一遍，去找回本该带着的信息？②状态 到点以后事情归谁跟、谁负责结束？「不知道」和没核过、过期的知道，有没有被当成失败、没发生或还对？③目的 目标那句是谁、在改之前写的？什么都不做、全部拦下时，目标测试红不红？④挡 代价落在谁身上？「不做」是不是目的的一部分？不是的话在弥补哪一条？同一处近 14 天第 3 个 fix → 先方向检查(RW)。\n'],
  ['direction-check', /第 ?([3-9]|[三四五六七八九十]|[0-9]{2,}) ?轮|再修|又坏了|又坏|还是不对|还是有问题|修了又|反复修|越修越/i,
    '【方向检查 · RW】反复修的信号：先 node scripts/fix-churn.mjs <路径> 看是不是热点；命中或已是第 3 轮 → 先写特征测试钉住现状，再按 docs/engineering/direction-check-template.md 做类根因复盘（归类表、为什么一直冒、三条路对比），复盘由没参与过这几轮的线先写。用户看得到的坏结果（主按钮被换成别的动作、能力被收掉、走查只改点击才绿）同一次修进产品，不停下只改测试；只有沿原方向再加特例才交用户拍板｜fix 提交碰热点要带 Direction-Check: <复盘文档路径>（git commit-msg 会校验）\n'],
  ['dispatch-token', /派工|派活|子 ?agent|任务书|并行|开 ?lane|token|额度/i,
    '【派工 · 省 token】派活前先数轮次：同一处第 3 轮就停，改派复盘｜不读大文件全文，先看大小和标题再按段读，读子 agent 结论不读过程｜并行不设固定条数：开写码线前跑 node scripts/line-capacity.mjs，能派 Mac2 的先派 Mac2；默认 Sonnet、不再派子 agent｜任务书写清范围 / 不碰清单 / 停点，发前跑 node scripts/check-dispatch-brief.mjs <任务书>，交货报告要短｜确定性的活用脚本｜长输出落文件、同一文件不反复读｜卡住 3 次就停下报告（编排手册 §20）\n'],
  ['commands', /gates|check:|门岗|命令|pnpm run/i,
    '【命令全表】CLAUDE.md 只留 gates 一行（本机完整自检）；各门岗、冒烟、数门、合并前检查命令的全表在 docs/engineering/commands.md；推送前快检与 CI 怎么分工见 docs/engineering/delivery-and-review.md｜门岗红了先读它红在哪条判据，不许抬基线或预算挤 PR(R17)\n【文件体积门岗】格式化后的代码行计数，空行和纯注释行不算；650 黄牌点名按职责拆，800 红牌拦；已超 800 行且已登记在 debt-lists.json 的存量是债：拆到线下，压行或删注释不算。\n'],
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

# violations.log（仅在非跳过回合且日志文件存在时运行；因 delivery.context-attribution.json 与 root-cause 合同引用 viol-add.sh，暂保留）
LOG="$ROOT/.claude/violations.log"
if [ -s "$LOG" ] && command -v python3 >/dev/null 2>&1; then
  python3 - "$LOG" <<'PY'
from datetime import date, timedelta
import os, sys
override = os.environ.get('NOMI_VIOLATIONS_TODAY')
today = date.fromisoformat(override) if override else date.today()
start = today - timedelta(days=14)
def pd(v):
    v = v.strip()
    if len(v) == 5: v = '%04d-%s' % (today.year - (v > today.isoformat()[5:]), v)
    try: return date.fromisoformat(v)
    except ValueError: return None
iw = lambda d: d is not None and start <= d <= today
rows = []
for line in open(sys.argv[1]):
    p = [x.strip() for x in line.split('|')]
    if len(p) < 5 or not p[1].startswith('hits='): continue
    f = dict((k.strip(), v.strip()) for k, _, v in (x.partition('=') for x in p[5:]))
    if f.get('status') == 'dead': continue
    last = pd(p[3][5:])
    if 'dates' in f: rh = sum(iw(pd(d)) for d in f['dates'].split(','))
    elif iw(last):
        rh = 1
        if iw(pd(p[2][6:])):
            try: rh = int(p[1][5:])
            except ValueError: pass
    else: continue
    if rh > 0: rows.append((rh, last or date.min, p[4]))
if rows:
    rows.sort(key=lambda r: r[:2], reverse=True)
    print('⚠️ 最近栽过的坑（别重蹈 · 来自 violations.log，按近 14 天次数排序，近期反复犯的优先）：')
    for rh, _, text in rows[:2]: print('   · %s%s' % (('(×%d) ' % rh) if rh > 1 else '', text))
    print()
PY
fi

[ -n "$SC_OUT" ] && printf '%s\n' "$SC_OUT"
exit 0
