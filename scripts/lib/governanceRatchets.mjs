// 样张合同变更（docs/design/boards/**，2026-10-22 用户拍板）与三类云端治理棘轮（性能场景政策 / ESLint 抑制冻结 / 机器产出白名单）的纯函数判据。
// 零 npm 依赖（仅 node 内置模块），供 PR Body 工作流 / check-pr-judgement / perf-scenarios-lib / lint:changed 共用。
// 不再使用本机 approvals.jsonl：样张合同变更与命中治理棘轮的 PR，与碰底线四样共用同一套云端 PR Body「非作者通过 + 提交号」规则。
import crypto from 'node:crypto'
import path from 'node:path'
import { SELF_WRITTEN_FILE, selfWrittenExpansion } from '../self-written-lib.mjs'

export const SUPPRESSIONS_FILE = 'eslint-suppressions.json'
export const GENERATED_ALLOWLIST_PATH = 'docs/engineering/generated-allowlist.json'
export const PERF_SCENARIO_DIR = 'tests/perf/scenarios'

/** 键排序的规范化 JSON：同一份内容永远同一个哈希。 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export const sha256Of = (value) => crypto
  .createHash('sha256')
  .update(typeof value === 'string' ? value : canonicalJson(value))
  .digest('hex')

// ── 1. 样张合同变更（docs/design/boards/**，2026-10-22 用户拍板；只走正文非作者「通过 + 提交号」，不另挂治理棘轮）──

/** 板的白名单：元素的实现进度字段，实现线推进时合理会改。其余（含板级字段 functionCensus / 设计来源 / stage、元素的用户原话）全算合同。 */
export const BOARD_PROGRESS_FIELDS = Object.freeze(['status', 'assertions', 'owner'])

/** 板级 stage 唯一免审前进：explored|approved → built。其余任何 stage 变动均算合同变更。 */
export const STAGES_BEFORE_BUILT = Object.freeze(['approved', 'explored'])
export const stageProgressAllowed = (baseStage, headStage) => headStage === 'built' && STAGES_BEFORE_BUILT.includes(baseStage)

/** 剥掉白名单字段、规范化（元素按 id 排序）后的板内容。 */
export function normalizeBoard(manifest) {
  if (!manifest || typeof manifest !== 'object') return manifest ?? null
  const out = { ...manifest }
  if (Array.isArray(manifest.elements)) {
    out.elements = manifest.elements
      .map((element) => {
        if (!element || typeof element !== 'object') return element
        const copy = { ...element }
        for (const key of BOARD_PROGRESS_FIELDS) delete copy[key]
        return copy
      })
      .sort((a, b) => String(a?.id).localeCompare(String(b?.id)))
  }
  return out
}

// PR Body 不装依赖。只取静态文件引用，不执行画布脚本。
function cssReferences(css, add) {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, double, single, bare] of rules.matchAll(/\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^"')\s]+))\s*\)/gi)) add(double ?? single ?? bare)
  for (const [, ref] of rules.matchAll(/@import\s+["']([^"']+)["']/gi)) add(ref)
}

function markupReferences(text, add, addSource, addFrame = addSource) {
  const markup = text.replace(/<!--[\s\S]*?-->/g, '').replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi, '$1')
  for (const [, css] of markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) cssReferences(css, add)
  for (const [tag, element] of markup.matchAll(/<([\w:-]+)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/g)) {
    for (const [, key, double, single, bare] of tag.matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g)) {
      const value = double ?? single ?? bare
      const attr = key.toLowerCase()
      if (['src', 'href', 'xlink:href', 'poster'].includes(attr)) add(value)
      else if (attr === 'srcset') {
        for (const [, ref] of value.matchAll(/(?:^|,)\s*(data:\S+|[^\s,]+)[^,]*/gi)) add(ref)
      } else if (attr === 'style') cssReferences(value, add)
      else if ((element === 'dc-import' && attr === 'name') || /^data-\w+-source$/.test(attr)) addSource(value)
      else if ((element === 'section' && attr === 'data-board') || /^(?:data-artboard|data-board-(?:cell|frame))$/.test(attr)) addFrame(value)
    }
  }
}

