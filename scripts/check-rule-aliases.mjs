#!/usr/bin/env node
// 规则登记表门岗（2026-10-02，取代旧的「编号别名表」解析）。正本是 docs/engineering/rules.json，守这些事：
//   ① 家规面里出现的任何 R# / 旧号都解析得到一条规则（id、aliases 或 reserved）——合并规则的代价是引用悬空，
//      查不到的规则等于不存在；
//   ② 每条规则字段齐全；
//   ③ enforcement 只有 manual 的规则，level 必须是 suggestion（没有执行点的只能算建议）；反过来，有 gate 在拦的不能标 suggestion；
//   ④ 加一删二：比 origin/main 新增的规则必须带 replaces，列出至少 2 个已经删掉（不再是规则 id）的旧号；
//   ⑤ 视图 rules.md、CLAUDE.md 的常驻段和正本一致；旧案例只住 rule-evidence.md，每个规则号一节；
//   ⑥ 规则文件字节上限（docs/engineering/rule-homes.json，2026-12-20 取代只量 rule 字段的字数上限）：任一文件超自己的 maxBytes → 红；
//      maxBytes 比 merge-base 大、或 merge-base 登记过的文件被删掉条目 → 红（只许往下调）；
//   ⑦ review_on 早于今天 → 红；改了某条的 review_on 必须同条新增一项 reviews {date, caught, misfired, verdict}；
//   ⑧ 已知问题清单（docs/engineering/debt-lists.json）：文件名带 baseline / allowlist / known-red / debt / freeze 的 .json 没登记 → 红；
//      相对 merge-base 新增债务或将债务改类、或 merge-base 登记过的文件还在条目却没了 → 红；登记的文件已不存在 → 红；
//   ⑨ 家规面里反引号 / 链接写的仓库文件、`pnpm run` 命令不存在 → 红（失效的指路）；
//   ⑩ 旧案重放（scripts/fixtures/rule-replay.json）：真出过的事现在由哪条规则、哪个执行点拦；规则没了、关键句没了、档位降了、执行点没了 → 红。
//      上限（⑥）逼着删，重放拦着别删过头，两把尺子一起用；
//   ⑪ 一条规则只有一个家：正本之外照抄规则 10 个字以上、或用了某条规则独有的词（正本里加粗的那几个）→ 红，说出正本在哪；
//      提到规则只写编号加题目（gen-rules-view 的 POINTER）。做法取自 Bikeshed：一个词只在一处定义，别处只能指过去。
//      规则把细则交给另一份文件时，在正本那条的 details 登记「文件 → 归它的词」，同样只许那一份用，别处只写它的路径。
// `--health [--since <git ref>]` 打印发版规则体检要的数：过了复查日的条数、相对 ref 增删了哪几条。
// 不扫 docs/plan、docs/research、docs/audit、docs/lessons、docs/fixes 这些带日期的历史记录：它们写的是当时的编号。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { trackedFiles } from './lib/gitPaths.mjs'
import { ALWAYS_END, ALWAYS_START, injectAlways, liveRuleFiles, POINTER, pointerTo, renderView, RULE_EVIDENCE, RULES_HOST, RULES_JSON, RULES_VIEW } from './gen-rules-view.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 家规面：这些文件是「现在照着做」的，不是历史记录。 */
export const RULE_HOMES = 'docs/engineering/rule-homes.json'
const RULE_SURFACES = [
  ...Object.keys(JSON.parse(fs.readFileSync(path.join(repoRoot, RULE_HOMES), 'utf8')).files),
  'CLAUDE.md', 'AGENTS.md', RULES_VIEW,
  'docs/lessons/INDEX.md',
  'docs/engineering/acceptance-walkthrough-doctrine.md',
  'docs/engineering/direction-check-template.md',
]
function ruleFiles(tracked = trackedFiles({ cwd: repoRoot, roots: ['scripts/claude-hooks'] })) {
  const hooks = tracked.filter((file) => /^scripts\/claude-hooks\/[^/]+\.sh$/.test(file))
  return [...new Set([...RULE_SURFACES, ...hooks])]
}

