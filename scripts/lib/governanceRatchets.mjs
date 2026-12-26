// 云端治理棘轮（Board 合同 / self-written 容量上限 / ESLint 抑制冻结 / 机器产出白名单）的纯函数判据。
// 零 npm 依赖（仅 node 内置模块 + self-written-lib.mjs），供 PR Body 工作流 / check-pr-judgement / check-self-written / lint:changed 共用。
// 不再使用本机 approvals.jsonl：任何命中治理棘轮的 PR，与碰底线四样共用同一套云端 PR Body「非作者通过 + 提交号」规则。
import crypto from 'node:crypto'
import path from 'node:path'

import { SELF_WRITTEN_LOC_FILE, hasSource } from '../self-written-lib.mjs'

export { SELF_WRITTEN_LOC_FILE }
export const SUPPRESSIONS_FILE = 'eslint-suppressions.json'
export const GENERATED_ALLOWLIST_PATH = 'docs/engineering/generated-allowlist.json'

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

// ── 1. 拍板清单（docs/design/boards/**）合同差异 ─────────────────────────────────────────────────────────────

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

// ── 2. 自写非领域生产源码容量上限（scripts/self-written-loc-baseline.json）────────────────────────────────────

export function parseLocBaseline(raw) {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('容量基线必须是 JSON 对象')
  }
  const { maxLoc } = parsed
  if (!Number.isSafeInteger(maxLoc) || maxLoc < 0) {
    throw new Error('maxLoc 必须是非负整数')
  }
  const rawIncreases = parsed.increases === undefined ? [] : parsed.increases
  if (!Array.isArray(rawIncreases)) {
    throw new Error('increases 必须是数组')
  }
  const seenIds = new Set()
  const increases = rawIncreases.map((entry, index) => {
    const label = `increases[${index}]`
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`${label} 必须是对象`)
    }
    if (typeof entry.id !== 'string' || !entry.id.trim()) {
      throw new Error(`${label} 缺 id`)
    }
    if (seenIds.has(entry.id)) {
      throw new Error(`${label} id 重复：${entry.id}`)
    }
    seenIds.add(entry.id)
    if (typeof entry.capability !== 'string' || !entry.capability.trim()) {
      throw new Error(`increases[${entry.id}] 缺 capability`)
    }
    if (!Number.isSafeInteger(entry.lines) || entry.lines <= 0) {
      throw new Error(`increases[${entry.id}] 的 lines 必须是正整数`)
    }
    if (!Array.isArray(entry.alternativesChecked) || entry.alternativesChecked.length === 0) {
      throw new Error(`increases[${entry.id}] 的 alternativesChecked 至少一条`)
    }
    for (const alt of entry.alternativesChecked) {
      if (typeof alt?.name !== 'string' || !alt.name.trim()) {
        throw new Error(`increases[${entry.id}] 的 alternativesChecked 条目缺 name`)
      }
      if (!hasSource(alt.source)) {
        throw new Error(`increases[${entry.id}] 的现成方案「${alt.name}」没有出处（URL、file:line 或仓库路径）`)
      }
    }
    if (typeof entry.whyNotIntegrated !== 'string' || !entry.whyNotIntegrated.trim()) {
      throw new Error(`increases[${entry.id}] 缺 whyNotIntegrated`)
    }
    return {
      id: entry.id,
      capability: entry.capability,
      lines: entry.lines,
      alternativesChecked: entry.alternativesChecked.map((alt) => ({ name: alt.name, source: alt.source })),
      whyNotIntegrated: entry.whyNotIntegrated,
    }
  })
  return { maxLoc, increases }
}

export function selfWrittenLocApprovalSubject(baseBaseline, headBaseline) {
  const baseIds = new Set((baseBaseline?.increases ?? []).map((entry) => entry.id))
  const addedIncreases = (headBaseline?.increases ?? [])
    .filter((entry) => !baseIds.has(entry.id))
    .sort((a, b) => a.id.localeCompare(b.id))
  const baseMaxLoc = baseBaseline?.maxLoc ?? 0
  const headMaxLoc = headBaseline?.maxLoc ?? 0
  const delta = headMaxLoc - baseMaxLoc
  const ledgerLines = addedIncreases.reduce((sum, entry) => sum + entry.lines, 0)
  return {
    needsApproval: delta > 0,
    baseMaxLoc,
    headMaxLoc,
    delta,
    addedIncreases,
    ledgerLines,
    fingerprint: sha256Of({ subject: SELF_WRITTEN_LOC_FILE, baseMaxLoc, headMaxLoc, addedIncreases }),
  }
}