function jsonReferences(value, add, addArtboard, addSource, key = '') {
  if (Array.isArray(value)) {
    for (const item of value) jsonReferences(item, add, addArtboard, addSource, key)
  } else if (value && typeof value === 'object') {
    if (key === 'artboardFiles' && !value.source && !value.dcHtml && value.name) addArtboard(value.name)
    for (const [field, child] of Object.entries(value)) jsonReferences(child, add, addArtboard, addSource, field)
  } else if (typeof value === 'string') {
    if (/^(?:artboards?|cells)$/.test(key) && !/[./\\:]/.test(value)) addArtboard(value)
    else if (/^(?:artboards?|cells|sources?|preview|dcHtml|artboardFiles|src|href|path|files?|png|images?|assets|url|html)$/.test(key)) add(value, key)
    if (value.includes('<')) markupReferences(value, add, addSource)
  }
}

const boardsRoot = 'docs/design/boards/'
export const BOARD_TEXT_ASSET = /\.(?:html?|svg|css|json)$/i
export const BOARD_ASSET_PATH = /^(docs\/design\/boards\/.+?)\/((?:source|preview)\/.+)$/
const sourceName = (id) => (path.posix.extname(id) ? id : `${id}.dc.html`)

function localBoardPath(ref, dirRel, from, key) {
  let file = ref.trim().split(/[?#]/, 1)[0]
  try { file = decodeURIComponent(file).replaceAll('\\', '/') } catch { return null }
  file = file.replace(/^(?:\.\/)+/, '')
  if (!file || /^(?:\/|[\w+.-]+:)/.test(file)) return null

  const origin = BOARD_ASSET_PATH.exec(from)
  let root = origin?.[1] ?? dirRel
  const parent = origin?.[2] ?? from
  if (file.startsWith(boardsRoot)) {
    const match = BOARD_ASSET_PATH.exec(file)
    if (!match || file.split('/').includes('..') || (match[1] !== root && key !== 'cells')) return null
    root = match[1]
    file = match[2]
  } else if (parent && !(parent.endsWith('.json') && /^(?:source|preview)\//.test(file))) {
    file = path.posix.join(path.posix.dirname(parent), file)
  } else if (!/^(?:source|preview)\//.test(file)) {
    if (path.posix.normalize(file).startsWith('../')) return null
    const preview = key === 'preview' || key === 'png' || (key === 'artboardFiles' && /\.(?:png|jpe?g|webp|gif)$/i.test(file))
    file = (preview ? 'preview/' : 'source/') + file
  }
  file = path.posix.normalize(file)
  if (!/^(?:source|preview)\/.+/.test(file)) return null
  return root === dirRel ? file : `${root}/${file}`
}

function canvasSlice(data, owns) {
  const boards = Object.fromEntries(Object.entries(data.boards).filter(([name]) => owns(name)))
  const order = Array.isArray(data.order) ? data.order.filter((name) => Object.hasOwn(boards, name)) : []
  return { boards, order }
}

export function collectArtboardBlobs({ boardName, manifest, dirRel, blobs, readText }) {
  const files = new Map()
  const add = (ref, from = '', key = '') => {
    const file = localBoardPath(ref, dirRel, from, key)
    if (file && !files.has(file)) {
      const oid = blobs.get(file)
      if (oid) files.set(file, oid)
    }
    return file
  }
  const mappings = new Map()
  for (const item of Array.isArray(manifest.artboardFiles) ? manifest.artboardFiles : []) {
    const source = item?.source ?? item?.dcHtml
    if (typeof item?.name === 'string' && typeof source === 'string') mappings.set(item.name, source)
  }
  const referencesAt = (from) => {
    const external = BOARD_ASSET_PATH.exec(from)?.[1]
    const prefix = external ? `${external}/` : ''
    const addSource = (id) => (external
      ? add(`${prefix}source/${sourceName(id)}`, from)
      : add(mappings.get(id) ?? sourceName(id)))
    const addArtboard = (id) => {
      if (typeof id !== 'string' || !id || (!external && mappings.has(id))) return
      addSource(id)
      for (const ext of ['html', 'png', 'webp', 'jpg', 'svg']) add(`${prefix}preview/${id}.${ext}`, external ? from : '')
    }
    return { addSource, addArtboard }
  }

  const { addSource, addArtboard } = referencesAt('')
  let explicitSource = false
  jsonReferences(normalizeBoard(manifest), (ref, key) => {
    const file = add(ref, '', key)
    if (file?.startsWith('source/') && /\.(?:html?|svg|json)$/i.test(file)) explicitSource = true
    if (key === 'cells' && file?.startsWith(boardsRoot)) {
      add(path.posix.join(path.posix.dirname(file), 'canvas.json'), '', key)
    }
  }, addArtboard, addSource)
  for (const [, ref] of String(manifest.approval?.canvas ?? '').matchAll(/(?:^|[\s（：，；、])((?:source|preview)\/[\w./-]+\.\w+)/g)) add(ref)
  if (!manifest.manifestOnly) {
    if (!explicitSource) addSource(boardName)
    add(`preview/${boardName}.html`)
    add(`preview/${boardName}-dark.html`)
    if (Array.isArray(manifest.artboards) && manifest.artboards.length) add('source/canvas.json')
  }

  const roots = new Set(files.keys())
  const previews = new Set([...roots].filter((file) => /^preview\/.+\.html?$/i.test(file)))
  for (const file of previews) {
    markupReferences(readText(file), (ref) => add(ref, file), addSource, (id) => {
      const source = addSource(id)
      if (files.has(source)) {
        roots.add(source)
        add('source/canvas.json')
      }
    })
  }
  const declared = new Set(mappings.keys())
  for (const name of Array.isArray(manifest.artboards) ? manifest.artboards : []) {
    if (typeof name === 'string') declared.add(name)
  }
  for (const name of [...declared]) declared.add(sourceName(name))
  for (const file of files.keys()) {
    if (previews.has(file) || !BOARD_TEXT_ASSET.test(file)) continue
    const text = readText(file)
    const relative = (ref, key) => add(ref, file, key)
    const refs = referencesAt(file)
    if (/\.json$/i.test(file)) {
      let data
      try { data = JSON.parse(text) } catch { continue }
      if (data?.boards && !Array.isArray(data.boards) && typeof data.boards === 'object') {
        data = canvasSlice(data, (name) => (!file.startsWith(boardsRoot) && declared.has(name))
          || roots.has(localBoardPath(name, dirRel, file))
          || roots.has(localBoardPath(sourceName(name), dirRel, file)))
        files.set(file, sha256Of(data))
      }
      jsonReferences(data, relative, refs.addArtboard, refs.addSource)
    } else if (/\.css$/i.test(file)) cssReferences(text, relative)
    else markupReferences(text, relative, refs.addSource)
  }
  return Object.fromEntries(files)
}

const withoutElements = (board) => Object.fromEntries(Object.entries(board ?? {}).filter(([key]) => key !== 'elements' && key !== '__artboardBlobs'))
const sameContent = (a, b) => canonicalJson(a) === canonicalJson(b)

/** 一张板在 PR 里的合同差异（整份对比）。 */
export function boardApprovalSubject(name, baseManifest, headManifest) {
  let base = normalizeBoard(baseManifest ?? null)
  const head = normalizeBoard(headManifest ?? null)
  if (base && head && stageProgressAllowed(base.stage, head.stage)) base = { ...base, stage: head.stage }
  const baseElements = new Map((base?.elements ?? []).map((element) => [element?.id, element]))
  const headElements = new Map((head?.elements ?? []).map((element) => [element?.id, element]))
  const added = [...headElements.keys()].filter((id) => !baseElements.has(id))
  const removed = [...baseElements.keys()].filter((id) => !headElements.has(id))
  const changed = [...headElements.keys()].filter((id) => baseElements.has(id) && !sameContent(baseElements.get(id), headElements.get(id)))
  const baseLevel = withoutElements(base)
  const headLevel = withoutElements(head)
  const boardLevel = !sameContent(baseLevel, headLevel)
  const artboardChanged = !sameContent(base?.__artboardBlobs ?? null, head?.__artboardBlobs ?? null)
  const needsApproval = !sameContent(base, head)
  return {
    needsApproval,
    added,
    removed,
    changed,
    boardLevel,
    artboardChanged,
    isNewBoard: !base && !!head,
    isRemovedBoard: !!base && !head,
    changedIds: [...added, ...removed, ...changed],
    fingerprint: sha256Of({ board: name, content: head, removed: !head }),
  }
}

export function describeBoardDiff(subject) {
  const parts = []
  if (subject.isNewBoard) parts.push('是 PR 新增的板')
  else if (subject.isRemovedBoard) parts.push('被 PR 整张删掉')
  else {
    if (subject.added.length) parts.push(`新增了元素（${subject.added.join('、')}）`)
    if (subject.changed.length) parts.push(`改了合同的元素（${subject.changed.join('、')}）`)
    if (subject.removed.length) parts.push(`删了元素（${subject.removed.join('、')}）`)
    if (subject.boardLevel) parts.push('改了板级字段（functionCensus / 设计来源 / stage 等）')
    if (subject.artboardChanged) parts.push('改了拍板源图或预览')
  }
  return parts.join('；')
}

// ── 2. 性能场景政策（tests/perf/scenarios/*.json）──────────────────────────────────────────────────────────────
// 除白名单（描述字段 + baseline 的机器 / 日期 / 提交）外，任何改动 / 新增 / 删除均算政策变更，统一并入非作者「通过 + 提交号」。

export const DESCRIPTIVE_KEYS = Object.freeze(['feature', 'scale', 'group'])
export const BASELINE_PROGRESS_KEYS = Object.freeze(['machine', 'date', 'commit'])

export function scenarioPolicy(scenario) {
  const policy = {}
  for (const [key, value] of Object.entries(scenario ?? {})) {
    if (DESCRIPTIVE_KEYS.includes(key)) continue
    if (key === 'baseline' && value && typeof value === 'object') {
      policy.baseline = Object.fromEntries(Object.entries(value).filter(([field]) => !BASELINE_PROGRESS_KEYS.includes(field)))
    } else {
      policy[key] = value
    }
  }
  return policy
}

export const scenarioPolicyHash = (scenario) => sha256Of({ id: scenario?.id, policy: scenarioPolicy(scenario) })
export const scenarioRemovedHash = (id) => sha256Of({ id, removed: true })

export function perfScenarioPolicyChanges(scenarios) {
  const changes = []
  if (!scenarios) return changes
  for (const problem of scenarios.problems ?? []) {
    changes.push({ id: '(parse)', kind: 'invalid', detail: String(problem) })
  }
  const baseById = scenarios.baseById ?? new Map()
  const headById = scenarios.headById ?? new Map()
  for (const id of [...(scenarios.removedIds ?? [])].sort()) {
    changes.push({ id, kind: 'removed', detail: `性能场景「${id}」被 PR 删掉（撤掉预算约束）` })
  }
  for (const id of [...headById.keys()].sort()) {
    const head = headById.get(id)
    const base = baseById.get(id)
    if (!base) {
      changes.push({ id, kind: 'added', detail: `性能场景「${id}」为 PR 新增，预算与政策需确认` })
      continue
    }
    if (scenarioPolicyHash(base) !== scenarioPolicyHash(head)) {
      changes.push({ id, kind: 'changed', detail: `性能场景「${id}」的政策字段（预算 / 基线数字 / 欠账 / 量具等）有改动` })
    }
  }
  return changes
}

// ── 3. ESLint 批量抑制冻结数（eslint-suppressions.json）────────────────────────────────────────────────────────

export function suppressionTotals(suppressions) {
  const totals = {}
  for (const rules of Object.values(suppressions ?? {})) {
    for (const [rule, entry] of Object.entries(rules ?? {})) totals[rule] = (totals[rule] ?? 0) + (entry?.count ?? 0)
  }
  return totals
}

export function suppressionTotalCount(suppressions) {
  return Object.values(suppressionTotals(suppressions)).reduce((sum, count) => sum + count, 0)
}

export function suppressionApprovalSubject(baseSuppressions, headSuppressions) {
  const baseTotals = suppressionTotals(baseSuppressions)
  const grownEntries = []
  for (const [file, rules] of Object.entries(headSuppressions ?? {})) {
    for (const [rule, entry] of Object.entries(rules ?? {})) {
      const base = baseSuppressions?.[file]?.[rule]?.count ?? 0
      if ((entry?.count ?? 0) > base) grownEntries.push({ file, rule, base, head: entry.count })
    }
  }
  grownEntries.sort((a, b) => a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule))
  const headTotals = suppressionTotals(headSuppressions)
  const grownRules = [...new Set(grownEntries.map((entry) => entry.rule))].sort()
    .map((rule) => ({ rule, base: baseTotals[rule] ?? 0, head: headTotals[rule] ?? 0 }))
  const baseTotal = suppressionTotalCount(baseSuppressions)
  const headTotal = suppressionTotalCount(headSuppressions)
  return {
    needsApproval: grownEntries.length > 0 || headTotal > baseTotal,
    baseTotal,
    headTotal,
    grownRules,
    grownEntries,
    fingerprint: sha256Of({ subject: SUPPRESSIONS_FILE, grown: grownEntries }),
  }
}

export function describeSuppressionGrowth(subject) {
  const entries = subject.grownEntries.map(({ file, rule, base, head }) => `${file} ${rule} ${base}→${head}`)
  const files = new Set(subject.grownEntries.map((entry) => entry.file)).size
  return `冻结数涨了 ${entries.length} 处（文件 × 规则，涉及 ${files} 个文件）：${entries.slice(0, 4).join('、')}${entries.length > 4 ? ' …' : ''}`
}

// ── 4. 机器产出白名单（docs/engineering/generated-allowlist.json）─────────────────────────────────────────────

export function allowlistApprovalSubject(baseAllowlist, headAllowlist) {
  const baseGlobs = new Set(Array.isArray(baseAllowlist) ? baseAllowlist.map((entry) => String(entry?.glob ?? '').trim()).filter(Boolean) : [])
  const addedGlobs = [...new Set((Array.isArray(headAllowlist) ? headAllowlist : [])
    .map((entry) => String(entry?.glob ?? '').trim())
    .filter((glob) => glob && !baseGlobs.has(glob)))].sort()
  return {
    needsApproval: addedGlobs.length > 0,
    addedGlobs,
    fingerprint: sha256Of({ subject: GENERATED_ALLOWLIST_PATH, added: addedGlobs }),
  }
}

export function resolveEffectiveAllowlist({ files = [], baseAllowlist = undefined, headAllowlist = undefined, fallbackAllowlist = [], approved = false } = {}) {
  const touched = files.some((file) => String(file?.path ?? '').replaceAll('\\', '/') === GENERATED_ALLOWLIST_PATH)
  const base = baseAllowlist ?? (touched ? [] : fallbackAllowlist)
  if (!touched && headAllowlist === undefined) return { allowlist: base, headAllowlist: undefined, unapprovedGlobs: [] }
  if (!Array.isArray(headAllowlist)) return { allowlist: base, headAllowlist, unapprovedGlobs: [] }
  const subject = allowlistApprovalSubject(base, headAllowlist)
  const effectiveApproved = !subject.needsApproval || approved === true
  return {
    allowlist: effectiveApproved ? headAllowlist : base,
    headAllowlist,
    unapprovedGlobs: effectiveApproved ? [] : subject.addedGlobs,
  }
}

// ── 5. 样张合同变更检测 & 统一云端治理棘轮检测（均并入 PR Body 同一套「非作者通过 + 提交号」判据）─────────────────

const resolveMaybeFn = (value) => (typeof value === 'function' ? value() : value)

/**
 * 样张合同变更检测（docs/design/boards/**，2026-10-22 用户拍板）：
 * 仅推进实现进度（元素 status/assertions/owner 或 explored|approved → built）零人工放行；
 * 任何合同差异只走 PR 正文非作者「通过 + 提交号」这一处手续，不再重复挂治理棘轮。
 */
export function detectBoardContractChanges({
  files = [],
  boards = undefined,
  baseBoards = undefined,
} = {}) {
  const normFiles = files.map((file) => String(typeof file === 'string' ? file : file?.path ?? '').replaceAll('\\', '/'))
  const hits = []
  const lines = []
  const addHit = (detail) => {
    hits.push({ category: 'board-contract', label: '样张合同', detail })
    lines.push(`· 样张合同变更：${detail}`)
  }

  const touchesBoards = normFiles.some((p) => p.startsWith('docs/design/boards/'))
  if (touchesBoards || boards !== undefined || baseBoards !== undefined) {
    const head = resolveMaybeFn(boards)
    const base = resolveMaybeFn(baseBoards)
    if (!head || !base) {
      addHit('取不到 PR head 或 base 上的拍板清单（fail-closed）')
    } else {
      for (const name of [...new Set([...Object.keys(base), ...Object.keys(head)])].sort()) {
        const subject = boardApprovalSubject(name, base[name] ?? null, head[name] ?? null)
        if (subject.needsApproval) {
          addHit(`拍板图 ${name} ${describeBoardDiff(subject)}`)
        }
      }
    }
  }

  return {
    hit: hits.length > 0,
    labels: hits.length > 0 ? ['样张合同'] : [],
    hits,
    lines,
  }
}

export function detectGovernanceRatchets({
  files = [],
  selfWritten = undefined,
  scenarios = undefined,
  suppressions = undefined,
  baseSuppressions = undefined,
  baseAllowlist = undefined,
  headAllowlist = undefined,
} = {}) {
  const normFiles = files.map((file) => String(typeof file === 'string' ? file : file?.path ?? '').replaceAll('\\', '/'))
  const hits = []
  const labels = []
  const lines = []
  const addHit = (category, label, detail) => {
    if (!labels.includes(label)) labels.push(label)
    hits.push({ category, label, detail })
    lines.push(`· 治理棘轮命中（${label}）：${detail}`)
  }

  // (1) 性能场景政策变更（tests/perf/scenarios/*.json）
  const touchesPerfScenarios = normFiles.some((p) => /^tests\/perf\/scenarios\/[^/]+\.json$/i.test(p))
  if (touchesPerfScenarios || (scenarios !== undefined && scenarios !== null)) {
    const resolvedScenarios = resolveMaybeFn(scenarios)
    if (!resolvedScenarios) {
      addHit('perf-policy', '性能场景政策', '取不到性能场景基线或 PR 头内容（fail-closed）')
    } else {
      for (const change of perfScenarioPolicyChanges(resolvedScenarios)) {
        addHit('perf-policy', '性能场景政策', change.detail)
      }
    }
  }

  // (2) ESLint 批量抑制上涨（eslint-suppressions.json）
  const touchesSuppressions = normFiles.includes(SUPPRESSIONS_FILE)
  if (touchesSuppressions || suppressions !== undefined || baseSuppressions !== undefined) {
    const head = resolveMaybeFn(suppressions)
    const base = resolveMaybeFn(baseSuppressions)
    if (!head || !base) {
      addHit('eslint-suppressions', 'ESLint 抑制冻结上涨', `取不到 PR head 或 base 上的 ${SUPPRESSIONS_FILE}（fail-closed）`)
    } else {
      const subject = suppressionApprovalSubject(base, head)
      if (subject.needsApproval) {
        addHit('eslint-suppressions', 'ESLint 抑制冻结上涨', `${SUPPRESSIONS_FILE} ${describeSuppressionGrowth(subject)}`)
      }
    }
  }

  // (3) 机器产出白名单放宽（docs/engineering/generated-allowlist.json）
  const touchesAllowlist = normFiles.includes(GENERATED_ALLOWLIST_PATH)
  if ((touchesAllowlist || headAllowlist !== undefined) && Array.isArray(headAllowlist)) {
    const subject = allowlistApprovalSubject(baseAllowlist ?? [], headAllowlist)
    if (subject.needsApproval) {
      addHit('generated-allowlist', '机器产出白名单放宽', `${GENERATED_ALLOWLIST_PATH} 新增白名单规则（${subject.addedGlobs.join('、')}）`)
    }
  }

  if (normFiles.includes(SELF_WRITTEN_FILE)) {
    const expansion = selfWrittenExpansion(resolveMaybeFn(selfWritten))
    if (expansion === undefined) addHit('missing-registry', '自写登记', '取不到两端登记，无法核实范围')
    else if (expansion !== null) addHit('self-written', '自写登记新增或扩大', expansion)
  }

  return {
    hit: hits.length > 0,
    labels,
    hits,
    lines,
  }
}