export const DEBT_LISTS = 'docs/engineering/debt-lists.json'
export const RULE_REPLAY = 'scripts/fixtures/rule-replay.json'
const DEBT_KINDS = new Set(['debt', 'registry', 'capacity'])
const REVIEW_VERDICTS = new Set(['留', '改', '删'])
/** 这些目录是历史与证据（不是在读的清单），文件名撞上关键词也不算没登记。 */
const DEBT_SCAN_EXCLUDED = /^(docs\/(plan|research|lessons|audit|fixes|evidence|seo|direction-check|engineering\/direction-checks)\/|tests\/ux\/perf-results\/|tests\/ux\/full-walk\/escapeLedger\/|evals\/)/
const DEBT_NAME = /(baseline|allowlist|known-red|debt|freeze)/i

const REQUIRED = ['id', 'title', 'aliases', 'rule', 'disease', 'enforcement', 'owner', 'review_on', 'delete_when', 'level']
const LEVELS = ['suggestion', 'l2', 'always']
const ENFORCEMENT_PREFIX = /^(hook|gate|template|skill|coordinator-tool):\S|^manual$/

export function buildIndex(data) {
  const index = new Map()
  const errors = []
  const put = (key, id, kind) => {
    if (index.has(key) && index.get(key) !== id) errors.push(`${kind} ${key} 同时属于 ${index.get(key)} 和 ${id}`)
    index.set(key, id)
  }
  for (const r of data.rules ?? []) {
    put(r.id, r.id, '编号')
    for (const a of r.aliases ?? []) put(a, r.id, '旧号')
  }
  return { index, errors }
}

