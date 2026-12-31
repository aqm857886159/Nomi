// 正文里的逐行声明。示例代码中的文字不作承诺，也不能充当归属声明。
function* proseLines(body) {
  let inFence = false
  for (const raw of String(body || '').split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) { inFence = !inFence; continue }
    if (inFence) continue
    yield raw
  }
}

const PACKAGE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i
const FILE = /^(?:[\p{L}\d_@.-]+\/)*[\p{L}\d_@.-]+\.[a-z0-9]+$/iu

function validOwner(value) {
  const match = /^(现成库|唯一主人)\s*[（(]\s*(`?)([^\s`（）()]+)\2\s*[）)]$/.exec(value)
  if (!match) return false
  const [, kind, , name] = match
  if (/^(?:无|待定|不适用|自行实现|tbd|todo|none|null)$/i.test(name)) return false
  return kind === '现成库' ? PACKAGE.test(name) : FILE.test(name) && !name.split('/').includes('..')
}

export function checkSingleOwner(body, title, files) {
  if (!/^\s*(?:feat|fix)(?:\([^)]+\))?!?\s*[:：]/i.test(title) || !files.some(({ path }) => /^(?:src|electron)\//.test(path))) {
    return { ok: true, lines: [] }
  }
  const owners = []
  for (const line of proseLines(String(body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, ''))) {
    const match = /^\s*(?:[-*]\s+)?归谁\s*[:：](.*)$/.exec(line)
    if (match) owners.push(match[1].trim())
  }
  if (owners.length !== 1 || !validOwner(owners[0])) {
    return { ok: false, lines: ['✖ 改动 src/ 或 electron/ 的 feat / fix 请写一行「归谁：现成库（包名）」或「归谁：唯一主人（仓库相对文件路径）」。'] }
  }
  return { ok: true, lines: [`✅ 归谁：${owners[0]}`] }
}

/**
 * 正文里的「承诺」：写下「后续提交 / 等 X 合入后再做」，合并时没人回头核对——#1136 正文自己写了「加节点条等 #1133 合入后作为本 PR 后续提交」，
 * 结果没做就合进去了，用户看真 App 才发现（2026-10-10，逃逸账本 FB-20261010-shell-canvas-chrome-parity）。
 * 判据：正文某一行出现承诺措辞，且这一行没有标「已完成 <提交号>」或「移交 <PR / 待办 / 文档>」，合并档判红（推送档只警告）。
 * 标法只认这两种——「已完成」要带提交号（让人能核）；「移交」要有去处（#PR、待办编号、docs/ 路径），不许一句「以后再说」。
 */
export const DEFERRED_PROMISE = /后续提交|后续\s*PR|后面(?:再)?(?:补|做|提交)|之后(?:再)?(?:补|做)|稍后(?:补|提交)|(?:等|待)\s*[^。\n;；]{0,30}?(?:合入|合并|落地)\s*后/
const PROMISE_SETTLED = /已完成\s*[`(（]?\s*[0-9a-f]{7,40}\b|移交\s*[：:]?\s*(?:#\d+|PR\s*#?\d+|待办\s*\S+|docs\/\S+)/
/** 这条规则生效日：之前开的 PR 只警告（它们的正文不是按这条写的）。 */
export const PROMISE_RULE_EFFECTIVE_AT = '2026-10-10T00:00:00Z'

export function checkDeferredPromises(body, { stage = 'merge', createdAt = null, enforce = false } = {}) {
  const offending = []
  for (const raw of proseLines(body)) {
    if (DEFERRED_PROMISE.test(raw) && !PROMISE_SETTLED.test(raw)) offending.push(raw.trim().slice(0, 120))
  }
  if (offending.length === 0) return { ok: true, lines: [] }
  const grandfathered = !enforce && createdAt && new Date(createdAt) < new Date(PROMISE_RULE_EFFECTIVE_AT)
  const soft = stage === 'push' || grandfathered
  const head = soft ? '⚠' : '✖'
  return {
    ok: soft,
    lines: [
      `${head} PR 正文里有没落实的承诺（「后续提交 / 等 … 合入后」这类），每一条要标「已完成 <提交号>」或「移交 <#PR / 待办编号 / docs 路径>」：${grandfathered ? '（规则生效前开的 PR，只警告）' : stage === 'push' ? '（推送档只警告，「PR Body」检查与合并前扫描判红）' : ''}`,
      ...offending.map((line) => `    - ${line}`),
    ],
  }
}

