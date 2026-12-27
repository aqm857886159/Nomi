// PR 正文 6 条硬阻断判据（唯一实现；Node 内置模块零依赖，供 PR Body 工作流与 check-pr-judgement 共用）：
//   1. 碰底线四样（扣钱、放行权限、改存盘格式、动用户文件）、改了样张合同（docs/design/boards/**）或命中云端治理棘轮（性能场景政策 / ESLint 抑制上涨 / 白名单放宽）
//      要有一份不是作者写的「通过」加提交号（7–40 位，一份就够；不认模型、不认机器、不要编号格式；
//      基于内容的复验免除：干净合主干/rebase 产品代码未变、合车 merge-tree 自动合并、或验收后仅改非棘轮文档/测试均照算）。
//      没碰底线、没改样张合同且没碰治理棘轮的，零人工直接放行。
//   2. 真花过钱必须有具体运行号（禁止占位词）。
//   3. 改了存盘格式必须有老项目打开/迁移的实证（测试文件路径或运行/截图凭据，禁止空白或占位词）。
//   4. 严禁明文密钥、API key、token、私钥或本机个人路径（/Users/、/private/tmp/、C:\Users\）。
//   5. 自写登记范围里的行数净增了，要有一行「自写多 N 行：比过谁，为什么接不了」。
//   6. 新引进了一个库，要有一行「新依赖 名字：」写它和另外两家各多少人用。
// 其余纯形式/散文审查（设计卡格数、功能分类勾选、先查别人链接数、规则点名、模型接入矩阵、归谁、实现线等）一律不拦。
import { detectBoardContractChanges, detectGovernanceRatchets } from './governanceRatchets.mjs'

export const PR_BODY_TEMPLATE = [
  '1. 做了什么：',
  '2. 创作者感觉到什么：',
  '3. 怎么验的（带图）：',
  '4. 碰没碰钱和老项目：',
  '5. 删了什么：',
  '',
  '<!-- 碰到钱、权限放行、存盘、用户文件这几类底线时追加一行非作者「通过」+ 提交号；没碰底线不用写：',
  '通过：<一句话> <提交号>（可选附 PR 评论链接）',
  '自写登记范围里的行数变多了再写一行（N 不小于实测，红灯里会报这个数）：',
  '自写多 N 行：比过谁，为什么接不了',
  '新引进一个库再写一行（三家同一种数：星或周下载；没有第二家就写「没有第二家：原因 + 网址」）：',
  '新依赖 甲：甲 N 星（网址）；乙 N 星（网址）；丙 N 星（网址）；查的日期',
  '-->',
  '',
].join('\n')

const TEST_OR_FIXTURE_RE = /\.(?:test|spec|node-test|e2e)\.[^.]+$|(?:^|\/)(?:tests?|__tests__|fixtures|__fixtures__|testSupport)\//i
const PROD_SOURCE_RE = /^(?:src|electron)\/.+\.(?:[cm]?[jt]sx?|json)$/i
const NON_PROD_UI_EXCLUDES = /^src\/(?:devlab|i18n|styles|theme)\//i
// 修改 PR Body 工作流、判据脚本或自动合并入口，相当于修改权限放行门岗本身，必须计入「放行权限」由非作者「通过」。
const GOVERNANCE_PERMISSION_PATTERNS = Object.freeze([
  /^\.github\/workflows\/(?:pr-body|pr-veto|quality-gate)\.yml$/i,
  /^scripts\/(?:check-pr-judgement|pr-body-criteria|pr-judgement-lib|perf-scenarios-lib|self-written-lib|check-board-parity|escape-ledger-lib|merge-pr|pr-open)\.mjs$/i,
  /^scripts\/lib\/(?:prBody|prBodyBlockers|prBodyCheck|prBodyLines|prChanges|prEvidenceInputs|governanceRatchets|statusCheckRollup)\.mjs$/i,
])

const BOTTOM_LINE_RULES = Object.freeze([
  {
    category: 'spend',
    label: '扣钱',
    patterns: [
      // 目录优先（重命名/搬家也兜得住）
      /^electron\/(?:tasks|vendor|billing|providerAdapter|productionRun)\//i,
      /^src\/workbench\/generationCanvas\/(?:runner|spend)\//i,
      // 明确入口与通用扣费/报价/外发模式
      /^electron\/capabilityCore\/(?:appIntegrationCanvasShot|canvasResendDecision)\.[cm]?[jt]s$/i,
      /^electron\/shared\/canvas\/canvasResendDecide\.[cm]?[jt]s$/i,
      /^electron\/shared\/productionDispatchConsent\.[cm]?[jt]s$/i,
      /^src\/workbench\/capability\/storyboardPresent\.[cm]?[jt]sx?$/i,
      /^electron\/shared\/contracts\/.*(?:spend|billing|pricing|quote|charge|credit).*\.ts$/i,
      /^(?:src|electron)\/(?:.+\/)?[^/]*(?:spend|pricing|price|quote|billing|credits|charge|payment|paywall|generationScheduler|paidOutbound|paid-outbound)[^/]*\.[cm]?[jt]sx?$/i,
    ],
  },
  {
    category: 'permission',
    label: '放行权限',
    patterns: [
      // 目录优先
      /^electron\/(?:security|preload|diagnostics|feedback)\//i,
      /^electron\/preload\.[cm]?[jt]s$/i,
      /^(?:src|electron)\/(?:.+\/)?[^/]*(?:permission|ipcSender|senderBinding|authGuard|authoriz|accessControl|policyGate|securityPolicy|spendGrant|confirmGrant|redact)[^/]*\.[cm]?[jt]sx?$/i,
    ],
  },
  {
    category: 'save-format',
    label: '改存盘格式',
    patterns: [
      // 目录优先
      /^electron\/(?:workspace|catalog|agentLane)\//i,
      /^src\/workbench\/generationCanvas\/store\//i,
      /^electron\/(?:jsonFile\.ts$|configFileStore\.[cm]?[jt]s$|shared\/(?:document|catalog)\/)/i,
      /^src\/workbench\/timeline\/timelineTypes\.[cm]?[jt]s$/i,
      /^electron\/projects\/.*(?:schema|migrat|persist|manifest|changelog|repository|open|save|write|repair|version|legacy|format)/i,
      /^electron\/shared\/(?:canvas|timeline|storyboard)\/.*(?:schema|migrat|persist|format|serializ|codec|version)/i,
      /^(?:src|electron)\/(?:.+\/)?[^/]*(?:schema|migrat|persist|projectFile|projectStore|projectVersion|saveFormat|storageFormat|canvasChangeLog|workspaceManifest)[^/]*\.[cm]?[jt]sx?$/i,
    ],
  },
  {
    category: 'user-files',
    label: '动用户文件',
    patterns: [
      // 目录优先
      /^electron\/(?:assets|files|export|downloads)\//i,
      /^src\/workbench\/export\//i,
      /^electron\/(?:projects|workspace)\/.*(?:delete|trash|quarantine|location|file|ipc|overwrite|write)/i,
      /^(?:src|electron)\/(?:.+\/)?[^/]*(?:jianying|draftWrite|assetStore|mediaImport|fileDelete|fileOverwrite|fileWrite)[^/]*\.[cm]?[jt]sx?$/i,
    ],
  },
])

