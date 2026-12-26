// PR 验收证据条目的判据（从 scripts/pr-judgement-lib.mjs 按职责拆出，保持判据库文件体积在冻结上限内）。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { parsePerfEvidence } from './perf-scenarios-lib.mjs'
import { referencedPlans } from './prior-art-lib.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const EVIDENCE_SECTION = '验收证据'
export const ROUTING_FILE = 'docs/engineering/test-routing.json'
export const PERF_EVIDENCE_ID = 'perf-scenario'
export const PAID_SAMPLE_EVIDENCE_ID = 'spend-paid-sample'
export const UPGRADE_PATH_EVIDENCE_ID = 'upgrade-path'
export const REAL_SCENE_SECTION = '真实场景复现'

export function loadRoutingTable(root = repoRoot) {
  return JSON.parse(fs.readFileSync(path.join(root, ROUTING_FILE), 'utf8'))
}

/** 取 `## 标题`（或 `### 标题`）到下一个同级或更高级标题之间的正文；没有这一节返回 null。 */
export function extractSection(body, heading) {
  const lines = String(body || '').split(/\r?\n/)
  const start = lines.findIndex((line) => new RegExp(`^#{2,3}\\s+${heading}\\s*$`).test(line.trim()))
  if (start < 0) return null
  const level = /^#+/.exec(lines[start].trim())[0].length
  const out = []
  for (const line of lines.slice(start + 1)) {
    const m = /^(#{1,6})\s+/.exec(line)
    if (m && m[1].length <= level) break
    out.push(line)
  }
  return out.join('\n').replace(/<!--[\s\S]*?-->/g, '').trim()
}

const UNVERIFIED = /未验证\s*[:：]\s*(\S.*)/
const HOLLOW_UNVERIFIED = /^(?:暂无|暂缓|待补|待办|后续|排后|忽略|跳过|未知|待定|无意义|不适用|边角|罕见边角|极简|不挡合|n\/?a|tbd|todo|none|skip(?:ped)?|later)[。；，,.!\s]*$/i
export const EVIDENCE_TOKEN = [
  /https?:\/\/\S+/,
  /(?:docs|tests|artifacts|evals)\/[\w@./+-]+/,
  /[\w@./+-]+\.(?:png|jpe?g|webp|gif|mp4)\b/i,
  /(?:run|运行号?|actions\/runs)\D{0,3}\d{5,}/i,
  /#\d{2,}/,
]

/** 性能证据行的判据。known = knownScenarios 的结果；problems 非空（取不到 / 坏了 / 结构不合格）时，非「不适用」的性能行一律红（fail-closed）。 */
export const perfVerdictFor = (known, options = {}) => (line) => {
  const verdict = parsePerfEvidence(line, known.ids, known.byId, options)
  if (known.problems.length && verdict.ok && !verdict.notApplicable) return { ok: false, reason: `场景登记表核对不了：${known.problems.join('；')}` }
  return verdict
}

/** 一行证据条目算不算数：有报告链接 / 路径 / 截图 / 运行号 / PR 号，或明写非占位的「未验证：原因」。 */
export function evidenceLineVerdict(line) {
  const unverified = UNVERIFIED.exec(line)
  if (unverified) {
    const reason = unverified[1].trim()
    if (reason.length >= 2 && /[\p{L}]/u.test(reason) && !HOLLOW_UNVERIFIED.test(reason)) {
      return { ok: true, unverified: true, reason }
    }
    return { ok: false, reason: '「未验证：」须写明具体客观原因，禁止写暂无 / 待补 / 边角 / TBD / 纯符号等占位借口' }
  }
  if (EVIDENCE_TOKEN.some((pattern) => pattern.test(line))) return { ok: true, unverified: false }
  return { ok: false }
}

const PAID_SAMPLE_LINE = /^\s*(?:[-*]\s*)?(?:\*\*)?spend-paid-sample(?:\*\*)?\s*[:：]\s*(.*)$/i
const PAID_SAMPLE_WAIVER = /^\s*(?:\*\*)?协调豁免(?:\*\*)?\s*[:：]\s*(.+)$/
const PAID_SAMPLE_PROOF = [
  /https?:\/\/\S+/,
  /(?:docs|reports?|artifacts|evals)[\\/][\w@./\\+-]+\.(?:md|json|txt)\b/i,
  /(?:run|运行号?|actions\/runs)\D{0,3}\d{5,}/i,
]
export const isPaidSampleLine = (line) => PAID_SAMPLE_LINE.test(String(line))

export function parsePaidSampleLine(line) {
  const head = PAID_SAMPLE_LINE.exec(String(line))
  if (!head) return { kind: 'not-paid-sample-line', reason: `要以「${PAID_SAMPLE_EVIDENCE_ID}：」开头一行（别名不算）` }
  const rest = head[1]
  const waiver = PAID_SAMPLE_WAIVER.exec(rest)
  if (waiver && waiver[1].trim().length >= 3) return { kind: 'waiver', reason: waiver[1].trim() }
  const unverified = UNVERIFIED.exec(rest)
  if (unverified && unverified[1].trim().length >= 2) return { kind: 'unverified', reason: unverified[1].trim() }
  if (/未验证/.test(rest)) return { kind: 'unverified-incomplete', reason: '「未验证」后要写明原因（至少 2 个字）' }
  if (PAID_SAMPLE_PROOF.some((pattern) => pattern.test(rest))) return { kind: 'proof' }
  return { kind: 'invalid', reason: '没有运行号 / 报告链接 / 报告路径（裸 PR 号不算），也不是「协调豁免：<理由>」' }
}

const PAID_SAMPLE_UNVERIFIED_REJECT = '花钱类 PR 不接受「未验证」：要真付费抽检的运行号 / 报告链接，或「协调豁免：<理由>」'

export function paidSampleVerdict(line, { allowUnverified = false } = {}) {
  const parsed = parsePaidSampleLine(line)
  if (parsed.kind === 'waiver') return { ok: true, waived: true, reason: parsed.reason }
  if (parsed.kind === 'proof') return { ok: true }
  if (parsed.kind === 'unverified') {
    return allowUnverified
      ? { ok: true, unverified: true, reason: parsed.reason }
      : { ok: false, reason: PAID_SAMPLE_UNVERIFIED_REJECT }
  }
  if (parsed.kind === 'unverified-incomplete') {
    return allowUnverified
      ? { ok: false, reason: parsed.reason }
      : { ok: false, reason: PAID_SAMPLE_UNVERIFIED_REJECT }
  }
  return { ok: false, reason: parsed.reason }
}

const UPGRADE_PATH_NOT_APPLICABLE = /不适用\s*[:：]\s*(\S.{3,})/
const UPGRADE_PATH_PROOF = EVIDENCE_TOKEN.filter((pattern) => pattern.source !== '#\\d{2,}').concat(/(?:electron|src|scripts)\/[\w@./+-]+/)

export function upgradePathVerdict(line) {
  if (/未验证/.test(line)) return { ok: false, reason: '老用户升级路径不接受「未验证」：用真实旧版本的数据跑一遍（tests/fixtures/old-user-data/）交凭据，或写「不适用：理由」' }
  const notApplicable = UPGRADE_PATH_NOT_APPLICABLE.exec(line)
  if (notApplicable) return { ok: true, notApplicable: true, reason: notApplicable[1].trim() }
  if (UPGRADE_PATH_PROOF.some((pattern) => pattern.test(line))) return { ok: true }
  return { ok: false, reason: '没有跑过旧数据的凭据（路径 / 链接 / 运行号，裸 PR 号不算），也不是「不适用：理由」（理由至少 4 个字）' }
}

const REAL_SCENE_FIELD = /^\s*(?:[-*]\s*)?(?:\*\*)?(用户的流程|我走的|差别|修前|修后)(?:\*\*)?\s*[:：]\s*(.*)$/
const REAL_SCENE_RESULTS = ['修前', '修后']
const REAL_SCENE_FIELDS = ['用户的流程', '我走的', '差别', ...REAL_SCENE_RESULTS]
const REAL_SCENE_PROOF = EVIDENCE_TOKEN.filter((pattern) => pattern.source !== '#\\d{2,}').concat(/(?:^|[\s/])reports?\/[\w@./+-]+\.md\b/)

export function realSceneVerdict(section) {
  const answers = new Map()
  for (const raw of String(section || '').split(/\r?\n/)) {
    const field = REAL_SCENE_FIELD.exec(raw)
    if (field && !answers.has(field[1])) answers.set(field[1], field[2].trim())
  }
  const missing = REAL_SCENE_FIELDS.filter((name) => !answers.get(name))
  if (missing.length) return { ok: false, reason: `缺：${missing.join('、')}` }
  const unverified = []
  const unproven = []
  for (const name of REAL_SCENE_RESULTS) {
    const text = answers.get(name)
    const skipped = UNVERIFIED.exec(text)
    if (skipped && skipped[1].trim().length >= 4) unverified.push(`${name}：${skipped[1].trim()}`)
    else if (!REAL_SCENE_PROOF.some((pattern) => pattern.test(text))) unproven.push(name)
  }
  if (unproven.length) return { ok: false, reason: `${unproven.join('、')}没有凭据（路径 / 链接 / 运行号，裸 PR 号不算），也没写「未验证：原因」（原因至少 4 个字）` }
  return unverified.length ? { ok: true, unverified } : { ok: true }
}

/** 工具还没建：tool 写 missing，或写计划接的工具名加 (planned)（例：stagehand (planned)）。 */
export const isMissingTool = (tool) => tool === 'missing' || /\(planned\)$/.test(String(tool || ''))

export function requiredEvidence(categoryIds, table = loadRoutingTable(), createdAt = null) {
  // since：这条证据的生效日（ISO 日期）；更早开的 PR 没机会照新模板写，不要求（创建时间未知 = 要求，fail-closed）
  return collectEvidence(categoryIds, table).filter((item) => item.when !== 'manual-full' && !(item.since && createdAt && new Date(createdAt) < new Date(`${item.since}T00:00:00Z`)))
}

export function manualFullEvidence(categoryIds, table = loadRoutingTable()) {
  return collectEvidence(categoryIds, table).filter((item) => item.when === 'manual-full')
}

function collectEvidence(categoryIds, table) {
  const seen = new Map()
  for (const id of categoryIds) {
    for (const item of table.categories[id]?.evidence ?? []) if (!seen.has(item.id)) seen.set(item.id, { ...item, category: id })
  }
  return [...seen.values()]
}

/** 按证据 id 单点分派行匹配器：同一 item.id 在 CI 档与合并档永远走同一个匹配器。 */
export function evidenceMatcherFor(item) {
  if (item.id === PAID_SAMPLE_EVIDENCE_ID) return isPaidSampleLine
  const tokens = [item.id, ...(item.aliases ?? [])]
  return (line) => tokens.some((token) => line.toLowerCase().includes(token.toLowerCase()))
}

/** 按证据 id 单点分派解析器：同一 item.id 在 CI 档与合并档永远走同一份解析器，档位只传开关（paidStrict）。 */
export function evidenceVerdictFor(item, { paidStrict, known, perfOptions }) {
  if (item.id === PAID_SAMPLE_EVIDENCE_ID) return (line) => paidSampleVerdict(line, { allowUnverified: !paidStrict })
  if (item.id === PERF_EVIDENCE_ID) return perfVerdictFor(known, perfOptions)
  if (item.id === UPGRADE_PATH_EVIDENCE_ID) return upgradePathVerdict
  return (line) => {
    const verdict = evidenceLineVerdict(line)
    if (verdict.ok && verdict.unverified && !isMissingTool(item.tool) && /^工具未建/i.test(verdict.reason)) {
      return { ok: false, reason: `${item.id} 的验证工具已存在（${item.tool}），禁止谎报「未验证：工具未建」` }
    }
    return verdict
  }
}

// —— 反例日志：写（scripts/run-counterexamples.mjs）和读（下面的 counterexampleProblems）只在这里各一份 ——
const CLAIMS_RED = /反例|改坏|必红|(?<!不)会红|必须红|变红/
const NO_CLAIM = /(?:没有|不需要|不涉及)\s*反例|反例\s*[:：]?\s*不适用/g
const SEAL = /\n校验 ([0-9a-f]{16})\s*$/
const sealOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)
const indent = (text) => String(text).split(/\r?\n/).filter((line) => line.trim()).map((line) => `    ${line.slice(0, 200)}`)

