// 模型接入能力矩阵（R5.1）。推送前与合并前共用这一份。
// 触发看改动路径和新增行，不看 PR 自报的标题。纯修复可以写「不适用」；
// 新档案、新官方文档出处、或新增能力字段，必须交矩阵，不能用「不适用」绕过。
import { posix } from 'node:path'
import { extractSection } from './pr-judgement-lib.mjs'

/** 此时间之前开的 PR 只警告。#1863 开在 2026-12-10T08:34Z，赶不上这条。 */
export const MODEL_MATRIX_EFFECTIVE_AT = '2026-12-10T09:00:00Z'

const norm = (path) => String(path || '').split('\\').join('/')
const isTest = (path) => /\.(?:test|spec)\./.test(path)
const isRemoved = (status) => status === 'removed' || status === 'D'
const isAdded = (status) => status === 'added' || status === 'A'

const ARCHETYPE = /^electron\/shared\/modelArchetypes\/.+\.ts$/
const WIRE = /^electron\/(?:catalog|connectors|shared\/videoCapabilities)\/.+\.ts$/
const REGISTRY_ENTRYPOINT = /(?:^|\/)(?:registry|builtInCatalog|index)\.ts$/

/** 这些写法出现在新增行里，就是在登记模型或能力，不是顺手改一句。 */
const INTEGRATE_LINE = /identifierPatterns\s*:|generation\.md|key\s*:\s*["'](?:n|seed|mask_url|nsfw_check|enhance_prompt|return_last_frame|google_search|thinking_level|output_format|background|layer_decomposition)["']|task\s*:\s*["'](?:upscale|svg)["']|omni_reference_task_type|generation_type/

/**
 * 砍范围的借口。对齐兄弟型号、少做界面、以及「付费验证太贵」都不算原因。
 * 「不新增第二套实现」不在这里——那是共用内核，不是砍能力。
 */
export const SCOPE_CUT = /对齐(?:最近|已有|兄弟|同层)|同一层|兄弟模型|不新开|sibling|同层能力|最小表面|不新增(?:界面|参数|控件|字段)|不改报价|节点一次|全站语义|默认值(?:即可|够用)|停在(?:全能参考|文生|首尾)|付费(?:验证|封印)|花钱验证|验证(?:太贵|成本)|额度不够|没预算|封印还没/

const FOLLOW_UP = /#\d+|https?:\/\/\S+|docs\/\S+/
const SOURCE = /https?:\/\/\S+|文档未写明/

/** 一个文件一侧（新增或删除）的行文本，去掉 diff 行首的「+」/「-」。 */
function sideText(file, linesByFile, mark) {
  const raw = linesByFile?.get?.(file.path) ?? linesByFile?.get?.(norm(file.path)) ?? ''
  return String(raw).split('\n').map((line) => (line.startsWith(mark) ? line.slice(1) : line)).join('\n')
}

function stripCommentLines(text) {
  let inBlock = false
  const out = []
  for (const raw of String(text || '').split('\n')) {
    let rest = raw.trim()
    while (rest) {
      if (inBlock) {
        const end = rest.indexOf('*/')
        if (end < 0) { rest = ''; break }
        inBlock = false
        rest = rest.slice(end + 2).trim()
        continue
      }
      if (rest.startsWith('//')) { rest = ''; break }
      if (rest.startsWith('/*')) {
        const end = rest.indexOf('*/', 2)
        if (end < 0) { inBlock = true; rest = ''; break }
        rest = rest.slice(end + 2).trim()
        continue
      }
      break
    }
    if (!rest || rest.startsWith('*')) continue
    out.push(rest)
  }
  return out.join('\n')
}

const INTEGRATE_TOKEN = new RegExp(INTEGRATE_LINE.source, 'g')
const ARCHETYPE_BODY = /\bidentifierPatterns\s*:|\bsources\s*:\s*\[/
const SIBLING_SPECIFIER = /\bfrom\s+["'](\.\/[^"']+)["']/
const TYPE_ONLY = /^\s*(?:import|export)\s+type\b/

/**
 * 一侧代码里的能力关键词记账：登记能力的写法（INTEGRATE_LINE，空白、引号归一）、入口文件接上的同级模块（按解析后的路径）、
 * 整个新增 / 删除的档案文件（有档案主体才算）。
 */
function countKeywords(counts, path, code, { archetype, wholeFile }) {
  const bump = (key) => counts.set(key, (counts.get(key) ?? 0) + 1)
  for (const match of code.matchAll(INTEGRATE_TOKEN)) bump(match[0].replace(/\s+/g, '').replaceAll("'", '"'))
  const registryEntry = REGISTRY_ENTRYPOINT.test(path)
  if (registryEntry) {
    for (const line of code.split('\n')) {
      const specifier = SIBLING_SPECIFIER.exec(line)?.[1]
      if (specifier && !TYPE_ONLY.test(line)) bump(`接线 ${posix.join(posix.dirname(path), specifier)}`)
    }
  }
  if (wholeFile && archetype && !registryEntry && !/\/types\.ts$/.test(path) && ARCHETYPE_BODY.test(code)) bump('档案文件')
}

/**
 * 判这次改动是不是在接入或扩模型能力（2026-12-20 起按关键词对账）：同一个 PR 的 diff 里，某个能力关键词在新增行出现的次数
 * 多于删除行，才算 integrate；相等或更少（拆文件搬家、收窄 re-export）只算 touch。只看新增行会把搬家和收窄误判成接入（拆
 * apimartVideos.ts、#2083 收窄两处 index.ts），逼着交名不副实的矩阵。removedByFile 不传 = 删除侧记零，退回只看新增行。
 * @returns {'none' | 'touch' | 'integrate'}
 */
export function classifyModelIntegration(files = [], addedByFile = null, removedByFile = null) {
  let touch = false
  let emptyNewArchetype = false
  const added = new Map()
  const removed = new Map()
  for (const file of files) {
    const path = norm(file.path)
    if (isTest(path)) continue
    const archetype = ARCHETYPE.test(path)
    if (!archetype && !WIRE.test(path)) continue
    countKeywords(removed, path, stripCommentLines(sideText(file, removedByFile, '-')), { archetype, wholeFile: isRemoved(file.status) })
    if (isRemoved(file.status)) continue
    touch = true
    const rawAdded = sideText(file, addedByFile, '+')
    const newArchetypeFile = archetype && isAdded(file.status) && !REGISTRY_ENTRYPOINT.test(path) && !/\/types\.ts$/.test(path)
    if (newArchetypeFile && !rawAdded.trim()) emptyNewArchetype = true
    countKeywords(added, path, stripCommentLines(rawAdded), { archetype, wholeFile: isAdded(file.status) })
  }
  if (emptyNewArchetype || [...added].some(([key, count]) => count > (removed.get(key) ?? 0))) return 'integrate'
  if (touch) return 'touch'
  return 'none'
}

function stripFences(text) {
  return String(text || '').replace(/```[\s\S]*?```/g, '')
}

function splitRow(line) {
  const cells = String(line).split('|').map((cell) => cell.trim())
  if (String(line).trim().startsWith('|')) cells.shift()
  if (String(line).trim().endsWith('|')) cells.pop()
  return cells
}

function isSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)
}