export function evaluate({ data, baseData = null, viewText = null, hostText = null, evidenceText = null, references = [], checkExists = null, today = null }) {
  const { index, errors } = buildIndex(data)
  const reserved = new Set(Object.keys(data.reserved ?? {}))
  const ids = new Set((data.rules ?? []).map((r) => r.id))

  // ② 字段齐全 + ③ 只有 manual 的必须是建议档
  for (const r of data.rules ?? []) {
    for (const f of REQUIRED) {
      const v = r[f]
      const empty = v === undefined || v === null || v === '' || (f === 'enforcement' && (!Array.isArray(v) || v.length === 0))
      if (empty && f !== 'aliases') errors.push(`规则 ${r.id ?? '(无 id)'} 缺字段 ${f}`)
    }
    if (!Array.isArray(r.aliases)) errors.push(`规则 ${r.id} 的 aliases 必须是数组（可为空）`)
    if (r.level && !LEVELS.includes(r.level)) errors.push(`规则 ${r.id} 的 level 只能是 always / l2 / suggestion，现在是 ${r.level}`)
    const enf = Array.isArray(r.enforcement) ? r.enforcement : []
    for (const e of enf) if (!ENFORCEMENT_PREFIX.test(e)) errors.push(`规则 ${r.id} 的执行点 ${e} 不是 hook: / gate: / template: / skill: / coordinator-tool: / manual`)
    if (r.kind !== undefined && r.kind !== 'principle') errors.push(`规则 ${r.id} 的 kind 只能是 principle（或不写），现在是 ${r.kind}`)
    if (r.kind === 'principle' && !/^\d{4}-\d{2}-\d{2}$/.test(String(r.decided_on ?? ''))) {
      errors.push(`规则 ${r.id} 是 principle，必须带 decided_on（用户拍板日期，YYYY-MM-DD）`)
    }
    // 只有 manual 的规则只能是建议档——唯一例外是用户亲自拍板常驻的判断原则（kind: principle），它必须写明拍板日期
    if (enf.length > 0 && enf.every((e) => e === 'manual') && r.level !== 'suggestion' && r.kind !== 'principle') {
      errors.push(`规则 ${r.id} 的执行点只有 manual，level 必须是 suggestion（现在是 ${r.level}）；用户拍板常驻的判断原则要标 kind: principle 并写 decided_on`)
    }
    if (r.level === 'suggestion' && enf.some((e) => e.startsWith('gate:'))) errors.push(`规则 ${r.id} 有 gate 在拦，level 却标 suggestion——会红的规则不是建议，改成 l2 或 always`)
    if (r.evidence !== undefined) errors.push(`规则 ${r.id} 带了 evidence——旧案例写进 ${RULE_EVIDENCE} 的「## ${r.id}」一节，正本只放规矩`)
    // 执行点必须真的存在（登记不是防线）
    if (checkExists) for (const e of enf) { const problem = checkExists(e); if (problem) errors.push(`规则 ${r.id} 的执行点 ${e} 不存在：${problem}`) }
  }

  // ④ 加一删二
  if (baseData) {
    const baseIds = new Set((baseData.rules ?? []).map((r) => r.id))
    // origin/main 上真实存在过的号（id 与旧号）：replaces 只能列这里面的，编造的号（从来没存在过）不算删过
    const baseKnown = new Set((baseData.rules ?? []).flatMap((r) => [r.id, ...(r.aliases ?? [])]))
    for (const r of data.rules ?? []) {
      if (baseIds.has(r.id)) continue
      const replaces = Array.isArray(r.replaces) ? r.replaces : []
      const real = [...new Set(replaces)].filter((old) => baseKnown.has(old) && !ids.has(old))
      if (real.length < 2) {
        const fake = replaces.filter((old) => !baseKnown.has(old))
        errors.push(`新增规则 ${r.id}（origin/main 上没有）必须带 replaces，列出至少 2 个 origin/main 上真实存在过、本次已删掉的号，现在只有 ${real.length} 个${fake.length > 0 ? `（${fake.join('、')} 在 origin/main 上从来没存在过）` : ''}`)
      }
    }
  }
  for (const r of data.rules ?? []) {
    for (const old of r.replaces ?? []) {
      if (ids.has(old)) errors.push(`规则 ${r.id} 的 replaces 里 ${old} 仍是规则 id——没删掉就不算替换`)
      else if (index.get(old) !== r.id) errors.push(`规则 ${r.id} 的 replaces 里 ${old} 没写进它的 aliases（删掉的号要能解析到它）`)
    }
  }

  errors.push(...checkReviews({ data, baseData, today }))

  // ⑤ 视图一致
  if (viewText !== null && viewText !== renderView(data)) {
    errors.push(`${RULES_VIEW} 和 ${RULES_JSON} 不一致——跑 node scripts/gen-rules-view.mjs`)
  }
  if (hostText !== null) {
    try {
      if (injectAlways(hostText, data) !== hostText) errors.push(`${RULES_HOST} 的常驻段和 ${RULES_JSON} 不一致——改正本，再跑 node scripts/gen-rules-view.mjs`)
    } catch (error) {
      errors.push(error.message)
    }
  }
  if (evidenceText !== null) {
    const sections = new Map(evidenceText.split(/^## /m).slice(1).map((s) => [s.split('\n', 1)[0].trim(), s.slice(s.indexOf('\n')).trim()]))
    for (const id of ids) if (!sections.get(id)) errors.push(`${RULE_EVIDENCE} 缺「## ${id}」一节或是空的——每条规则要说得出防的是哪次真实的事`)
    for (const id of sections.keys()) if (!ids.has(id)) errors.push(`${RULE_EVIDENCE} 的「## ${id}」没有对应的规则——规则合并了就把案例并过去`)
  }

  // ① 引用都解析得到
  for (const { file, line, token } of references) {
    if (!index.has(token) && !reserved.has(token)) {
      errors.push(`${file}:${line} 引用了 ${token}，它不是 ${RULES_JSON} 里任何规则的 id 或旧号（合并规则时漏写 aliases，或写错了号）`)
    }
  }
  return errors
}

/** ⑦ review_on 过期 → 红；改了 review_on 必须同条新增一项合格的 reviews 记录。today 为 null 就不查日期（只有测试这样用）。 */
export function checkReviews({ data, baseData = null, today = null }) {
  const errors = []
  const baseById = new Map((baseData?.rules ?? []).map((r) => [r.id, r]))
  for (const r of data.rules ?? []) {
    const on = String(r.review_on ?? '')
    if (today && on && on < today) errors.push(`规则 ${r.id} 的 review_on ${on} 早于今天 ${today}——复查后写 reviews 记录再续期，一个复查期一次都没管住的删`)
    const base = baseById.get(r.id)
    if (!base || String(base.review_on ?? '') === on) continue
    const before = Array.isArray(base.reviews) ? base.reviews.length : 0
    const reviews = Array.isArray(r.reviews) ? r.reviews : []
    const last = reviews[reviews.length - 1]
    const okShape =
      last &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(last.date ?? '')) &&
      Number.isInteger(last.caught) && last.caught >= 0 &&
      Number.isInteger(last.misfired) && last.misfired >= 0 &&
      REVIEW_VERDICTS.has(last.verdict)
    if (reviews.length <= before || !okShape) {
      errors.push(`规则 ${r.id} 改了 review_on（${base.review_on} → ${on}）却没有新增合格的 reviews 记录 {date, caught, misfired, verdict: 留/改/删}`)
    }
  }
  return errors
}

/** ⑨ 家规面里写明的仓库文件和 pnpm 命令要真的在。带通配、占位符、省略号的写法不算指路，跳过。 */
export function checkPointers({ readFile, files = ruleFiles(), exists, scripts }) {
  const errors = []
  for (const file of files) {
    (readFile(file) ?? '').split('\n').forEach((line, i) => {
      const at = `${file}:${i + 1}`
      for (const m of line.matchAll(/(?:^|[^\w./-])((?:docs|scripts|tests|src|electron|evals|\.agents)\/[\w./-]+\.(?:md|mjs|cjs|mts|ts|tsx|sh|json|yml|css))(?![\w*<{…-])/g)) {
        if (!exists(m[1])) errors.push(`${at} 指向不存在的文件 ${m[1]}`)
      }
      for (const m of line.matchAll(/\bpnpm run ([\w:.-]+)|`((?:check|gates|delivery|gen|test|lint|eng|release|perf|measure|radar|merge|audit|handoff):[\w:.-]+)/g)) {
        const name = m[1] ?? m[2]
        if (!Object.hasOwn(scripts, name)) errors.push(`${at} 写了不存在的命令 ${name}（package.json 里没有）`)
      }
    })
  }
  return errors
}

/** ⑩ 旧案重放。cases：真出过的事 → 规则、关键句、执行点；locked：钱、存盘、密钥、发版、停下问用户这几类句子，改字可以，少一句就红。 */
export function checkReplay({ data, replay }) {
  if (!Array.isArray(replay?.cases) || replay.cases.length < 10 || !Array.isArray(replay?.locked) || replay.locked.length === 0) {
    return [`${RULE_REPLAY} 要有至少 10 个旧案（cases）和 locked 一栏——没有它就看不出规则删过了头`]
  }
  const errors = []
  const byId = new Map((data.rules ?? []).map((r) => [r.id, r]))
  for (const entry of [...replay.cases, ...replay.locked]) {
    const name = entry.case ?? `locked ${entry.rule}`
    const rule = byId.get(entry.rule)
    if (!rule) { errors.push(`旧案 ${name}：该拦它的规则 ${entry.rule} 没了`); continue }
    if (LEVELS.indexOf(rule.level) < LEVELS.indexOf(entry.level)) errors.push(`旧案 ${name}：规则 ${entry.rule} 从 ${entry.level} 降到了 ${rule.level}`)
    if (!entry.says?.length) errors.push(`旧案 ${name} 没写规则里靠哪句话拦（says）`)
    for (const phrase of entry.says ?? []) if (!unbold(rule.rule).includes(phrase)) errors.push(`旧案 ${name}：规则 ${entry.rule} 里拦它的那句「${phrase}」没了`)
    const points = (rule.enforcement ?? []).map((e) => e.replace(/[(（].*$/, '').trim())
    if (entry.case && !entry.caughtBy) errors.push(`旧案 ${name} 没写由哪个执行点拦（caughtBy）`)
    if (entry.caughtBy && !points.includes(entry.caughtBy)) errors.push(`旧案 ${name}：规则 ${entry.rule} 不再登记执行点 ${entry.caughtBy}`)
  }
  return errors
}

/** 照抄多少个字算第二份。2026-12-26 实测：1894 份旧文档里连着 10 个字相同的 86 处全是真引用，没有碰巧撞上的。 */
export const COPY_RUN = 10
const unbold = (text) => text.replaceAll('**', '')

/** 只留汉字和数字（标点、换行、代码都不算），带行号；BREAK 是断点，不和前后的字连上。 */
const BREAK = '\ue000'
function hanStream(text) {
  let chars = ''
  const lines = []
  let line = 1
  for (const c of text) {
    if (c === '\n') line++
    else if (c === BREAK || /[\u4e00-\u9fff0-9]/.test(c)) { chars += c; lines.push(line) }
  }
  return { chars, lines }
}

const words = new Intl.Segmenter('zh', { granularity: 'word' })
/**
 * 按词找，不按字找：两个字碰巧挨着、其实分属前后两个词的，不算。
 * coined：细则里自造的词，分词器不认识、会和前后的字切到一起，有一头对得上就算。
 */
export function hasWord(text, word, coined = false) {
  let at = text.indexOf(word)
  if (at < 0) return false
  const cuts = new Set([text.length, ...[...words.segment(text)].map((s) => s.index)])
  for (; at >= 0; at = text.indexOf(word, at + 1)) {
    const ends = [cuts.has(at), cuts.has(at + word.length)]
    if (coined ? ends.some(Boolean) : ends.every(Boolean)) return true
  }
  return false
}

/**
 * 正本里加粗的词＝这条规则独有的词。每条至少一个，不许长到照抄就会红的程度（那等于没挑），不许两条规则共用。
 * details 登记的词归那份细则文件（home），连正本自己也不许再写。
 */
export function ownWords(data) {
  const errors = []
  const owner = new Map()
  const claim = (r, word, home = null) => {
    if (word.length < 2 || hanStream(word).chars.length >= COPY_RUN || (!home && !hasWord(unbold(r.rule), word))) errors.push(`规则 ${r.id} ${home ? `登记给 ${home} ` : '加粗'}的「${word}」不能当独有的词：至少 2 个字、少于 ${COPY_RUN} 个字，而且是完整的词`)
    else if (owner.has(word)) errors.push(`「${word}」同时归规则 ${owner.get(word).r.id} 和 ${r.id}——不许两条规则共用一个词`)
    else owner.set(word, { r, home })
  }
  for (const r of data.rules ?? []) {
    const own = [...String(r.rule ?? '').matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1])
    if (own.length === 0) errors.push(`规则 ${r.id} 正文里没有加粗的词——挑一个只有这条规则才会说的词加粗，别处再写一份才认得出来`)
    for (const word of own) claim(r, word)
    for (const [home, given] of Object.entries(r.details ?? {})) for (const word of given) claim(r, word, home)
  }
  for (const [word, { r, home }] of owner) for (const other of data.rules) if ((other !== r || home) && hasWord(unbold(other.rule), word, Boolean(home))) errors.push(`规则 ${other.id} 用了${home ? ` ${home} ` : `规则 ${r.id} `}独有的词「${word}」——正本里也只写一遍，这里指过去`)
  return { owner, errors }
}

/** ⑪ 正本之外的第二份。files 是仓库全部文件；mustScan 里的每一份都得真的扫到（什么都没扫也算红）。 */
export function checkSecondCopies({ data, files, readFile, mustScan = [] }) {
  const { owner, errors } = ownWords(data)
  const byId = new Map((data.rules ?? []).map((r) => [r.id, r]))
  const grams = new Map()
  const canon = new Map()
  for (const r of data.rules ?? []) {
    const { chars } = hanStream(r.rule)
    canon.set(r.id, chars)
    for (let i = 0; i + COPY_RUN <= chars.length; i++) grams.set(chars.slice(i, i + COPY_RUN), r)
  }
  const scanned = new Set()
  const kept = new Set()
  for (const file of liveRuleFiles(files)) {
    let text = readFile(file)
    if (text === null) continue
    scanned.add(file)
    if (file === RULES_HOST) text = text.replace(text.slice(text.indexOf(ALWAYS_START), text.indexOf(ALWAYS_END)), (s) => s.replace(/[^\n]/g, ''))
    const second = (line, r, what) => errors.push(`${file}:${line} 又写了一份规则 ${r.id}：${what}。正本在 ${RULES_JSON} 的 ${r.id}：要改就改正本再跑 node scripts/gen-rules-view.mjs，这里只写「${pointerTo(r)}」`)
    text = unbold(text).replace(POINTER, (_, id, title) => {
      if (!byId.has(id)) errors.push(`${file} 指向不存在的规则 ${id}`)
      else if (byId.get(id).title !== title) errors.push(`${file} 指路「规则 ${id}「${title}」」和正本题目「${byId.get(id).title}」对不上——跑 node scripts/gen-rules-view.mjs`)
      return BREAK
    })
    const { chars, lines } = hanStream(text)
    for (let i = 0; i + COPY_RUN <= chars.length; i++) {
      const r = grams.get(chars.slice(i, i + COPY_RUN))
      if (!r) continue
      let n = COPY_RUN
      while (i + n < chars.length && canon.get(r.id).includes(chars.slice(i, i + n + 1))) n++
      second(lines[i], r, `照抄了 ${n} 个字「${chars.slice(i, i + Math.min(n, 24))}」`)
      i += n - 1
    }
    text.split('\n').forEach((line, i) => {
      for (const [word, { r, home }] of owner) {
        if (!hasWord(line, word, Boolean(home))) continue
        if (!home) second(i + 1, r, `用了它独有的词「${word}」`)
        else if (file === home) kept.add(word)
        else errors.push(`${file}:${i + 1} 又写了一份 ${home} 里的做法：用了它独有的词「${word}」。正本就是那一份：要改就改那里，这里只写它的路径`)
      }
    })
  }
  for (const file of mustScan) if (!scanned.has(file)) errors.push(`${file} 是规矩文件却没扫到——「一条规则只有一个家」这一关等于没查`)
  if (mustScan.length > 0) for (const [word, { r, home }] of owner) if (home && !kept.has(word)) errors.push(`${home} 里没有「${word}」，规则 ${r.id} 的 details 却说这个词归它——文件改了名、换了说法，details 要一起改`)
  return errors
}

/** ⑥ 规则文件字节上限。sizeOf(file) 返回字节数，文件不存在返回 null。baseHomes 为 merge-base 上的同一份登记（没有就 null）。 */
export function checkRuleHomes({ homes, baseHomes = null, sizeOf }) {
  if (!homes || typeof homes.files !== 'object' || homes.files === null) return [`缺 ${RULE_HOMES}（规则文件的字节上限登记，只许往下调）`]
  const errors = []
  for (const [file, entry] of Object.entries(homes.files)) {
    const max = entry?.maxBytes
    if (!Number.isInteger(max) || max < 0) {
      errors.push(`${RULE_HOMES}：${file} 的 maxBytes 必须是非负整数`)
      continue
    }
    const size = sizeOf(file)
    if (size === null) errors.push(`${RULE_HOMES}：${file} 不存在——文件删了就同一提交删掉这一项`)
    else if (size > max) errors.push(`${file} ${size} 字节，超过 ${RULE_HOMES} 登记的上限 ${max}（多 ${size - max}）——要加就在同一个改动里删掉等量旧话，上限只许往下调`)
  }
  for (const [file, entry] of Object.entries(baseHomes?.files ?? {})) {
    const now = homes.files[file]
    if (!now && sizeOf(file) === null) continue
    if (!now) errors.push(`${RULE_HOMES}：merge-base 上登记过的 ${file} 被删掉了条目（删条目就绕过了上限）`)
    else if (Number.isInteger(entry?.maxBytes) && now.maxBytes > entry.maxBytes) errors.push(`${RULE_HOMES}：${file} 的 maxBytes 从 ${entry.maxBytes} 调大到 ${now.maxBytes}——只许往下调`)
  }
  return errors
}

/** ⑧ 已知问题清单。files 是仓库里的全部文件路径。baseDebt 为 merge-base 上的同一份清单（没有就 null）。 */
export function checkDebtLists({ debt, baseDebt = null, files }) {
  if (!debt || !Array.isArray(debt.entries)) return [`缺 ${DEBT_LISTS}（基线 / 白名单 / 已知红文件的登记总账）`]
  const errors = []
  const tracked = new Set(files)
  const registered = new Set()
  for (const e of debt.entries) {
    if (!e || typeof e.file !== 'string' || !e.file || typeof e.gate !== 'string' || !e.gate || !DEBT_KINDS.has(e.kind)) {
      errors.push(`${DEBT_LISTS}：条目 ${JSON.stringify(e)} 必须是 {file, gate, kind: debt|registry|capacity}`)
      continue
    }
    if (registered.has(e.file)) errors.push(`${DEBT_LISTS}：${e.file} 登记了两次`)
    registered.add(e.file)
    if (!tracked.has(e.file)) errors.push(`${DEBT_LISTS}：${e.file} 已不存在——清零了就同一提交删掉这一项和读它的门岗代码`)
  }
  for (const f of files) {
    if (f === DEBT_LISTS || !f.endsWith('.json') || DEBT_SCAN_EXCLUDED.test(f) || !DEBT_NAME.test(f.split('/').pop())) continue
    if (!registered.has(f)) errors.push(`${f} 是基线 / 白名单 / 已知红类文件，没登记进 ${DEBT_LISTS}（新门岗先清零再上线；确属合法名单就登记为 registry）`)
  }
  if (baseDebt) {
    const count = (d) => d.entries.filter((e) => e?.kind === 'debt').length
    if (Array.isArray(baseDebt.entries) && count(debt) > count(baseDebt)) errors.push(`${DEBT_LISTS}：kind:debt 从 ${count(baseDebt)} 项增到 ${count(debt)} 项——不许新增已知问题清单`)
    const previous = new Map((baseDebt.entries ?? []).map(e => [e.file, e.kind]))
    for (const e of debt.entries) {
      if (!e || !registered.has(e.file)) continue
      const old = previous.get(e.file)
      if (e.kind === 'debt' && old !== 'debt') errors.push(e.file + ' 新增债务')
      if (old === 'debt' && e.kind !== old) errors.push(e.file + ' debt → ' + e.kind + '，请清零后删除')
    }
    for (const b of baseDebt.entries ?? []) {
      if (b?.file?.startsWith('docs/audit/') && b.gate === '无读者（历史记录）') continue
      if (b?.file && b.gate !== 'check:filesize' && tracked.has(b.file) && !registered.has(b.file)) errors.push(`${DEBT_LISTS}：merge-base 上登记过的 ${b.file} 文件还在，条目却被删掉了——要清就删文件`)
    }
  }
  return errors
}

export function collectReferences(readFile, files = ruleFiles()) {
  const refs = []
  for (const file of files) {
    const text = readFile(file)
    if (text === null) continue
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/\bR(\d{1,2})(\.\d+)?\b/g)) {
        refs.push({ file, line: i + 1, token: `R${m[1]}${m[2] ?? ''}` })
      }
    })
  }
  return refs
}

/** 执行点是否真的存在。返回 null = 在；否则返回原因。括号里的说明不参与判断。 */
export function makeEnforcementChecker({ scripts, exists }) {
  const hasScript = (name) => Object.hasOwn(scripts, name)
  return (entry) => {
    if (entry === 'manual') return null
    const m = /^(hook|gate|template|skill|coordinator-tool):([^(（]+)/.exec(entry)
    if (!m) return null
    const kind = m[1]
    const target = m[2].trim()
    const isPath = target.includes('/') || /\.(?:mjs|cjs|js|ts|sh|md|json)$/.test(target)
    if (kind === 'hook') return exists(`scripts/claude-hooks/${target}.sh`) ? null : `没有 scripts/claude-hooks/${target}.sh`
    if (kind === 'skill') return ['.agents/skills', 'agent-skills', 'skills'].some((dir) => exists(`${dir}/${target}/SKILL.md`)) ? null : '没有这个技能（.agents/skills、agent-skills、skills 下都没有 SKILL.md）'
    if (kind === 'template') return exists(target) ? null : `没有文件 ${target}`
    // gate / coordinator-tool：文件路径，或 package.json 里的脚本名
    if (isPath) return exists(target) ? null : `没有文件 ${target}`
    return hasScript(target) ? null : `package.json 里没有脚本 ${target}`
  }
}

/** 发版规则体检的数（只算，不判）：过了复查日的条数、相对 base 增删的规则号。 */
export function ruleHealth(data, { today, baseData = null } = {}) {
  const overdue = (data.rules ?? []).filter((r) => String(r.review_on ?? '') < today).map((r) => r.id)
  const ids = new Set((data.rules ?? []).map((r) => r.id))
  const baseIds = new Set((baseData?.rules ?? []).map((r) => r.id))
  return {
    overdue,
    added: baseData ? [...ids].filter((id) => !baseIds.has(id)) : null,
    removed: baseData ? [...baseIds].filter((id) => !ids.has(id)) : null,
  }
}

/** origin/main（或给定 ref）上的 rules.json；读不到（浅克隆、首次引入）就返回 null，④ 跳过。 */
export function readBaseRules(cwd = repoRoot, refs = ['origin/main', 'main']) {
  for (const ref of refs) {
    const text = gitShow(cwd, ref, RULES_JSON)
    if (text !== null) return JSON.parse(text)
  }
  return null
}

function gitShow(cwd, ref, file) {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

/** merge-base（HEAD 与 origin/main / main 的分叉点）的提交号；找不到（浅克隆、没有主线）返回 null。 */
export function resolveMergeBase(cwd = repoRoot, refs = ['origin/main', 'main']) {
  for (const ref of refs) {
    try {
      return execFileSync('git', ['merge-base', 'HEAD', ref], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
    } catch {
      /* 试下一个 */
    }
  }
  return null
}

function readBaseJson(cwd, sha, file) {
  if (!sha) return null
  const text = gitShow(cwd, sha, file)
  return text === null ? null : JSON.parse(text)
}

function main() {
  const read = (file) => {
    const full = path.join(repoRoot, file)
    return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null
  }
  const raw = read(RULES_JSON)
  if (raw === null) {
    console.error(`✖ 读不到 ${RULES_JSON}`)
    process.exit(1)
  }
  const data = JSON.parse(raw)
  if (process.argv.includes('--health')) {
    const i = process.argv.indexOf('--since')
    const since = i > 0 ? process.argv[i + 1] : null
    const h = ruleHealth(data, { today: new Date().toISOString().slice(0, 10), baseData: since ? readBaseRules(repoRoot, [since]) : null })
    console.log(`规则体检：${data.rules.length} 条里过了复查日 ${h.overdue.length} 条${h.overdue.length ? `（${h.overdue.join('、')}）` : ''}`)
    if (since) console.log(h.added === null ? `读不到 ${since} 上的 ${RULES_JSON}` : `相对 ${since}：新增 ${h.added.join('、') || '无'}；删除 ${h.removed.join('、') || '无'}`)
    return
  }
  const tracked = trackedFiles({ cwd: repoRoot })
  const files = ruleFiles(tracked)
  const references = collectReferences(read, files)
  const baseData = readBaseRules()
  const pkg = JSON.parse(read('package.json') ?? '{}')
  const checkExists = makeEnforcementChecker({ scripts: pkg.scripts ?? {}, exists: (p) => fs.existsSync(path.join(repoRoot, p)) })
  const mergeBase = resolveMergeBase()
  const sizeOf = (file) => {
    const full = path.join(repoRoot, file)
    return fs.existsSync(full) ? fs.statSync(full).size : null
  }
  const parse = (file) => {
    const text = read(file)
    return text === null ? null : JSON.parse(text)
  }
  const exists = (p) => fs.existsSync(path.join(repoRoot, p))
  const homes = parse(RULE_HOMES)
  const mustScan = Object.keys(homes?.files ?? {}).filter((f) => f !== RULES_JSON)
  const errors = [
    ...checkSecondCopies({ data, files: tracked, readFile: read, mustScan }),
    ...checkPointers({ readFile: read, files, exists, scripts: pkg.scripts ?? {} }),
    ...checkReplay({ data, replay: parse(RULE_REPLAY) }),
    ...evaluate({ data, baseData, viewText: read(RULES_VIEW) ?? '', hostText: read(RULES_HOST) ?? '', evidenceText: read(RULE_EVIDENCE) ?? '', references, checkExists, today: new Date().toISOString().slice(0, 10) }),
    ...checkRuleHomes({ homes, baseHomes: readBaseJson(repoRoot, mergeBase, RULE_HOMES), sizeOf }),
    ...checkDebtLists({ debt: parse(DEBT_LISTS), baseDebt: readBaseJson(repoRoot, mergeBase, DEBT_LISTS), files: tracked.filter((f) => fs.existsSync(path.join(repoRoot, f))) }),
  ]
  if (errors.length > 0) {
    console.error(`\n✖ check:rule-aliases 红了（${errors.length} 条）：`)
    for (const e of [...new Set(errors)]) console.error(`  - ${e}`)
    console.error(`\n合并规则时的规矩：旧号写进新规则的 aliases；新增规则要 replaces 至少 2 个已删的号；改完跑 node scripts/gen-rules-view.mjs。`)
    process.exit(1)
  }
  const aliasCount = [...buildIndex(data).index.keys()].length - data.rules.length
  console.log(
    `✔ check:rule-aliases：${data.rules.length} 条规则、${aliasCount} 个旧号，${references.length} 处引用全部解析得到${baseData ? '' : '（origin/main 上还没有 rules.json，加一删二跳过）'}`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