/** runs: [{ name, command, edits: [[文件, 原来, 改成]], broken: { exit, output }, restored: { exit, output } }]。输出一律缩进四格，冒充不了段名和退出码。 */
export function renderCounterexampleLog({ head, runs }) {
  const text = [
    '反例日志：scripts/run-counterexamples.mjs 跑出来的，手改一个字，末行的校验就对不上',
    `HEAD ${head}`,
    ...runs.flatMap(({ name, command, edits, broken, restored }) => [
      '', `== ${name}`,
      ...edits.flatMap(([file, from, to]) => [`改坏 ${file}`, ...indent(from).map((line) => line.replace('    ', '  - ')), ...indent(to).map((line) => line.replace('    ', '  + '))]),
      `命令 ${command}`,
      `改坏后 exit ${broken.exit}`, ...indent(broken.output),
      `还原后 exit ${restored.exit}`, ...indent(restored.output),
    ]),
  ].join('\n')
  return `${text}\n校验 ${sealOf(text)}\n`
}

/** 设计卡 ★9 说了「改坏会红」，就得逐条点名，每个名字在日志里都有真跑过的一段。返回要补的话，空 = 没问题。 */
function counterexampleProblems(ninth, evidence, read) {
  if (!CLAIMS_RED.test(ninth.replace(NO_CLAIM, ''))) return { claimed: [], problems: [] }
  const clean = (name) => name.replace(/[`*]/g, '').trim()
  const claimed = [...ninth.matchAll(/反例\s*[:：]\s*([^\n|。]+)/g)].flatMap(([, list]) => list.split(/[;；]/)).map(clean).filter(Boolean)
  if (!claimed.length) return { claimed, problems: ['★9 说了改坏会红，没点名是哪几条：写一行「反例：甲；乙；丙」'] }
  const files = [...evidence.matchAll(/反例日志\s*[:：](.*)/g)].flatMap(([, rest]) => rest.match(/(?:docs|tests|evals)\/[^\s`，。；、（）()|]+/g) ?? []).filter((file) => !file.split('/').includes('..'))
  if (!files.length) return { claimed, problems: ['`## 验收证据` 里没有「反例日志：<仓内路径>」这一行（运行号不认，核不了里面写了什么）'] }
  const runs = new Map(), problems = []
  for (const file of files) {
    const text = read(file)?.replace(/\r\n/g, '\n')
    const seal = text && SEAL.exec(text)
    if (!text) problems.push(`读不到反例日志 ${file}：要提交进这个分支`)
    else if (!seal || sealOf(text.slice(0, seal.index)) !== seal[1]) problems.push(`${file} 不是脚本跑出来的原样（校验对不上）：重跑一遍，别手写手改`)
    else for (const block of text.slice(0, seal.index).split('\n== ').slice(1)) {
      const name = clean(block.split('\n')[0]), exit = (when) => Number(new RegExp(`^${when} exit (-?\\d+)$`, 'm').exec(block)?.[1] ?? NaN)
      runs.set(name, [...(runs.get(name) ?? []), { broken: exit('改坏后'), restored: exit('还原后') }])
    }
  }
  for (const name of claimed) {
    const mine = runs.get(name) ?? []
    if (!mine.length) problems.push(`「${name}」没有跑过的记录`)
    else if (!mine.every(({ broken }) => broken > 0)) problems.push(`「${name}」改坏了照样绿：这条反例不成立`)
    else if (!mine.every(({ restored }) => restored === 0)) problems.push(`「${name}」还原后没有回绿：红的不是这处改坏`)
  }
  return { claimed, problems }
}

