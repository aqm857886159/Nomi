// 协调确认记录（2026-10-21，V-gates 复验 B1 / B4）：合同类数据（性能预算政策、拍板清单）不能由 PR 自己批准。
// 批准身份只能来自 base（main）上已有的内容，或协调在本机留下的确认记录——一个本机 JSONL 文件，路径取环境变量 NOMI_COORD_APPROVALS，不写死、不进仓库。
// 每条记录：{ pr, kind: 'board' | 'perf-policy' | 'eslint-suppressions', name, sha256, at, note }；sha256 是 PR head 上被批准内容的哈希，
// 批准之后内容又改了，哈希就对不上，重新判红。记录用 scripts/coord-approve.mjs 写（只给协调用）。
// CI 读不到本机文件：同一批检测只打「待协调确认」警告；merge-preflight（协调本机）没有匹配记录就红。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { SELF_WRITTEN_LOC_FILE, hasSource } from '../self-written-lib.mjs'

export const APPROVAL_ENV = 'NOMI_COORD_APPROVALS'
export const APPROVAL_KINDS = Object.freeze(['board', 'perf-policy', 'eslint-suppressions', 'generated-allowlist', 'self-written-loc-increase'])

/** 键排序的规范化 JSON：同一份内容永远同一个哈希。 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}
export const sha256Of = (value) => crypto.createHash('sha256').update(typeof value === 'string' ? value : canonicalJson(value)).digest('hex')

// ── 合同文件的批准范围：默认全拦（2026-10-22 用户拍板方案 A，V-gates 第 2 轮 R2-B1 / R2-B2 后）──────────────────────
// 旧做法是「默认放行」：由 PR 自报的认领集合 + 一份我们列出来的要保护的字段 / 元素决定，没列到的就漏（删除、板级字段、没被认领的新元素），补不完。
// 现在反过来：合同文件（板文件、场景文件）按 base 与 head 的**整份规范化内容**对比；先剥掉白名单里允许 PR 自改的字段，
// 剩下的任何差异（新增、删除、板级字段、以后新加的任何字段）都要协调确认，哈希绑定整份规范化后的内容。
// 要确认的集合由真实 diff 构造，不看 PR 认领了什么（认领只用来关联实现验收）。

/** 板的白名单：元素的实现进度字段，实现线推进时合理会改。其余（含板级字段 functionCensus / 设计来源 / stage、元素的用户原话）全算合同。 */
export const BOARD_PROGRESS_FIELDS = Object.freeze(['status', 'assertions', 'owner'])

/**
 * 板级 stage 只放行一种前进（协调 2026-10-22 定）：base 是「已拍板」阶段、head 是 built——和元素的 status 一样属于实现进度，不用确认。
 * 「已拍板」阶段 = approved，以及仓库现行词表里的 explored（check-board-parity 的 BOARD_STAGES 只有 explored / built，explored 的板都带 approvedOn，即已拍板、待实现）。
 * 其余任何 stage 变化都要确认，尤其是改成 approved（代表用户拍板，只能来自确认记录）、built 退回前面。
 */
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

// 画板名和文件路径分开解析。JSON 里的 HTML 与独立 HTML 一样，导入源文件不认领同名预览。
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
const sourceName = (id) => path.posix.extname(id) ? id : id + '.dc.html'