export function describeSelfWrittenLocIncrease(subject) {
  const ids = subject.addedIncreases.map((entry) => `${entry.id}(+${entry.lines})`).join('、')
  return `maxLoc ${subject.baseMaxLoc}→${subject.headMaxLoc}（+${subject.delta} 行，台账 ${ids || '无'}，合计 +${subject.ledgerLines} 行）`
}

/**
 * 自写源码容量上限变更的台账完整性校验（check-self-written 用）：
 *   · 历史 increases 条目只许追加、不许删除或改写；
 *   · maxLoc 下调或不变：直接放行；
 *   · maxLoc 上调：必须追加有效 increases 台账且满足 delta ≤ ledgerLines ≤ actualIncrease；
 *     审批放行不再查本机 approvals.jsonl，统一由云端 PR Body 检查核对非作者「通过 + 提交号」。
 */
export function evaluateSelfWrittenCapacityIncrease({ baseBaseline, headBaseline, baseLoc = null, headLoc = null } = {}) {
  if (!baseBaseline) return { ok: true, state: 'first', needsApproval: false, lines: [] }
  const headById = new Map((headBaseline.increases ?? []).map((entry) => [entry.id, entry]))
  for (const prev of baseBaseline.increases ?? []) {
    const next = headById.get(prev.id)
    if (!next) {
      return { ok: false, state: 'invalid', needsApproval: false, lines: [`${SELF_WRITTEN_LOC_FILE} 删除了历史 increases 台账条目 ${prev.id}（台账只许追加）`] }
    }
    if (canonicalJson(prev) !== canonicalJson(next)) {
      return { ok: false, state: 'invalid', needsApproval: false, lines: [`${SELF_WRITTEN_LOC_FILE} 改写了历史 increases 台账条目 ${prev.id}（台账只许追加）`] }
    }
  }
  const subject = selfWrittenLocApprovalSubject(baseBaseline, headBaseline)
  if (!subject.needsApproval) {
    return { ok: true, state: 'ok', needsApproval: false, delta: subject.delta, lines: [] }
  }
  if (subject.addedIncreases.length === 0) {
    return {
      ok: false,
      state: 'raised',
      needsApproval: true,
      delta: subject.delta,
      lines: [`${SELF_WRITTEN_LOC_FILE} 的 maxLoc 从 ${subject.baseMaxLoc} 调大到 ${subject.headMaxLoc}，只许往下调；确需上调必须同时在 increases 追加台账（id / capability / lines / alternativesChecked / whyNotIntegrated）并在 PR 正文附非作者「通过 + 提交号」`],
    }
  }
  if (!Number.isSafeInteger(baseLoc) || !Number.isSafeInteger(headLoc)) {
    return {
      ok: false,
      state: 'invalid',
      needsApproval: true,
      delta: subject.delta,
      lines: [`${SELF_WRITTEN_LOC_FILE} 的 maxLoc 从 ${subject.baseMaxLoc} 调大到 ${subject.headMaxLoc}，但无法计算实际行数增量（baseLoc/headLoc 缺失）`],
    }
  }
  const actualIncrease = Math.max(0, headLoc - baseLoc)
  if (subject.ledgerLines > actualIncrease) {
    return {
      ok: false,
      state: 'raised',
      needsApproval: true,
      delta: subject.delta,
      ledgerLines: subject.ledgerLines,
      actualIncrease,
      lines: [`${SELF_WRITTEN_LOC_FILE} 的 increases 台账申报新增 ${subject.ledgerLines} 行，超过实际测量增量 ${actualIncrease} 行（${baseLoc} → ${headLoc}），禁止虚报余量`],
    }
  }
  if (subject.delta > subject.ledgerLines) {
    return {
      ok: false,
      state: 'raised',
      needsApproval: true,
      delta: subject.delta,
      ledgerLines: subject.ledgerLines,
      actualIncrease,
      lines: [`${SELF_WRITTEN_LOC_FILE} 的 maxLoc 上调 ${subject.delta} 行（${subject.baseMaxLoc} → ${subject.headMaxLoc}），超过 increases 台账申报的 ${subject.ledgerLines} 行，请补齐台账或下调 maxLoc`],
    }
  }
  return {
    ok: true,
    state: 'cloud-review-required',
    needsApproval: true,
    delta: subject.delta,
    ledgerLines: subject.ledgerLines,
    actualIncrease,
    lines: [`⚠ ${SELF_WRITTEN_LOC_FILE}：${describeSelfWrittenLocIncrease(subject)}，实测 +${actualIncrease} 行——需在 PR 正文附非作者「通过 + 提交号」（由云端 PR Body 检查核验放行）`],
  }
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

// ── 5. 统一云端治理棘轮检测（并入 PR Body 同一套「非作者通过 + 提交号」判据）───────────────────────────────────

const resolveMaybeFn = (value) => (typeof value === 'function' ? value() : value)

export function detectGovernanceRatchets({
  files = [],
  boards = undefined,
  baseBoards = undefined,
  suppressions = undefined,
  baseSuppressions = undefined,
  locBaseline = undefined,
  baseLocBaseline = undefined,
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

  // (1) 拍板清单合同（docs/design/boards/**）
  const touchesBoards = normFiles.some((p) => p.startsWith('docs/design/boards/'))
  if (touchesBoards || boards !== undefined || baseBoards !== undefined) {
    const head = resolveMaybeFn(boards)
    const base = resolveMaybeFn(baseBoards)
    if (!head || !base) {
      if (touchesBoards || boards !== undefined || baseBoards !== undefined) {
        addHit('board-contract', '拍板清单合同', '取不到 PR head 或 base 上的拍板清单（fail-closed）')
      }
    } else {
      for (const name of [...new Set([...Object.keys(base), ...Object.keys(head)])].sort()) {
        const subject = boardApprovalSubject(name, base[name] ?? null, head[name] ?? null)
        if (subject.needsApproval) {
          addHit('board-contract', '拍板清单合同', `拍板图 ${name} ${describeBoardDiff(subject)}`)
        }
      }
    }
  }

  // (2) 自写源码容量上限上调（scripts/self-written-loc-baseline.json）
  const touchesLoc = normFiles.includes(SELF_WRITTEN_LOC_FILE)
  if (touchesLoc || locBaseline !== undefined || baseLocBaseline !== undefined) {
    const headRaw = resolveMaybeFn(locBaseline)
    const baseRaw = resolveMaybeFn(baseLocBaseline)
    if (headRaw === 'invalid' || baseRaw === 'invalid' || !headRaw || !baseRaw) {
      if (touchesLoc || locBaseline !== undefined || baseLocBaseline !== undefined) {
        addHit('self-written-loc', '自写代码容量上限', `${SELF_WRITTEN_LOC_FILE} 基线缺失或解析失败（fail-closed）`)
      }
    } else {
      const headMax = Number(headRaw.maxLoc)
      const baseMax = Number(baseRaw.maxLoc)
      if (!Number.isSafeInteger(headMax) || !Number.isSafeInteger(baseMax)) {
        addHit('self-written-loc', '自写代码容量上限', `${SELF_WRITTEN_LOC_FILE} 的 maxLoc 非法（fail-closed）`)
      } else if (headMax > baseMax) {
        addHit('self-written-loc', '自写代码容量上限', `${SELF_WRITTEN_LOC_FILE} maxLoc ${baseMax}→${headMax}（+${headMax - baseMax} 行）`)
      }
    }
  }

  // (3) ESLint 批量抑制上涨（eslint-suppressions.json）
  const touchesSuppressions = normFiles.includes(SUPPRESSIONS_FILE)
  if (touchesSuppressions || suppressions !== undefined || baseSuppressions !== undefined) {
    const head = resolveMaybeFn(suppressions)
    const base = resolveMaybeFn(baseSuppressions)
    if (!head || !base) {
      if (touchesSuppressions || suppressions !== undefined || baseSuppressions !== undefined) {
        addHit('eslint-suppressions', 'ESLint 抑制冻结上涨', `取不到 PR head 或 base 上的 ${SUPPRESSIONS_FILE}（fail-closed）`)
      }
    } else {
      const subject = suppressionApprovalSubject(base, head)
      if (subject.needsApproval) {
        addHit('eslint-suppressions', 'ESLint 抑制冻结上涨', `${SUPPRESSIONS_FILE} ${describeSuppressionGrowth(subject)}`)
      }
    }
  }

  // (4) 机器产出白名单放宽（docs/engineering/generated-allowlist.json）
  const touchesAllowlist = normFiles.includes(GENERATED_ALLOWLIST_PATH)
  if ((touchesAllowlist || headAllowlist !== undefined) && Array.isArray(headAllowlist)) {
    const subject = allowlistApprovalSubject(baseAllowlist ?? [], headAllowlist)
    if (subject.needsApproval) {
      addHit('generated-allowlist', '机器产出白名单放宽', `${GENERATED_ALLOWLIST_PATH} 新增白名单规则（${subject.addedGlobs.join('、')}）`)
    }
  }

  return {
    hit: hits.length > 0,
    labels,
    hits,
    lines,
  }
}