function columnIndex(header, pattern) {
  return header.findIndex((cell) => pattern.test(cell))
}

function statusOf(cell) {
  const compact = String(cell || '').replace(/\s/g, '')
  if (!compact || compact === '本PR/未交付') return 'placeholder'
  if (/未交付|未做|待后续/.test(compact)) return 'deferred'
  if (/文档不支持|文档未写明|文档拒绝/.test(compact)) return 'unsupported'
  if (/本PR|已交付|^交付$/.test(compact)) return 'shipped'
  return 'unknown'
}

function parseMatrix(section) {
  const lines = stripFences(section).split(/\r?\n/)
  const tables = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('|') || isSeparator(lines[i])) continue
    const header = splitRow(lines[i])
    const capability = columnIndex(header, /官方能力/)
    const surface = columnIndex(header, /落点/)
    const status = columnIndex(header, /状态/)
    const source = columnIndex(header, /出处/)
    if (capability < 0 || surface < 0 || status < 0 || source < 0) continue
    const reason = columnIndex(header, /原因/)
    const follow = columnIndex(header, /后续/)
    const rows = []
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].includes('|')) break
      if (isSeparator(lines[j])) continue
      const cells = splitRow(lines[j])
      if (cells.every((cell) => !cell)) continue
      rows.push(cells)
    }
    tables.push({ capability, surface, status, source, reason, follow, rows })
    i += rows.length
  }
  return tables
}

function cell(row, index) {
  return index >= 0 ? String(row[index] || '').trim() : ''
}

function excuse(text) {
  return SCOPE_CUT.test(String(text || ''))
}

/**
 * @returns {{ ok: boolean, lines: string[] }}
 * soft：规则生效前开的 PR，缺矩阵只警告。
 */