const USAGE = /(\d[\d,.]*)\s*(万|亿|k|m)?\s*(星|stars?|周下载)/gi
const SCALE = { 万: 1e4, 亿: 1e8, k: 1e3, m: 1e6 }

/** 每个新引进的库要有一行「新依赖 名字：」：头一家是它自己，后面至少两家，各多少人用（同一种数）、网址、哪天查的；它不是人最多的，要写为什么。真没有第二家的，写原因和网址就行。返回要补的话。 */
function dependencyProblems(names, text) {
  const rows = [...text.replace(/[`*]/g, '').matchAll(/新依赖([^:：\n]*)[:：](.*)/g)].map(([, label, rest]) => ({ label: label.split(/[\s、,，]+/), rest }))
  return names.flatMap((name) => {
    const rest = rows.find(({ label }) => label.includes(name))?.rest
    if (rest === undefined) return [`${name} 没有「新依赖 ${name}：」这一行`]
    if (/没有第二家\s*[:：]\s*(?!https?:)[^\s（(]{4,}/.test(rest) && /https?:\/\//.test(rest)) return []
    const counts = rest.split(/[;；]/).filter((part) => /https?:\/\//.test(part)).map((part) => new Map([...part.replace(/https?:\/\/[^\s）)]+/g, '').matchAll(USAGE)]
      .map(([, number, scale, unit]) => [unit === '周下载' ? unit : '星', Number(number.replace(/,/g, '')) * (SCALE[scale?.toLowerCase()] ?? 1)])))
    const unit = ['星', '周下载'].find((one) => counts[0]?.has(one) && counts.filter((count) => count.has(one)).length >= 3)
    if (!unit) return [`${name} 那一行要有它自己和另外两家的人数（星或周下载，三家同一种），每家带网址；真没有第二家就写「没有第二家：原因 + 网址」`]
    if (!/20\d\d-\d\d-\d\d/.test(rest)) return [`${name} 那一行没写哪天查的`]
    const [mine, ...others] = counts.filter((count) => count.has(unit)).map((count) => count.get(unit))
    if (Math.max(...others) > mine && !/不用人多的\s*[:：]\s*\S{4,}/.test(rest)) return [`${name} 不是这几家里用的人最多的：写一句「不用人多的：原因」`]
    return []
  })
}

/** 分支里的一个文件；出了仓库或读不到 = null。 */
export function readRepoFile(file, readRaw) {
  if (file.split('/').includes('..')) return null
  try { return (readRaw ? readRaw(file) : fs.readFileSync(path.join(repoRoot, file), 'utf8')) ?? null } catch { return null }
}

/** 一段设计卡里的 ★n：单独成节的取整节；写成一行或表格一格的，取到下一个 ★ 或标题为止（没写 ★ 的 `9 …` 只算那一行）。 */
function cardCell(card, n) {
  const own = extractSection(card, `★\\s*${n}(?!\\d).*`)
  if (own !== null) return own
  let open = false
  return String(card ?? '').split(/\r?\n/).filter((line) => {
    if (/^[\s|*-]*★/.test(line)) open = new RegExp(`★\\s*${n}(?!\\d)`).test(line)
    else if (/^#{1,6}\s/.test(line)) open = false
    return open || new RegExp(`^\\s*(?:[-*|]\\s*)?${n}(?!\\d)[\\s.:：、|]`).test(line)
  }).join('\n')
}

/** 设计卡 ★9 写了「改坏会红」：每条都要点名，`## 验收证据` 里要有脚本真跑出来的日志。卡只放链接的，读链接那份方案的 ★9。 */
export function checkCounterexamples(body, readRaw = null) {
  const card = extractSection(body, '(?:短版)?设计卡')
  const own = cardCell(card, 9)
  const linked = referencedPlans(own || card).map((file) => cardCell(readRepoFile(file, readRaw), 9))
  const { claimed, problems } = counterexampleProblems([own, ...linked].join('\n'), extractSection(body, EVIDENCE_SECTION) ?? '', (file) => readRepoFile(file, readRaw))
  if (!problems.length) return { ok: true, lines: claimed.length ? [`✅ 反例：${claimed.length} 条都有改坏红、还原绿的日志`] : [] }
  return { ok: false, lines: [...problems.map((problem) => `✖ 反例：${problem}`), '  → 跑法：node scripts/run-counterexamples.mjs（不带参数看怎么写），它会改坏、跑、还原、记日志，并打印要贴进正文的两行'] }
}

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']

/** 新引进的库，正文「先查别人」要写它和另外两家各有多少人用。只升版本、只挪位置（删除侧有同名）、另一份 package.json 早就在用的不算；同一个 `@名字/` 已经在用的，那家早就挑过了；`@types/*` 是跟着库走的类型声明，没得挑。 */
export function checkNewDependencies(body, { files = [], addedByFile = null, removedByFile = null, readRaw = null }) {
  const changed = files.filter(({ path: file }) => /(?:^|\/)package\.json$/.test(file)).map(({ path: file }) => file)
  const pairsOf = (sides, file) => [...(sides?.get(file) ?? '').matchAll(/^[+-]\s*"([^"]+)"\s*:\s*"([^"]*)"/gm)].map(([, key, value]) => ({ key, value }))
  const dropped = [...(removedByFile?.keys() ?? [])].filter((file) => /(?:^|\/)package\.json$/.test(file)).flatMap((file) => pairsOf(removedByFile, file).map(({ key }) => key))
  const fresh = new Set(), used = new Set(dropped)
  for (const file of new Set([...changed, ...(changed.length ? ['package.json'] : [])])) {
    const added = pairsOf(addedByFile, file)
    let manifest
    try { manifest = JSON.parse(readRepoFile(file, readRaw) ?? 'null') ?? {} } catch { manifest = {} }
    for (const [name, version] of DEPENDENCY_FIELDS.flatMap((field) => Object.entries(manifest[field] ?? {}))) (added.some(({ key, value }) => key === name && value === version) ? fresh : used).add(name)
  }
  const suppliers = new Set([...used].filter((name) => name.startsWith('@')).map((name) => name.split('/')[0]))
  const names = [...fresh].filter((name) => !used.has(name) && !suppliers.has(name.split('/')[0]) && !name.startsWith('@types/'))
  if (!names.length) return { ok: true, lines: [] }
  const problems = dependencyProblems(names, [extractSection(body, '先查别人.*'), cardCell(extractSection(body, '(?:短版)?设计卡'), 0)].join('\n'))
  if (!problems.length) return { ok: true, lines: [`✅ 新引进的库：${names.join('、')}，都写了各有多少人用`] }
  return { ok: false, lines: [...problems.map((problem) => `✖ 新引进的库：${problem}`), '  → 在 `## 先查别人` 里一个库写一行：「- 新依赖 甲：甲 12,951 星（网址）；乙 2,963 星（网址）；丙 1.8 万星（网址）；2026-12-23 查」。没有星的用周下载，三家用同一种；甲不是人最多的，再加一句「不用人多的：原因」'] }
}