function localBoardPath(ref, dirRel, from, key) {
  let file = ref.trim().split(/[?#]/, 1)[0]
  try { file = decodeURIComponent(file).replaceAll('\\', '/') } catch { return null }
  file = file.replace(/^(?:\.\/)+/, '')
  if (!file || /^(?:\/|[\w+.-]+:)/.test(file)) return null

  // cells 可显式指向另一组归档。相对链接仍限制在各自的归档根内，不能用 ../ 切换目录。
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
  return root === dirRel ? file : root + '/' + file
}

// 布局属于直接认领方。导入其他板作背景只依赖其源码，不继承它的坐标、标题或相对顺序。
function canvasSlice(data, owns) {
  const boards = Object.fromEntries(Object.entries(data.boards).filter(([name]) => owns(name)))
  const order = Array.isArray(data.order) ? data.order.filter((name) => Object.hasOwn(boards, name)) : []
  return { boards, order }
}

export function collectArtboardBlobs({ boardName, manifest, dirRel, blobs, readText }) {
  // Map 同时是取证结果和待查队列，环只走一次。引用目标删除后从集合消失，补回时重新加入。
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
    const prefix = external ? external + '/' : ''
    const addSource = (id) => external
      ? add(prefix + 'source/' + sourceName(id), from)
      : add(mappings.get(id) ?? sourceName(id))
    const addArtboard = (id) => {
      if (typeof id !== 'string' || !id || (!external && mappings.has(id))) return
      addSource(id)
      for (const ext of ['html', 'png', 'webp', 'jpg', 'svg']) add(prefix + 'preview/' + id + '.' + ext, external ? from : '')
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
  // 旧清单 approval.canvas 里的本地文件链接（含 JPG）。不从 sourceBoundary 或拼页样式猜归属。
  for (const [, ref] of String(manifest.approval?.canvas ?? '').matchAll(/(?:^|[\s（：，；、])((?:source|preview)\/[\w./-]+\.\w+)/g)) add(ref)
  if (!manifest.manifestOnly) {
    if (!explicitSource) addSource(boardName)
    add('preview/' + boardName + '.html')
    add('preview/' + boardName + '-dark.html')
    if (Array.isArray(manifest.artboards) && manifest.artboards.length) add('source/canvas.json')
  }

  // 先读直接认领的拼页。格子声明布局，dc-import 只引入依赖，不能让索引与预览的读取顺序改变结果。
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
  // 改名或未存档的画板也有布局，不能依赖同名实体文件是否存在。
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
      try { data = JSON.parse(text) } catch { continue } // 解析失败仍比较整个文件，不能静默漏掉改动。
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

/**
 * 一张板在 PR 里的合同差异（整份对比）。baseManifest / headManifest 任一为 null/undefined = 那一边没有这张板。
 * 返回 { needsApproval, added, removed, changed, boardLevel, artboardChanged, isNewBoard, isRemovedBoard, fingerprint }：
 *   added / removed / changed = 新增 / 删除 / 合同变了的元素 id；boardLevel = 除 elements 外的板级字段变了；
 *   artboardChanged = 本板引用的源图、预览或本地依赖变了；
 *   fingerprint = 整份规范化后的 head 内容的哈希（删板时是「删除」标记的哈希），批准记录的 sha256 就是它；内容再变一个字，哈希就对不上。
 */
export function boardApprovalSubject(name, baseManifest, headManifest) {
  let base = normalizeBoard(baseManifest ?? null)
  const head = normalizeBoard(headManifest ?? null)
  // 唯一放行的 stage 前进（已拍板 → built）按实现进度处理：比较时把 base 的 stage 对齐到 head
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
    // 兼容旧字段：所有有差异的元素 id（新增 + 删除 + 改动）
    changedIds: [...added, ...removed, ...changed],
    fingerprint: sha256Of({ board: name, content: head, removed: !head }),
  }
}

/** 人话描述一张板的差异（确认提示用）。 */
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

// ── ESLint 批量抑制（eslint-suppressions.json）的冻结数上涨：2026-10-22 协调定，同 board / perf ─────────────────────
// 冻结数只许减少；涨了（新开规则 / 扩大覆盖面把存量冻进来）要协调确认。「涨」按**文件 × 规则**算：任何一个文件里任何一条规则的冻结数
// 比 base 多就要确认——按规则总数算会让「这里修一处、那里新冻一处」总数不变混进来（V-gates-g1 窄核）。改名 / 搬家也要确认，接受。
// 确认绑定的是**上涨的那部分 diff**：每个 (文件, 规则) 冻结数比 base 多的条目。之后再多冻一处，哈希就对不上；只减少不影响。
export const SUPPRESSIONS_FILE = 'eslint-suppressions.json'
export const GENERATED_ALLOWLIST_PATH = 'docs/engineering/generated-allowlist.json'

// ── 自写非领域生产源码容量上限（scripts/self-written-loc-baseline.json）──
// maxLoc 默认只许往下调；确需上调必须同时具备：
//   1. increases 台账条目（id / capability / lines / alternativesChecked / whyNotIntegrated），且 delta ≤ sum(lines) ≤ actualIncrease；
//   2. 匹配的协调确认记录（kind: 'self-written-loc-increase'，哈希绑定 baseMaxLoc、headMaxLoc 与新增台账条目）。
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

/** 计算 base → head 的 maxLoc 上调确认主题与绑定哈希。 */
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
 * 自写源码容量上限变更的唯一判据（check-self-written、merge-preflight 共用）：
 *   · 历史 increases 条目只许追加、不许删除或改写；
 *   · maxLoc 下调或不变：直接放行（无需台账、无需协调确认）；
 *   · maxLoc 上调：
 *       1. 必须至少新增 1 条有效 increases 台账条目；
 *       2. 台账 lines 合计必须满足 delta ≤ ledgerLines ≤ actualIncrease（禁止虚报余量，也禁止未覆盖上调）；
 *       3. 必须存在哈希匹配的协调确认记录（self-written-loc-increase）；仅 CI 读不到本机文件时打警告放行，merge-preflight 与本机无记录一律判红。
 */
export function evaluateSelfWrittenCapacityIncrease({ baseBaseline, headBaseline, baseLoc = null, headLoc = null, approvals = null } = {}) {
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
  const command = approvalCommand(approvals?.pr, 'self-written-loc-increase')
  if (subject.addedIncreases.length === 0) {
    return {
      ok: false,
      state: 'raised',
      needsApproval: true,
      delta: subject.delta,
      lines: [`${SELF_WRITTEN_LOC_FILE} 的 maxLoc 从 ${subject.baseMaxLoc} 调大到 ${subject.headMaxLoc}，只许往下调；确需上调必须同时在 increases 追加台账（id / capability / lines / alternativesChecked / whyNotIntegrated）并附协调确认记录（${command}）`],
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
  if (approvals?.lookup?.('self-written-loc-increase', SELF_WRITTEN_LOC_FILE, subject.fingerprint) === true) {
    return {
      ok: true,
      state: 'approved',
      needsApproval: true,
      delta: subject.delta,
      ledgerLines: subject.ledgerLines,
      actualIncrease,
      lines: [`✅ ${SELF_WRITTEN_LOC_FILE}：${describeSelfWrittenLocIncrease(subject)}，实测 +${actualIncrease} 行——协调已确认（哈希对上）`],
    }
  }
  if (approvals?.mode === 'ci') {
    return {
      ok: true,
      state: 'pending-approval',
      needsApproval: true,
      delta: subject.delta,
      ledgerLines: subject.ledgerLines,
      actualIncrease,
      lines: [`⚠ ${SELF_WRITTEN_LOC_FILE}：${describeSelfWrittenLocIncrease(subject)}，实测 +${actualIncrease} 行——待协调确认（合并前扫描会核；确认命令 ${command}）`],
    }
  }
  return {
    ok: false,
    state: 'raised',
    needsApproval: true,
    delta: subject.delta,
    ledgerLines: subject.ledgerLines,
    actualIncrease,
    lines: [`${SELF_WRITTEN_LOC_FILE} 的 maxLoc 从 ${subject.baseMaxLoc} 调大到 ${subject.headMaxLoc}（台账已申报 +${subject.ledgerLines} 行 / 实测 +${actualIncrease} 行），但缺少协调确认记录（self-written-loc-increase）${approvals?.unavailable ? `（${approvals.unavailable}）` : ''}。请协调复核后跑 ${command}`],
  }
}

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

export function resolveEffectiveAllowlist({ files = [], baseAllowlist = undefined, headAllowlist = undefined, fallbackAllowlist = [], approvals = null } = {}) {
  const touched = files.some((file) => String(file?.path ?? '').replaceAll('\\', '/') === GENERATED_ALLOWLIST_PATH)
  const base = baseAllowlist ?? (touched ? [] : fallbackAllowlist)
  if (!touched && headAllowlist === undefined) return { allowlist: base, headAllowlist: undefined, unapprovedGlobs: [] }
  if (!Array.isArray(headAllowlist)) return { allowlist: base, headAllowlist, unapprovedGlobs: [] }
  const subject = allowlistApprovalSubject(base, headAllowlist)
  const approved = !subject.needsApproval || approvals?.lookup?.('generated-allowlist', GENERATED_ALLOWLIST_PATH, subject.fingerprint) === true
  return {
    allowlist: approved ? headAllowlist : base,
    headAllowlist,
    unapprovedGlobs: approved ? [] : subject.addedGlobs,
  }
}

/** 每条规则的冻结总数（eslint-suppressions.json 的形状：{ 文件: { 规则: { count } } }）。 */
export function suppressionTotals(suppressions) {
  const totals = {}
  for (const rules of Object.values(suppressions ?? {})) {
    for (const [rule, entry] of Object.entries(rules ?? {})) totals[rule] = (totals[rule] ?? 0) + (entry?.count ?? 0)
  }
  return totals
}

/** base → head 的冻结数上涨。返回 { needsApproval（任一文件 × 规则上涨）, grownRules（规则总数的变化，只用于描述）, grownEntries: [{ file, rule, base, head }], fingerprint }。 */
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
  return {
    needsApproval: grownEntries.length > 0,
    grownRules,
    grownEntries,
    fingerprint: sha256Of({ subject: SUPPRESSIONS_FILE, grown: grownEntries }),
  }
}

/** 人话描述冻结数上涨（确认提示用）。 */
export function describeSuppressionGrowth(subject) {
  const entries = subject.grownEntries.map(({ file, rule, base, head }) => `${file} ${rule} ${base}→${head}`)
  const files = new Set(subject.grownEntries.map((entry) => entry.file)).size
  return `冻结数涨了 ${entries.length} 处（文件 × 规则，涉及 ${files} 个文件）：${entries.slice(0, 4).join('、')}${entries.length > 4 ? ' …' : ''}`
}

// ── 确认记录文件 ──────────────────────────────────────────────────────────────────────────────────────────────
/**
 * 解析唯一协调确认记录路径（消除多处分叉回落）：
 *   1. 优先环境变量 `NOMI_COORD_APPROVALS`；
 *   2. 仅当调用方显式传入 `root` 时，自动探测兄弟目录的单一 `approvals.jsonl`
 *      （`../nomi-coord/nomi-collab/approvals.jsonl`、`../nomi-collab/approvals.jsonl`，以及 worktree 上两级同名兄弟目录）；
 *   3. 不再回落到旧版 `Nomi-service/coord-handoff/approvals.jsonl` 或 `.git/nomi-delivery/coord-approvals.jsonl`，绝不写死用户主目录。
 */
export function resolveApprovalsPath({ env = process.env, root = null, existsSync = fs.existsSync } = {}) {
  const explicit = typeof env?.[APPROVAL_ENV] === 'string' ? env[APPROVAL_ENV].trim() : ''
  if (explicit) return explicit
  if (!root) return null
  const base = path.resolve(root)
  const candidates = [
    path.resolve(base, '..', 'nomi-coord', 'nomi-collab', 'approvals.jsonl'),
    path.resolve(base, '..', 'nomi-collab', 'approvals.jsonl'),
    path.resolve(base, '..', '..', 'nomi-coord', 'nomi-collab', 'approvals.jsonl'),
    path.resolve(base, '..', '..', 'nomi-collab', 'approvals.jsonl'),
  ]
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // 忽略不可读路径继续探测
    }
  }
  return null
}

/**
 * 合并前扫描用：读本机确认记录，返回 approvals = { mode: 'local', lookup(kind, name, sha256) → boolean, unavailable?: 原因 }。
 * 环境变量没设（且未探测到兄弟目录唯一 approvals.jsonl） / 文件读不了 → unavailable（需要确认的项一律红，不当没有要求）。
 */
export function localApprovals({ pr, env = process.env, root = null, readFile = (file) => fs.readFileSync(file, 'utf8'), existsSync = fs.existsSync } = {}) {
  const file = resolveApprovalsPath({ env, root, existsSync })
  if (!file) return { mode: 'local', pr, lookup: () => false, unavailable: `环境变量 ${APPROVAL_ENV} 没设置（协调确认记录文件的路径）` }
  let text
  try { text = readFile(file) } catch (error) { return { mode: 'local', pr, lookup: () => false, unavailable: `${APPROVAL_ENV} 指向的文件读不了：${String(error?.message ?? error).split('\n')[0]}` } }
  const records = text.split(/\r?\n/).filter((row) => row.trim()).flatMap((row) => { try { return [JSON.parse(row)] } catch { return [] } })
  return {
    mode: 'local',
    pr,
    file,
    lookup: (kind, name, sha256) => records.some((record) => record?.kind === kind && record?.name === name && record?.sha256 === sha256 && samePr(kind, record?.pr, pr)),
  }
}

/**
 * 记录与 PR 对得上吗。board / perf：必须同一个 PR 号。
 * eslint-suppressions：确认绑的是上涨那部分 diff 的哈希，和 PR 号无关；协调常在开 PR 之前（推送前钩子拦下时）就确认，
 * 那时还没有号，记录的 pr 为空——所以两边任一边没号都算对上，两边都有号才要求相等。
 */
function samePr(kind, recordPr, pr) {
  if ((kind === 'eslint-suppressions' || kind === 'generated-allowlist' || kind === 'self-written-loc-increase') && (recordPr == null || pr == null)) return true
  return Number(recordPr) === Number(pr)
}

/**
 * 推送档用（lint:changed 与本机 check-pr-judgement --stage=push 共用）：
 * 同样读本机确认记录，仅把 mode 标为 'push'——记录取不到时只打警告放行（交给合并前扫描核），记录取得到但没签照旧判红。
 */
export function pushApprovals({ pr = null, env = process.env, readFile } = {}) {
  return { ...localApprovals({ pr, env, ...(readFile ? { readFile } : {}) }), mode: 'push' }
}

/**
 * ESLint 批量抑制冻结数上涨的唯一判据（lint:changed、check-pr-judgement、PR Body、merge-preflight 四处共用）：
 *   · mode === 'local'（merge-preflight 合并前扫描）：取不到内容 / 没签 / 记录不可用一律 ok=false 判红；
 *   · mode === 'push'（本机推送档）：签了哈希对上 → ok=true；记录取不到（unavailable）→ ⚠ 待协调确认（合并前扫描会核）并放行；记录取得到但没签 → ok=false 判红；
 *   · mode === 'ci' / null：⚠ 待协调确认（合并前扫描会核）并放行。
 */
export function checkSuppressionContracts({ strict = false, suppressions = undefined, baseSuppressions = undefined, approvals = null } = {}) {
  if (!strict || (suppressions === undefined && baseSuppressions === undefined)) return { ok: true, lines: [] }
  const resolve = (value) => (typeof value === 'function' ? value() : value)
  const head = resolve(suppressions)
  const base = resolve(baseSuppressions)
  if (!head || !base) {
    if (approvals?.mode === 'local') return { ok: false, lines: [`✖ ${SUPPRESSIONS_FILE}：取不到 PR head 或 base 上的内容，没法对比冻结数`] }
    return { ok: true, lines: [`⚠ ${SUPPRESSIONS_FILE}：取不到 PR head 或 base 上的内容，没法对比冻结数（待协调确认，合并前扫描会核）`] }
  }
  const subject = suppressionApprovalSubject(base, head)
  if (!subject.needsApproval) return { ok: true, lines: [] }
  if (approvals?.lookup?.('eslint-suppressions', SUPPRESSIONS_FILE, subject.fingerprint) === true) {
    return { ok: true, lines: [`✅ ${SUPPRESSIONS_FILE}：${describeSuppressionGrowth(subject)}——协调已确认（哈希对上）`] }
  }
  const command = approvalCommand(approvals?.pr, 'eslint-suppressions')
  if (approvals?.mode === 'local') {
    return { ok: false, lines: [`✖ ${SUPPRESSIONS_FILE}：${describeSuppressionGrowth(subject)}，没有协调确认记录${approvals?.unavailable ? `（${approvals.unavailable}）` : ''}。冻结数只许减少；确需冻进存量，协调看过 diff 后跑 ${command}`] }
  }
  if (approvals?.mode === 'push') {
    if (approvals?.unavailable) {
      return { ok: true, lines: [`⚠ ${SUPPRESSIONS_FILE}：${describeSuppressionGrowth(subject)}——待协调确认（合并前扫描会核；确认命令 ${command}）`] }
    }
    return { ok: false, lines: [`✖ ${SUPPRESSIONS_FILE}：${describeSuppressionGrowth(subject)}，没有协调确认记录。冻结数只许减少；确需冻进存量，协调看过 diff 后跑 ${command}`] }
  }
  return { ok: true, lines: [`⚠ ${SUPPRESSIONS_FILE}：${describeSuppressionGrowth(subject)}——待协调确认（合并前扫描会核；确认命令 ${command}）`] }
}

/** CI 用：读不到本机记录，只提示待确认。 */
export const ciApprovals = Object.freeze({ mode: 'ci', lookup: () => false })

export function approvalCommand(pr, kind, name) {
  if (kind === 'eslint-suppressions') return `node scripts/coord-approve.mjs${pr ? ` --pr ${pr}` : ''} --suppressions`
  if (kind === 'generated-allowlist') return `node scripts/coord-approve.mjs${pr ? ` --pr ${pr}` : ''} --allowlist`
  if (kind === 'self-written-loc-increase') return `node scripts/coord-approve.mjs${pr ? ` --pr ${pr}` : ''} --self-written-loc`
  return `node scripts/coord-approve.mjs --pr ${pr ?? '<号>'} ${kind === 'board' ? '--board' : '--perf'} ${name}`
}