const PAID_CLAIM_RE = /(?:真花(?:过|了)钱|真花钱了|(?:已|跑了|跑过|完成|执行了|做了)\s*(?:真付费|真花钱|付费实跑|付费抽检)|实际(?:扣费|付费|花费)|花了\s*(?:[$¥￥]\s*\d|\d+(?:\.\d+)?\s*(?:元|美元|块|刀|美金|USD|CNY))|真付费(?:抽检|实跑|验证|通过|完成|跑)|付费(?:抽检|实跑)|真机付费|spend-paid-sample\s*[:：]|(?:ran|executed|completed|verified)\s+(?:a\s+)?(?:paid[\s-]*(?:run|sample|smoke|test)|real[\s-]*spend)|\b(?:paid[\s-]*(?:run|sample|smoke|test)|real[\s-]*spend)\b\s*(?:[:：=]|ok|pass|passed|done))/i
const PAID_RULE_DESC_RE = /(?:真花(?:过|了)?钱|真付费|付费(?:实跑|抽检)|real[\s-]*spend|paid[\s-]*(?:run|sample))\s*(?:时)?(?:需|须|必须|要|应|才|拦截|检查|阻断|门岗|规则|判据|校验|要求|条款|逻辑)|实际(?:扣费|付费|花费)(?:规则|判据|条款|逻辑|门岗)/gi
const PAID_NEGATION_RE = /(?:没碰钱|未碰钱|不碰钱|没花钱|未花钱|不花钱|无花钱|无真付费|未真付费|没有真花(?:过|了)?钱|未真花(?:过|了)?钱|未触发付费|未执行真付费|不涉及(?:花钱|扣费|付费)|零花费|no\s+paid|zero[\s-]*spend|协调豁免\s*[:：]\s*(?!(?:无|暂无|待填|待定|tbd|todo|n\/a)\s*$)\S{4,}|按约定由协调|合并前(?:执行|补跑))/i
// 只去掉被否定的扣款说法，保留同一句里其他消费。小数点不分句，金额看完整数字。
const NEGATED_CHARGE_RE = /(?:不涉及|没(?:有)?|未(?:涉及|发生|产生|触发)?|无)\s*实际(?:扣费|付费|花费)/g
const PAID_CLAUSE_RE = /[，,、；;。！？!?]|\.(?!\d)|但是?|不过|然而|另(?:外|一笔)|\b(?:but|however)\b/i
const PAID_AMOUNT_RE = /(?:(实际(?:扣费|付费|花费)|花了)[\s:：=]*)?(?:[$¥￥]\s*\d+(?:\.\d+)?|(?<![\d.])\d+(?:\.\d+)?\s*(?:元|美元|块|刀|美金|USD|CNY))/gi
const PAID_QUESTION_PREFIX_RE = /^\s*(?:[-*]\s*)?\d+\.\s*碰没碰钱和老项目\s*[:：]\s*/
const REVIEW_QUOTE_LINE_RE = /^\s*(?:[-*]\s*)?(?:报告首行|报告第一行|结论原文)\s*[:：]/
const PAID_UNVERIFIED_RE = /(?:未验证|不适用)\s*[:：]\s*\S{2,}/
export const PLACEHOLDER_FIELD = /^(?:待填|待定|待补|待出|无|暂无|暂无运行号|tbd|todo|pending|none|null|n\/a|xxx+|0{4,}|placeholder|<[^>]+>)$/i
const EXPLICIT_RUN_ID_FIELD = /(?:运行号|run[\s_-]*id)\s*[:：=#]\s*`?([^\s，,；;）)`]+)/gi
const CONCRETE_RUN_ID_PATTERNS = [
  /actions\/runs\/\d{5,}/i,
  /(?:运行号|run[\s_-]*id|run#?)\s*[:：=#]?\s*`?([A-Za-z0-9][A-Za-z0-9._-]{3,})`?/i,
  /\b(?:paid|spend|eval|smoke|run)[-_][0-9]{6,}[A-Za-z0-9._-]*/i,
  // 厂商给这一次生成发的任务号
  /(?:任务号|task[\s_-]*id)\s*[:：=#]?\s*`?([A-Za-z0-9][A-Za-z0-9._-]{5,})`?/i,
  /\btask_[A-Za-z0-9]{8,}\b/i,
]

/** 一段 = 一个条目或一个自然段：空行、标题、顶格的编号 / 列表符号各起一段（缩进的续行算上一段的）。 */
function proseBlocks(lines) {
  const blocks = [[]]
  for (const line of lines) {
    if (!line.trim()) { blocks.push([]); continue }
    if (/^(?:#{1,6}\s|\d+[.、)]|[-*+]\s)/.test(line)) blocks.push([])
    blocks.at(-1).push(line)
  }
  return blocks
}

function extractConcreteRunId(text) {
  for (const pattern of CONCRETE_RUN_ID_PATTERNS) {
    const match = pattern.exec(text)
    if (!match) continue
    const candidate = (match[1] ?? match[0]).trim()
    if (!candidate || PLACEHOLDER_FIELD.test(candidate)) continue
    if (/\d/.test(candidate) && candidate.length >= 5) return candidate
  }
  return null
}

/**
 * 阻断 2：真花过钱必须有具体运行号（禁止占位词）。
 * 区分「本 PR 确实执行了真付费实跑」与「正文介绍规则/明确声明没碰钱、零花费」。
 */
export function checkPaidRunEvidence(prose, paidStrict = false) {
  const fullProse = prose.join('\n')

  for (const match of fullProse.matchAll(EXPLICIT_RUN_ID_FIELD)) {
    const rawId = match[1].trim()
    if (PLACEHOLDER_FIELD.test(rawId) || !/\d/.test(rawId) || rawId.length < 5) {
      return {
        ok: false,
        applicable: true,
        lines: [`✖ 真花过钱必须填写具体运行号（收到占位/无效值「${rawId}」；格式如 \`运行号：run-20261226-001\` 或 \`actions/runs/<数字>\`）`],
      }
    }
  }

  const claims = (line) => {
    if (REVIEW_QUOTE_LINE_RE.test(line)) return false
    const content = line
      .replace(PAID_QUESTION_PREFIX_RE, '')
      .replace(PAID_RULE_DESC_RE, ' ')
      .replace(NEGATED_CHARGE_RE, ' ')
    return content.split(PAID_CLAUSE_RE).some((part) => {
      if (!PAID_CLAIM_RE.test(part)) return false
      let zeroCost = false
      for (const [amount, action] of part.matchAll(PAID_AMOUNT_RE)) {
        if (!/[1-9]/.test(amount)) zeroCost = true
        else if (action) return true // “实际扣费 2 元（优惠券 0 元）”仍要凭据
      }
      if (zeroCost || PAID_NEGATION_RE.test(part)) return false
      return paidStrict || !PAID_UNVERIFIED_RE.test(part)
    })
  }
  // 凭据只在写着花过钱的那一段里找：别处的走查编号不是这次付费的号
  const paid = proseBlocks(prose).filter((block) => block.some(claims))
  if (paid.length === 0) return { ok: true, applicable: false, lines: [] }

  const runIds = paid.map((block) => extractConcreteRunId(block.join('\n')))
  if (!runIds.every(Boolean)) {
    return {
      ok: false,
      applicable: true,
      lines: ['✖ 正文记录了真花钱 / 付费实跑，但写着付费的那一段里没有编号：在同一行写 `运行号：<编号>`、`任务号：<厂商任务号>` 或 `actions/runs/<数字>`（不接受占位词；别处的编号不算）'],
    }
  }
  return { ok: true, applicable: true, lines: [`✅ 真花钱实跑：运行号 ${runIds.join('、')}`] }
}