export function checkModelCapabilityMatrix(body, { files = [], addedByFile = null, removedByFile = null, createdAt = null, enforce = false } = {}) {
  const kind = classifyModelIntegration(files, addedByFile, removedByFile)
  if (kind === 'none') return { ok: true, lines: [] }
  const grandfathered = !enforce && createdAt && new Date(createdAt) < new Date(MODEL_MATRIX_EFFECTIVE_AT)
  const mark = (hard) => (grandfathered ? hard.replace(/^✖/, '⚠') : hard)
  const section = extractSection(body, '模型接入')
  const text = stripFences(section ?? '')
  const na = /不适用\s*[:：]\s*(\S[\s\S]*)/.exec(text)
  const naReason = na?.[1]?.split('\n').map((line) => line.trim()).filter(Boolean)[0] ?? ''
  const problems = []

  if (section === null) {
    problems.push('✖ 这次改动碰了模型档案或供应商请求映射，PR 正文要有 `## 模型接入`：要么是能力矩阵，要么（仅纯修复）写「不适用：<具体理由>」')
  } else if (kind === 'integrate' && na && !parseMatrix(text).some((table) => table.rows.length)) {
    problems.push('✖ 这次是在接入或扩模型能力，不能写「不适用」代替能力矩阵')
  } else {
    const tables = parseMatrix(text)
    const rows = tables.flatMap((table) => table.rows.map((row) => ({ table, row })))
    const real = rows.filter(({ table, row }) => {
      const capability = cell(row, table.capability)
      const status = statusOf(cell(row, table.status))
      return capability && status !== 'placeholder'
    })
    if (real.length === 0) {
      if (kind === 'touch' && naReason.replace(/\s/g, '').length >= 8 && !excuse(naReason)) {
        return { ok: true, lines: [`✅ 模型接入：纯修复，不适用（${naReason.slice(0, 40)}）`] }
      }
      if (kind === 'touch' && na && excuse(naReason)) {
        problems.push(`✖ 「不适用」的理由是在砍能力（${naReason.slice(0, 40)}）。对齐已有型号、不新增参数、付费验证太贵都不能当理由`)
      } else if (kind === 'integrate') {
        problems.push('✖ 能力矩阵没有数据行。每一行写：官方能力、出处（URL 或「文档未写明」）、Nomi 落点、状态（本 PR / 未交付 / 文档不支持）')
      } else {
        problems.push('✖ 模型接入一节既没有能力矩阵，也没有合格的「不适用：<至少 8 个字的具体理由>」')
      }
    }
    for (const { table, row } of real) {
      const capability = cell(row, table.capability)
      const source = cell(row, table.source)
      const surface = cell(row, table.surface)
      const status = statusOf(cell(row, table.status))
      const reasonCell = cell(row, table.reason)
      const followCell = cell(row, table.follow)
      const extraCells = row.slice(Math.max(table.status, table.surface) + 1).join(' ')
      const tail = [reasonCell, followCell, extraCells].filter(Boolean).join(' ')
      const reasonText = table.reason >= 0
        ? reasonCell
        : extraCells.replace(new RegExp(FOLLOW_UP.source, 'g'), '')
      const followText = table.follow >= 0 ? followCell : tail
      if (!SOURCE.test(source)) problems.push(`✖ 「${capability.slice(0, 24)}」缺出处：写文档 URL，或写「文档未写明」`)
      if (status === 'unknown') problems.push(`✖ 「${capability.slice(0, 24)}」的状态认不出（只认：本 PR、未交付、文档不支持）`)
      if (status === 'shipped' && surface.replace(/[—-]/g, '').trim().length < 2) problems.push(`✖ 「${capability.slice(0, 24)}」标了本 PR，但没写 Nomi 落点`)
      if (status === 'deferred') {
        if (reasonText.replace(/[\s\-—–_/]+/g, '').length < 4) problems.push(`✖ 「${capability.slice(0, 24)}」未交付，但没写具体原因`)
        else if (excuse(tail)) problems.push(`✖ 「${capability.slice(0, 24)}」的未交付原因是在砍能力。对齐已有型号、不新增参数、付费验证太贵都不算`)
        if (!FOLLOW_UP.test(followText)) problems.push(`✖ 「${capability.slice(0, 24)}」未交付，要带后续（#issue、链接或 docs/ 计划）`)
      }
      if (status === 'unsupported') {
        if (!/文档/.test(reasonText) || !/未写明|不支持|拒绝|400|省略|不能发/.test(reasonText)) {
          problems.push(`✖ 「${capability.slice(0, 24)}」标了文档不支持，原因里要写明文档哪一句（未写明 / 不支持 / 400 / 只能省略）`)
        } else if (excuse(tail)) problems.push(`✖ 「${capability.slice(0, 24)}」把砍能力的借口写成了文档不支持`)
      }
    }
  }

  if (problems.length === 0) {
    return { ok: true, lines: [`✅ 模型接入：能力矩阵已填（${kind === 'integrate' ? '新能力' : '改了模型接线'}）`] }
  }
  const lines = problems.map(mark)
  if (grandfathered) lines.push('· 这是能力矩阵规则生效前开的 PR：缺项只警告')
  return { ok: grandfathered, lines }
}