const norm = (value) => String(value ?? '').replaceAll('\\', '/')

/**
 * 判定改动是否碰到底线四样（扣钱、放行权限、改存盘格式、动用户文件）。
 * 纯 UI 样式/布局、重构、文档、测试、脚本、devlab、只读视图均不命中底线。
 */
export function classifyBottomLine(files = []) {
  const hits = []
  const byCategory = new Map()
  const recordHit = (category, label, path) => {
    hits.push({ category, label, path })
    if (!byCategory.has(category)) byCategory.set(category, { label, paths: [] })
    byCategory.get(category).paths.push(path)
  }
  for (const file of files) {
    const p = norm(typeof file === 'string' ? file : file?.path)
    if (!p || TEST_OR_FIXTURE_RE.test(p)) continue
    if (GOVERNANCE_PERMISSION_PATTERNS.some((re) => re.test(p))) {
      recordHit('permission', '放行权限', p)
      continue
    }
    if (!PROD_SOURCE_RE.test(p) || NON_PROD_UI_EXCLUDES.test(p)) continue
    for (const rule of BOTTOM_LINE_RULES) {
      if (rule.patterns.some((re) => re.test(p))) {
        recordHit(rule.category, rule.label, p)
      }
    }
  }
  const categories = [...byCategory.keys()]
  const labels = categories.map((id) => byCategory.get(id).label)
  return {
    hit: categories.length > 0,
    categories,
    labels,
    hits,
    touchesSpend: byCategory.has('spend'),
    touchesPermission: byCategory.has('permission'),
    touchesSaveFormat: byCategory.has('save-format'),
    touchesUserFiles: byCategory.has('user-files'),
  }
}

/** 剥离 HTML 注释和围栏代码块，返回散文行数组（供语义判据使用，避免代码块/模板注释误触发）。 */
export function extractProseLines(body) {
  const stripped = String(body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  const out = []
  let inFence = false
  for (const raw of stripped.split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) {
      inFence = !inFence
      continue
    }
    if (!inFence) out.push(raw)
  }
  return out
}

const VERDICT_FORMAT_HINT = '请写「通过」开头加提交号（如 `通过：核对完成 abc1234` 或 `【审核人】通过：核对完成（<提交号>）`）'
const OPEN_BLOCKER_RE = /(?:仍有|尚有|还有|存在|未解除的?|未关闭的?)\s*阻断|阻断\s*[:：]\s*(?!无|0|没有)\S/

export function classifyVerdictLine(text) {
  // 允许行首带可选署名标签如 `【Mac-Claude】通过：...`
  const first = String(text ?? '')
    .split(/\r?\n/, 1)[0]
    .replace(/^[\s#>*「`\-*]+/u, '')
    .replace(/^【[^】\r\n]{1,32}】\s*/u, '')
    .trim()
  if (first.startsWith('不通过')) return { verdict: 'fail', blocked: true }
  if (/^通过(?=$|[\s\p{P}`])/u.test(first)) return { verdict: 'pass', blocked: OPEN_BLOCKER_RE.test(first) }
  return { verdict: 'unknown', blocked: false }
}

const HEX_SHA_RE = /\b([0-9a-fA-F]{7,40})\b/g
const EXPLICIT_HEAD_RE = /(?:合车)?(?:验收\s*HEAD|验收头|提交号|commit)\s*[:：=]\s*([^\r\n]+)/gi
const REPORT_LINK_RE = /https?:\/\/[^\s)>\]"'，,；;）]+|(?:^|[\s:：（(「`])((?:docs|tests|reports?|artifacts)\/[^\s)>\]"'，,；;）`]+\.md)\b/i
const REPORT_LINK_GLOBAL_RE = /https?:\/\/[^\s)>\]"'，,；;）]+|(?:^|[\s:：（(「`])((?:docs|tests|reports?|artifacts)\/[^\s)>\]"'，,；;）`]+\.md)\b/gi
// AI 工具自动追加的署名链接（如 Claude Code 页脚）不是独立验收报告链接，隐式扫描必须跳过（#216）
const SIGNATURE_LINK_RE = /^https?:\/\/(?:www\.)?(?:claude\.com\/claude-code|anthropic\.com|openai\.com|chatgpt\.com|cursor\.com|github\.com\/features\/copilot)(?:[/?#]|$)/i
const KEY_ONLY_LINE = /^\s*(?:[-*]\s*)?(?:验收\s*HEAD|合车验收\s*HEAD|提交号|验收线|实现线|线\/负责人|作者|报告链接|报告地址|报告)\s*[:：]/i
const LINE_ID_KEY = (text) => String(text ?? '').replace(/[（(·].*$|^[\s`'"@【]+|[`'"】]/g, '').trim().normalize('NFKC').toLowerCase().replace(/[\s\p{Cf}]/gu, '').replace(/^\p{P}+|\p{P}+$/gu, '')

const shaPrefixMatches = (a, b) => {
  const x = String(a || '').toLowerCase()
  const y = String(b || '').toLowerCase()
  return x.length >= 7 && y.length >= 7 && (x.startsWith(y) || y.startsWith(x))
}

function extractSectionLoose(body, heading) {
  const lines = String(body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/)
  const start = lines.findIndex((line) => new RegExp(`^#{2,3}\\s+${heading}\\s*$`).test(line.trim()))
  if (start < 0) return null
  const level = /^#+/.exec(lines[start].trim())[0].length
  const out = []
  for (const line of lines.slice(start + 1)) {
    const m = /^(#{1,6})\s+/.exec(line)
    if (m && m[1].length <= level) break
    out.push(line)
  }
  return out.join('\n').trim()
}

function extractHexShas(text) {
  const out = []
  for (const m of String(text ?? '').matchAll(HEX_SHA_RE)) {
    const token = m[1].toLowerCase()
    // 排除纯数字或纯字母单词（如 `deadbeef` 之外常见英文词；7 位以上 hex 若含字母或 >= 8 位）
    if (token.length >= 7 && (/[0-9]/.test(token) || token.length >= 40)) {
      if (!/^\d{7,12}$/.test(token)) out.push(token)
    }
  }
  return out
}

function parseReviewBlock(body) {
  const section = extractSectionLoose(body, '独立验收')
  const searchLines = section !== null ? extractProseLines(section) : extractProseLines(body)
  const searchText = searchLines.join('\n')

  // 1. 结论行：认 `报告首行：...` / `结论原文：...` / `验收：...` / `复核：...`，或独立的 `[【署名】]通过...` / `不通过...` 行
  let verdictLine = null
  let verdictTag = null
  for (const raw of searchLines) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const explicit = /^(?:[-*]\s*)?(?:报告首行|报告第一行|结论原文|复核|独立验收|验收结论)\s*[:：]\s*(.+)$/.exec(trimmed)
    if (explicit) {
      verdictLine = explicit[1].trim()
      verdictTag = /^【([^】\r\n]{1,32})】/.exec(verdictLine)?.[1]?.trim() ?? null
      break
    }
    if (KEY_ONLY_LINE.test(trimmed)) continue
    const tagMatch = /^[-*>\s`「]*【([^】\r\n]{1,32})】\s*(.+)$/u.exec(trimmed)
    const candidate = tagMatch ? tagMatch[2].trim() : trimmed.replace(/^[-*>\s`「]+/, '')
    if (/^(?:通过(?=$|[\s\p{P}`])|不通过)/u.test(candidate)) {
      verdictLine = trimmed
      verdictTag = tagMatch?.[1]?.trim() ?? null
      break
    }
  }

  // 2. 提交号（7–40 位 hex）：优先读显式 `验收 HEAD：` / `提交号：` / `commit：`，其次从结论行本身提取（如 `通过：核对完成 abc1234`）
  const heads = []
  for (const match of searchText.matchAll(EXPLICIT_HEAD_RE)) {
    for (const m of match[1].matchAll(HEX_SHA_RE)) {
      heads.push(m[1].toLowerCase())
    }
  }
  if (heads.length === 0 && verdictLine) {
    heads.push(...extractHexShas(verdictLine))
  }
  const uniqueHeads = [...new Set(heads)]

  // 3. 可选报告链接（不再强制要求；若贴了且环境支持读取报告本体，仍会读回核对首行与提交号）
  let link = null
  for (const raw of searchLines) {
    const explicit = /^(?:[-*]\s*)?(?:报告链接|报告地址|报告)\s*[:：]\s*(.+)$/.exec(raw.trim())
    if (explicit) {
      const m = REPORT_LINK_RE.exec(explicit[1])
      if (m) {
        link = (m[1] ?? m[0]).trim()
        break
      }
    }
  }
  if (!link && section !== null) {
    for (const m of searchText.matchAll(REPORT_LINK_GLOBAL_RE)) {
      const candidate = (m[1] ?? m[0]).trim()
      if (!SIGNATURE_LINK_RE.test(candidate)) {
        link = candidate
        break
      }
    }
  }

  // 4. 非作者校验（不要求模型名、机器名或编号格式；仅当正文显式标了作者与审核人且相同时拦截自验）
  const author = /(?:^|\n)\s*(?:[-*]\s*)?(?:作者|实现线|线\/负责人)\s*[:：]\s*([^，,；;|\r\n]+)/.exec(String(body ?? ''))?.[1]?.trim() ?? null
  const reviewer = /(?:^|\n)\s*(?:[-*]\s*)?(?:审核人|复核人|验收人|验收线(?:\s*编号)?)\s*[:：]\s*([^，,；;|\r\n]+)/.exec(searchText)?.[1]?.trim()
    ?? verdictTag
    ?? null

  return { sectionPresent: section !== null, verdictLine, heads: uniqueHeads, link, author, reviewer }
}

/**
 * 阻断 1：碰底线四样（扣钱、放行权限、改存盘格式、动用户文件）要有一份不是作者写的「通过」加提交号（7–40 位），一份就够；
 * 不认模型、不认机器、不要编号格式。没碰底线的，这一格直接没有。
 * 支持基于内容的复验免除（干净合 main / rebase 产品代码未变、合车 merge-tree 自动合并、验收后仅改文档/测试/登记表）。
 */
export function checkBottomLineReview(body, { bottomLine, stage = 'merge', headSha = null, readReport = undefined, headRelation = undefined } = {}) {
  if (!bottomLine?.hit) {
    return { ok: true, applicable: false, lines: ['· 未碰底线（扣钱 / 放行权限 / 改存盘格式 / 动用户文件），无需独立验收'] }
  }
  const parsed = parseReviewBlock(body)
  const lines = []
  let ok = true
  const flag = (message, { hardAlways = false } = {}) => {
    if (!hardAlways && stage === 'push') lines.push(`⚠ ${message}（推送档只提醒，合并档必过）`)
    else {
      ok = false
      lines.push(`✖ ${message}`)
    }
  }

  // 非作者自验拦截（仅在双方身份均写明且相同时触发；不要求写模型名、机器名或编号）
  if (parsed.author && parsed.reviewer && LINE_ID_KEY(parsed.author) && LINE_ID_KEY(parsed.author) === LINE_ID_KEY(parsed.reviewer)) {
    flag(`审核人 ${parsed.reviewer} 与作者 ${parsed.author} 相同——碰底线改动须由非作者给出「通过」`, { hardAlways: true })
  }

  // 1) 必须有明确的「通过」结论（无未解除阻断）
  if (!parsed.verdictLine) {
    flag(`碰底线（${bottomLine.labels.join('、')}）需要一份非作者「通过」+ 提交号（如 \`通过：<一句话> <提交号>\`）`)
  } else {
    const { verdict, blocked } = classifyVerdictLine(parsed.verdictLine)
    const excerpt = parsed.verdictLine.slice(0, 60)
    if (verdict === 'fail') flag(`验收结论为不通过（${excerpt}）`, { hardAlways: true })
    else if (blocked) flag(`验收结论仍带未解除阻断（${excerpt}）`, { hardAlways: true })
    else if (verdict !== 'pass') flag(`认不出「通过」结论（${excerpt}）：${VERDICT_FORMAT_HINT}`)
    else lines.push('✅ 碰底线验收：通过')
  }

  // 2) 提交号（7–40 位）匹配 PR 当前 head 或通过基于内容的历史核验
  const checkHeadMatch = (label, heads) => {
    if (!headSha) {
      flag('拿不到 PR 当前 head，无法核对提交号（fail-closed）')
      return
    }
    const normalizedHead = String(headSha).toLowerCase()
    if (heads.some((sha) => shaPrefixMatches(sha, normalizedHead))) {
      lines.push(`✅ ${label} ${normalizedHead.slice(0, 12)} = PR 当前 head`)
      return
    }
    if (typeof headRelation === 'function') {
      let lastFailure = null
      let lastUnknown = null
      for (const sha of heads) {
        const relation = headRelation(sha, normalizedHead, { acceptedHeads: heads })
        if (relation?.ok) {
          lines.push(`✅ ${label} ${sha.slice(0, 12)}：${relation.note}`)
          return
        }
        if (relation && relation.ok === false) lastFailure = relation.reason
        else if (relation?.unknown) lastUnknown = relation.reason
      }
      if (lastFailure) {
        flag(`${label} ${heads[0].slice(0, 12)} 与 PR 当前 head ${normalizedHead.slice(0, 12)} 对不上：${lastFailure}`)
        return
      }
      flag(`${label} ${heads[0].slice(0, 12)} 不等于 PR 当前 head ${normalizedHead.slice(0, 12)}，且当前环境算不了提交历史（${lastUnknown ?? '无完整历史'}，fail-closed）`)
      return
    }
    flag(`${label} ${heads[0].slice(0, 12)} 与 PR 当前 head ${normalizedHead.slice(0, 12)} 不一致（产品代码变更后需按新 HEAD 重验）`)
  }

  if (parsed.heads.length === 0) {
    flag('碰底线改动缺少验收提交号（写 `验收 HEAD：<提交号>` 或在「通过」同行附 7–40 位提交号）')
  } else {
    checkHeadMatch('验收 HEAD', parsed.heads)
  }

  // 3) 若贴了报告链接且环境支持读取报告本体，则一并核对报告内容（不强制要求贴链接）
  if (parsed.link && typeof readReport === 'function') {
    const reportText = readReport(parsed.link)
    if (reportText === null) {
      flag(`独立验收的报告读不到（${parsed.link}）：读不到不能当通过`)
    } else if (typeof reportText === 'string') {
      const firstLine = reportText.split(/\r?\n/, 1)[0]
      const { verdict, blocked } = classifyVerdictLine(firstLine)
      if (verdict === 'fail' || blocked) flag(`报告本体结论未通过（${firstLine.slice(0, 60)}）`, { hardAlways: true })
      else if (verdict !== 'pass') flag(`报告本体认不出结论（${firstLine.slice(0, 60)}）：${VERDICT_FORMAT_HINT}`)
      const reportHeads = []
      for (const m of reportText.matchAll(EXPLICIT_HEAD_RE)) {
        for (const h of m[1].matchAll(HEX_SHA_RE)) reportHeads.push(h[1].toLowerCase())
      }
      if (reportHeads.length > 0) checkHeadMatch('报告里的验收 HEAD', [...new Set(reportHeads)])
    }
  }

  return { ok, applicable: true, lines }
}

const PAID_CLAIM_RE = /(?:真花(?:过|了)钱|真花钱了|(?:已|跑了|跑过|完成|执行了|做了)\s*(?:真付费|真花钱|付费实跑|付费抽检)|实际(?:扣费|付费|花费)|花了\s*(?:[$¥￥]\s*\d|\d+(?:\.\d+)?\s*(?:元|美元|块|刀|美金|USD|CNY))|真付费(?:抽检|实跑|验证|通过|完成|跑)|付费(?:抽检|实跑)|真机付费|spend-paid-sample\s*[:：]|(?:ran|executed|completed|verified)\s+(?:a\s+)?(?:paid[\s-]*(?:run|sample|smoke|test)|real[\s-]*spend)|\b(?:paid[\s-]*(?:run|sample|smoke|test)|real[\s-]*spend)\b\s*(?:[:：=]|ok|pass|passed|done))/i
const PAID_RULE_DESC_RE = /(?:真花(?:过|了)?钱|真付费|付费(?:实跑|抽检)|real[\s-]*spend|paid[\s-]*(?:run|sample))\s*(?:时)?(?:需|须|必须|要|应|才|拦截|检查|阻断|门岗|规则|判据|校验|要求|条款|逻辑)/gi
const PAID_NEGATION_RE = /(?:没碰钱|未碰钱|不碰钱|没花钱|未花钱|不花钱|无花钱|无真付费|未真付费|没有真花(?:过|了)?钱|未真花(?:过|了)?钱|未触发付费|未执行真付费|不涉及(?:花钱|扣费|付费)|零花费|0\s*元|no\s+paid|zero[\s-]*spend|协调豁免\s*[:：]\s*(?!(?:无|暂无|待填|待定|tbd|todo|n\/a)\s*$)\S{4,}|按约定由协调|合并前(?:执行|补跑))/i
const PAID_QUESTION_PREFIX_RE = /^\s*(?:[-*]\s*)?\d+\.\s*碰没碰钱和老项目\s*[:：]\s*/
const REVIEW_QUOTE_LINE_RE = /^\s*(?:[-*]\s*)?(?:报告首行|报告第一行|结论原文)\s*[:：]/
const PAID_UNVERIFIED_RE = /(?:未验证|不适用)\s*[:：]\s*\S{2,}/
const PLACEHOLDER_RUN_ID = /^(?:待填|待定|待补|待出|无|暂无|暂无运行号|tbd|todo|pending|none|null|n\/a|xxx+|0{4,}|placeholder|<[^>]+>)$/i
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
    if (!candidate || PLACEHOLDER_RUN_ID.test(candidate)) continue
    if (/\d/.test(candidate) && candidate.length >= 5) return candidate
  }
  return null
}

/**
 * 阻断 2：真花过钱必须有具体运行号（禁止占位词）。
 * 区分「本 PR 确实执行了真付费实跑」与「正文介绍规则/明确声明没碰钱、零花费」。
 */
export function checkPaidRunId(body, { paidStrict = false } = {}) {
  const prose = extractProseLines(body)
  const fullProse = prose.join('\n')

  for (const match of fullProse.matchAll(EXPLICIT_RUN_ID_FIELD)) {
    const rawId = match[1].trim()
    if (PLACEHOLDER_RUN_ID.test(rawId) || !/\d/.test(rawId) || rawId.length < 5) {
      return {
        ok: false,
        applicable: true,
        lines: [`✖ 真花过钱必须填写具体运行号（收到占位/无效值「${rawId}」；格式如 \`运行号：run-20261226-001\` 或 \`actions/runs/<数字>\`）`],
      }
    }
  }

  const claims = (line) => {
    if (REVIEW_QUOTE_LINE_RE.test(line)) return false
    const content = line.replace(PAID_QUESTION_PREFIX_RE, '').replace(PAID_RULE_DESC_RE, '')
    if (!PAID_CLAIM_RE.test(content)) return false
    if (PAID_NEGATION_RE.test(content)) return false
    if (!paidStrict && PAID_UNVERIFIED_RE.test(content)) return false
    return true
  }
  // 凭据只在写着花过钱的那一段里找：别处的走查编号不是这次付费的号
  const paid = proseBlocks(prose).filter((block) => block.some(claims))
  if (paid.length === 0) return { ok: true, applicable: false, lines: [] }

  const runId = paid.map((block) => extractConcreteRunId(block.join('\n'))).find(Boolean)
  if (!runId) {
    return {
      ok: false,
      applicable: true,
      lines: ['✖ 正文记录了真花钱 / 付费实跑，但写着付费的那一段里没有编号：在同一行写 `运行号：<编号>`、`任务号：<厂商任务号>` 或 `actions/runs/<数字>`（不接受占位词；别处的编号不算）'],
    }
  }
  return { ok: true, applicable: true, lines: [`✅ 真花钱实跑：运行号 ${runId}`] }
}

const SAVE_EVIDENCE_CONTEXT_RE = /(?:老项目|旧项目|旧数据|旧版|老用户|老模型|迁移|存盘|upgrade-path|old-user-data|oldUser|legacy|4\.\s*碰没碰钱和老项目|3\.\s*怎么验的)/i
const SAVE_CONCRETE_PROOF_RE = [
  /(?:electron|src|scripts|tests|docs|artifacts|evals)\/[\w@./+-]+\.(?:[cm]?[jt]sx?|mjs|cjs|json|md|txt|log|png|jpe?g|webp|mp4)\b/i,
  /tests\/fixtures\/old-user-data\/[\w@./+-]*/i,
  /https?:\/\/[^\s)>\]"'，,；;）]+/i,
  /(?:actions\/runs\/\d{5,}|(?:运行号|run[\s_-]*id)\s*[:：=#]?\s*`?[A-Za-z0-9._-]*\d[A-Za-z0-9._-]{3,})/i,
  /[\w@./+-]+\.(?:png|jpe?g|webp|mp4)\b/i,
]
const SAVE_PLACEHOLDER_RE = /(?:未验证|待填|待定|待补|待跑|tbd|todo|跳过|省略)/i

/**
 * 阻断 3：改了存盘格式（schema / 迁移 / 持久化）必须有老项目打开/迁移的实证（测试文件引用或运行/截图凭据，禁空或占位词）。
 */
export function checkSaveFormatEvidence(body, { bottomLine } = {}) {
  if (!bottomLine?.touchesSaveFormat) return { ok: true, applicable: false, lines: [] }
  const prose = extractProseLines(body)
  const contextLines = prose.filter((line) => SAVE_EVIDENCE_CONTEXT_RE.test(line))
  const candidates = contextLines.length > 0 ? contextLines : prose

  for (const line of candidates) {
    if (SAVE_PLACEHOLDER_RE.test(line)) continue
    if (SAVE_CONCRETE_PROOF_RE.some((re) => re.test(line))) {
      return { ok: true, applicable: true, lines: ['✅ 存盘格式改动：已附老项目打开/迁移实证'] }
    }
  }
  return {
    ok: false,
    applicable: true,
    lines: [
      `✖ 改动了存盘格式（${bottomLine.hits.filter((h) => h.category === 'save-format').slice(0, 3).map((h) => h.path).join('、')}），必须在正文附老项目打开/迁移实证（如测试文件 \`electron/projects/v0251LegacyRoundtrip.oldUser.test.ts\`、\`tests/ux/core-a-old-project.packaged.mjs\` 或运行/截图凭据，不接受空白或占位词）`,
    ],
  }
}

function shannonEntropy(text) {
  const freq = new Map()
  for (const ch of text) freq.set(ch, (freq.get(ch) ?? 0) + 1)
  let h = 0
  for (const count of freq.values()) {
    const p = count / text.length
    h -= p * Math.log2(p)
  }
  return h
}

const VENDOR_SECRET_RULES = [
  { name: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{24,}/g, minEntropy: 2.5 },
  { name: 'OpenAI 兼容 API key', re: /\bsk-(?!ant-)[A-Za-z0-9_-]{24,}\b/g, minEntropy: 2.5 },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b/g, minEntropy: 2.5 },
  { name: 'GitHub 细粒度 PAT', re: /\bgithub_pat_[A-Za-z0-9_]{60,}\b/g, minEntropy: 2.5 },
  { name: 'AWS Access Key ID', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, minEntropy: 2.0 },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, minEntropy: 2.5 },
  { name: 'Slack token', re: /\bxox[abporsu]-[A-Za-z0-9-]{20,}/g, minEntropy: 2.5 },
  { name: 'Replicate API token', re: /\br8_[A-Za-z0-9]{37,}\b/g, minEntropy: 2.5 },
  { name: 'HuggingFace token', re: /\bhf_[A-Za-z0-9]{34,}\b/g, minEntropy: 2.5 },
]

const PRIVATE_KEY_RE = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/
const BEARER_TOKEN_RE = /\bBearer\s+([A-Za-z0-9._-]{24,})\b/g
const KEYWORD_SECRET_RE = /\b(api[_-]?key|apikey|access[_-]?key|secret[_-]?key|auth[_-]?token|access[_-]?token|api[_-]?token|client[_-]?secret|private[_-]?key|password|passwd|db_?key|session_key)\b\s*[:=]\s*["'`]?([A-Za-z0-9+/=_-]{16,})["'`]?/gi
const FAKE_SECRET_WORD_RE = /^(?:placeholder|example|dummy|sample|test[-_]?only|your[-_]|changeme|redacted|xxx+|0+)$/i
const WECHAT_DBKEY_RE = /x'[0-9a-fA-F]{96}'/
const WXID_RE = /\bwxid_[a-z0-9]{8,}\b/
const LOCAL_PATH_RULES = [
  { name: 'macOS 个人目录路径', re: /(?:^|[\s(`'"[：:（「])\/Users\/[^\s)'"`\]，,；;）>]+/g },
  { name: 'macOS 本机临时路径', re: /(?:^|[\s(`'"[：:（「])\/private\/tmp\/[^\s)'"`\]，,；;）>]+/g },
  { name: 'Windows 个人目录路径', re: /(?:^|[\s(`'"[：:（「])[A-Za-z]:[\\/]Users[\\/][^\s)'"`\]，,；;）>]+/gi },
]

/**
 * 阻断 4：PR 正文严禁明文密钥、API key、token、私钥或本机个人路径（含代码块内，公开仓直接泄露）。
 */
export function checkBodySecrets(body) {
  const text = String(body ?? '')
  const findings = []

  if (PRIVATE_KEY_RE.test(text)) findings.push('明文私钥块（PRIVATE KEY）')
  if (WECHAT_DBKEY_RE.test(text)) findings.push('明文微信 db_key')
  if (WXID_RE.test(text)) findings.push('个人 wxid 标识')

  for (const rule of VENDOR_SECRET_RULES) {
    for (const match of text.matchAll(rule.re)) {
      if (shannonEntropy(match[0]) >= rule.minEntropy) {
        findings.push(`${rule.name}（已脱敏，长度 ${match[0].length}）`)
        break
      }
    }
  }

  for (const match of text.matchAll(BEARER_TOKEN_RE)) {
    const token = match[1]
    if (!FAKE_SECRET_WORD_RE.test(token) && shannonEntropy(token) >= 3.0) {
      findings.push(`Bearer token（已脱敏，长度 ${token.length}）`)
      break
    }
  }

  for (const match of text.matchAll(KEYWORD_SECRET_RE)) {
    const value = match[2]
    if (FAKE_SECRET_WORD_RE.test(value)) continue
    if (shannonEntropy(value) >= 3.0 && !/^[a-z]+(?:-[a-z]+){2,}$/i.test(value)) {
      findings.push(`明文凭证赋值 ${match[1]}（已脱敏，长度 ${value.length}）`)
      break
    }
  }

  for (const rule of LOCAL_PATH_RULES) {
    if (rule.re.test(text)) {
      findings.push(`${rule.name}（请改用仓库相对路径或链接，勿暴露本机路径）`)
    }
  }

  if (findings.length === 0) return { ok: true, lines: [] }
  return {
    ok: false,
    lines: findings.map((item) => `✖ 正文疑似泄露敏感信息：${item}`),
  }
}

const GROWTH_LINE_RE = /^\s*(?:[-*]\s*)?自写多\s*(\d+)\s*行\s*[:：]\s*(.*)$/
const EMPTY_REASON_RE = /[<＜>＞]|^(?:待填|待定|待补|无|tbd|todo)|为什么接不了$/i

/**
 * 阻断 5：这份请求让自写登记范围里的行数净增了，正文要有一行「自写多 N 行：比过谁，为什么接不了」。
 * growth = 本请求实测净增（head 减 merge-base），按每份请求算：和别人谁先进主干无关。净减、持平、没算（null）都不要求。
 */
export function checkSelfWrittenLine(body, { growth = null, stage = 'merge' } = {}) {
  if (!(growth > 0)) return { ok: true, applicable: false, lines: [] }
  const said = extractProseLines(body).map((line) => GROWTH_LINE_RE.exec(line)).filter(Boolean)
    .filter((m) => m[2].trim().length >= 8 && !EMPTY_REASON_RE.test(m[2].trim()))
  const claimed = said.reduce((sum, m) => sum + Number(m[1]), 0) // 合车的正文一份一行，加起来
  if (claimed >= growth) return { ok: true, applicable: true, lines: [`✅ 自写多 ${growth} 行：正文写了比过谁`] }
  const problem = claimed ? `正文写的是 ${claimed} 行，实测多了 ${growth} 行` : `自写登记范围里的行数多了 ${growth} 行，正文没有写比过谁`
  const fix = `${problem}。加一行「自写多 ${growth} 行：比过谁，为什么接不了」，或把行数删回去`
  if (stage === 'push') return { ok: true, applicable: true, lines: [`⚠ ${fix}（推送档只提醒，合并档必过）`] }
  return { ok: false, applicable: true, lines: [`✖ ${fix}`] }
}

const USAGE_RE = /(\d[\d,.]*)\s*(万|亿|k|m)?\s*(星|stars?|周下载)/gi
const USAGE_SCALE = { 万: 1e4, 亿: 1e8, k: 1e3, m: 1e6 }

/** 一个新库那一行缺什么：头一家是它自己，后面至少两家，同一种数、带网址和日期；它不是人最多的要写为什么。 */
function dependencyProblem(name, rows) {
  const rest = rows.find(({ label }) => label.includes(name))?.rest
  if (rest === undefined) return `${name} 没有「新依赖 ${name}：」这一行`
  if (/没有第二家\s*[:：]\s*(?!https?:)[^\s（(]{4,}/.test(rest) && /https?:\/\//.test(rest)) return null
  const counts = rest.split(/[;；]/).filter((part) => /https?:\/\//.test(part)).map((part) => new Map([...part.replace(/https?:\/\/[^\s）)]+/g, '').matchAll(USAGE_RE)]
    .map(([, number, scale, unit]) => [unit === '周下载' ? unit : '星', Number(number.replace(/,/g, '')) * (USAGE_SCALE[scale?.toLowerCase()] ?? 1)])))
  const unit = ['星', '周下载'].find((one) => counts[0]?.has(one) && counts.filter((count) => count.has(one)).length >= 3)
  if (!unit) return `${name} 那一行要有它自己和另外两家的人数（星或周下载，三家同一种），每家带网址；真没有第二家就写「没有第二家：原因 + 网址」`
  if (!/20\d\d-\d\d-\d\d/.test(rest)) return `${name} 那一行没写哪天查的`
  const [mine, ...others] = counts.filter((count) => count.has(unit)).map((count) => count.get(unit))
  if (Math.max(...others) > mine && !/不用人多的\s*[:：]\s*\S{4,}/.test(rest)) return `${name} 不是这几家里用的人最多的：写一句「不用人多的：原因」`
  return null
}

/**
 * 阻断 6：这份请求新引进了库（names，见 prChanges 的 newDependencies），正文每个库要有一行写它和另外两家各多少人用。
 */
export function checkNewDependencyLine(body, { names = [], stage = 'merge' } = {}) {
  if (!names.length) return { ok: true, applicable: false, lines: [] }
  const rows = extractProseLines(body).map((line) => /新依赖([^:：\n]*)[:：](.*)/.exec(line.replace(/[`*]/g, ''))).filter(Boolean)
    .map(([, label, rest]) => ({ label: label.split(/[\s、,，]+/), rest }))
  const problems = names.map((name) => dependencyProblem(name, rows)).filter(Boolean)
  if (!problems.length) return { ok: true, applicable: true, lines: [`✅ 新引进的库 ${names.join('、')}：写了各有多少人用`] }
  const fix = '一个库一行：「新依赖 甲：甲 12,951 星（网址）；乙 2,963 星（网址）；丙 1.8 万星（网址）；2026-12-23 查」，甲不是人最多的再加「不用人多的：原因」'
  if (stage === 'push') return { ok: true, applicable: true, lines: [...problems.map((p) => `⚠ ${p}（推送档只提醒，合并档必过）`), `  → ${fix}`] }
  return { ok: false, applicable: true, lines: [...problems.map((p) => `✖ 新引进的库：${p}`), `  → ${fix}`] }
}

export const TRUSTED_COMMENT_ASSOCIATIONS = Object.freeze(new Set(['OWNER', 'MEMBER', 'COLLABORATOR']))

export function isTrustedReviewerAssociation(association, { allowMissing = false } = {}) {
  if (association == null || association === '') return Boolean(allowMissing)
  return TRUSTED_COMMENT_ASSOCIATIONS.has(String(association).trim().toUpperCase())
}

function extractCommentHeads(body) {
  const text = String(body ?? '')
  const heads = []
  for (const match of text.matchAll(EXPLICIT_HEAD_RE)) {
    for (const m of match[1].matchAll(HEX_SHA_RE)) {
      heads.push(m[1].toLowerCase())
    }
  }
  if (heads.length === 0) {
    const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
    heads.push(...extractHexShas(firstLine))
  }
  return [...new Set(heads)]
}

/**
 * 留言否决判据（#358 / #2455 事故根因防呆）：
 * 同一个提交头上，仓库成员后写的「不通过」必须拦住已经挂上的自动合并，即使正文里还写着之前的「通过」。
 * 按时间顺序重放可信成员（OWNER/MEMBER/COLLABORATOR）留言：
 *   · 命中当前 head（或干净合主干后产品代码一致）的「不通过」生效；
 *   · 之后出现命中当前 head 且无未解除阻断的「通过」留言才解除否决；
 *   · 推送新产品代码后（旧 head 与新 head 产品代码不同），旧 head 的「不通过」不再污染新 head。
 */
export function checkCommentVeto(comments, { headSha = null, headRelation = undefined } = {}) {
  if (!Array.isArray(comments) || comments.length === 0) {
    return { ok: true, applicable: false, lines: [] }
  }
  const ordered = comments
    .map((comment, index) => ({ comment, index, ts: Date.parse(comment?.createdAt ?? '') }))
    .sort((a, b) => {
      if (Number.isFinite(a.ts) && Number.isFinite(b.ts) && a.ts !== b.ts) return a.ts - b.ts
      return a.index - b.index
    })

  const normalizedHead = headSha ? String(headSha).toLowerCase() : null
  const matchesCurrentHead = (shas) => {
    if (!normalizedHead) return shas.length > 0
    if (shas.some((sha) => shaPrefixMatches(sha, normalizedHead))) return true
    if (typeof headRelation === 'function') {
      return shas.some((sha) => headRelation(sha, normalizedHead, { acceptedHeads: shas })?.ok === true)
    }
    return false
  }

  let activeVeto = null
  for (const { comment } of ordered) {
    if (!comment || typeof comment.body !== 'string') continue
    const { verdict, blocked } = classifyVerdictLine(comment.body)
    if (verdict === 'unknown') continue
    const shas = extractCommentHeads(comment.body)
    if (verdict === 'fail' || blocked) {
      // 拦的时候宁可偏严：缺身份字段仍按可信拦住；明确的非成员（NONE/CONTRIBUTOR 等）忽略。
      if (!isTrustedReviewerAssociation(comment.authorAssociation, { allowMissing: true })) continue
      const applies = shas.length === 0 || matchesCurrentHead(shas)
      if (applies) {
        activeVeto = {
          comment,
          firstLine: comment.body.split(/\r?\n/, 1)[0].trim().slice(0, 80),
        }
      }
    } else if (verdict === 'pass' && !blocked) {
      // 放的时候必须带真实成员身份：缺 authorAssociation 不许解除已有「不通过」。
      if (!isTrustedReviewerAssociation(comment.authorAssociation, { allowMissing: false })) continue
      const clears = normalizedHead ? (shas.length > 0 && matchesCurrentHead(shas)) : true
      if (clears) activeVeto = null
    }
  }

  if (activeVeto) {
    const when = activeVeto.comment.createdAt || '最新留言'
    return {
      ok: false,
      applicable: true,
      veto: activeVeto,
      lines: [`✖ PR 留言存在未解除的「不通过」（${when}）：${activeVeto.firstLine}`],
    }
  }
  return { ok: true, applicable: false, lines: [] }
}

/** 6 条正文硬阻断 + 样张合同变更 + 云端治理棘轮 + 留言否决的一站式汇总（供 evaluatePrBody 调用，保持主文件精简）。 */
export function runBodyBlockers({
  body,
  files,
  comments = undefined,
  selfWrittenGrowth = null,
  newDependencyNames = [],
  stage = 'merge',
  paidStrict = stage === 'merge',
  headSha = null,
  readReport = undefined,
  headRelation = undefined,
  boardContracts = undefined,
  ratchets = undefined,
  boards = undefined,
  baseBoards = undefined,
  scenarios = undefined,
  suppressions = undefined,
  baseSuppressions = undefined,
  baseAllowlist = undefined,
  headAllowlist = undefined,
}) {
  const bottomLine = classifyBottomLine(files)
  const resolvedBoardContracts = boardContracts ?? detectBoardContractChanges({
    files,
    boards,
    baseBoards,
  })
  const resolvedRatchets = ratchets ?? detectGovernanceRatchets({
    files,
    scenarios,
    suppressions,
    baseSuppressions,
    baseAllowlist,
    headAllowlist,
  })
  const reviewRequirement = {
    hit: bottomLine.hit || resolvedBoardContracts.hit || resolvedRatchets.hit,
    labels: [...new Set([...bottomLine.labels, ...resolvedBoardContracts.labels, ...resolvedRatchets.labels])],
  }
  const review = checkBottomLineReview(body, { bottomLine: reviewRequirement, stage, headSha, readReport, headRelation })
  const commentVeto = checkCommentVeto(comments, { headSha, headRelation })
  const paidRun = checkPaidRunId(body, { bottomLine, paidStrict })
  const saveFormat = checkSaveFormatEvidence(body, { bottomLine })
  const secrets = checkBodySecrets(body)
  const selfWritten = checkSelfWrittenLine(body, { growth: selfWrittenGrowth, stage })
  const dependencies = checkNewDependencyLine(body, { names: newDependencyNames, stage })
  const headerLine = bottomLine.hit
    ? `· 底线命中：${bottomLine.labels.join('、')}（${bottomLine.hits.slice(0, 4).map((h) => h.path).join('、')}${bottomLine.hits.length > 4 ? ' …' : ''}）`
    : '· 未碰底线（扣钱 / 放行权限 / 改存盘格式 / 动用户文件）'
  return {
    bottomLine,
    boardContracts: resolvedBoardContracts,
    ratchets: resolvedRatchets,
    blockers: { review, commentVeto, paidRun, saveFormat, secrets, selfWritten, dependencies },
    ok: review.ok && commentVeto.ok && paidRun.ok && saveFormat.ok && secrets.ok && selfWritten.ok && dependencies.ok,
    lines: [headerLine, ...resolvedBoardContracts.lines, ...resolvedRatchets.lines, ...review.lines, ...commentVeto.lines, ...paidRun.lines, ...saveFormat.lines, ...secrets.lines, ...selfWritten.lines, ...dependencies.lines],
  }
}
