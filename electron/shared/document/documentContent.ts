// 剧本正文（编辑器存下来的那棵 JSON）的唯一一份读法和写法。窗口（项目开着）和主进程（项目没开，直接改盘上那份）
// 用的是同一个函数，所以同一段 Markdown 从哪条路进来，存下的块、取出的文字、回执里的摘要都一样。
//
// 写只有一种：原来的块一个不碰，新的块接在后面；只有整篇替换才换掉它们。写在光标处只有编辑器办得到，不走这里。
// 不许再「先取成文字、拼好、再转回去」——文字里没有标题级别、列表、表格和加粗，转回去就全没了。
import type { DocumentWholeWrite } from '../agentCapabilities/documentWrite'
import { SurfacePortWireError } from '../surfacePortBinding'
import { markdownToTiptapContent } from './markdownToTiptap'

// 行内 mark 白名单：StarterKit 的 6 个（含 underline、link）+ 创作编辑器新增的 highlight。
// 不在名单里的 mark 读盘时丢弃，防止未知/过期 mark 污染文档结构。
// 这份名单必须与编辑器 schema 同步：workbenchTypes.schemaRoundTrip.test.ts 拿真 schema 当考官，
// 漏一个就红（链接曾因漏在这里，保存后整条丢失）。
const STARTER_KIT_MARK_TYPES = new Set(['bold', 'italic', 'strike', 'code', 'underline', 'link', 'highlight'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function clonePlainRecord(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  return { ...value }
}

function normalizeMarks(value: unknown): Array<Record<string, unknown>> | undefined {
  if (!Array.isArray(value)) return undefined
  const marks = value.flatMap((mark): Array<Record<string, unknown>> => {
    if (!isRecord(mark) || typeof mark.type !== 'string' || !STARTER_KIT_MARK_TYPES.has(mark.type)) return []
    const next: Record<string, unknown> = { type: mark.type }
    const attrs = clonePlainRecord(mark.attrs)
    if (attrs) next.attrs = attrs
    return [next]
  })
  return marks.length ? marks : undefined
}

function normalizeTextNode(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value) || value.type !== 'text' || typeof value.text !== 'string' || value.text.length === 0) {
    return null
  }
  const textNode: Record<string, unknown> = { type: 'text', text: value.text }
  const marks = normalizeMarks(value.marks)
  if (marks) textNode.marks = marks
  return textNode
}

function normalizeInlineNodes(value: unknown): Array<Record<string, unknown>> {
  if (!isRecord(value) || typeof value.type !== 'string') return []
  if (value.type === 'text') {
    const text = normalizeTextNode(value)
    return text ? [text] : []
  }
  if (value.type === 'hardBreak') {
    const marks = normalizeMarks(value.marks)
    return [{ type: 'hardBreak', ...(marks ? { marks } : {}) }]
  }
  if (!Array.isArray(value.content)) return []
  return value.content.flatMap(normalizeInlineNodes)
}

function normalizeInlineContent(value: unknown): Array<Record<string, unknown>> {
  if (!isRecord(value) || !Array.isArray(value.content)) return []
  return value.content.flatMap(normalizeInlineNodes)
}

/** 节点自带的属性（orderedList.start、codeBlock.language、单元格 colspan / colwidth ……）原样带上，没有就不加。 */
function attrsOf(value: unknown): { attrs: Record<string, unknown> } | Record<string, never> {
  const attrs = isRecord(value) ? clonePlainRecord(value.attrs) : undefined
  return attrs ? { attrs } : {}
}

function normalizeCodeBlockContent(value: unknown): Array<Record<string, unknown>> {
  return normalizeInlineContent(value).flatMap((node): Array<Record<string, unknown>> => (
    node.type === 'text' ? [{ type: 'text', text: node.text }] : []
  ))
}

function normalizeHeadingAttrs(value: unknown): Record<string, unknown> {
  const attrs = clonePlainRecord(value)
  const rawLevel = Number(attrs?.level)
  const level = Number.isInteger(rawLevel) && rawLevel >= 1 && rawLevel <= 6 ? rawLevel : 1
  return { ...(attrs || {}), level }
}

function normalizeListItems(value: unknown): Array<Record<string, unknown>> {
  if (!isRecord(value) || !Array.isArray(value.content)) return []
  return value.content.flatMap((child): Array<Record<string, unknown>> => {
    if (!isRecord(child) || child.type !== 'listItem') return []
    const blocks = normalizeBlockContent(child)
    return [{
      type: 'listItem',
      content: blocks.length ? blocks : [{ type: 'paragraph' }],
    }]
  })
}

function normalizeTaskItems(value: unknown): Array<Record<string, unknown>> {
  if (!isRecord(value) || !Array.isArray(value.content)) return []
  return value.content.flatMap((child): Array<Record<string, unknown>> => {
    if (!isRecord(child) || child.type !== 'taskItem') return []
    const blocks = normalizeBlockContent(child)
    const checked = child.attrs && isRecord(child.attrs) ? child.attrs.checked === true : false
    return [{
      type: 'taskItem',
      attrs: { checked },
      content: blocks.length ? blocks : [{ type: 'paragraph' }],
    }]
  })
}

function normalizeTableCell(value: unknown, type: 'tableCell' | 'tableHeader'): Array<Record<string, unknown>> {
  if (!isRecord(value) || !Array.isArray(value.content)) return []
  const blocks = normalizeBlockContent(value)
  return [{ type, ...attrsOf(value), content: blocks.length ? blocks : [{ type: 'paragraph' }] }]
}

function normalizeTableRows(value: unknown): Array<Record<string, unknown>> {
  if (!isRecord(value) || !Array.isArray(value.content)) return []
  return value.content.flatMap((child): Array<Record<string, unknown>> => {
    if (!isRecord(child) || child.type !== 'tableRow') return []
    // 一行里没有格子也是一行：竖着合并单元格之后，被合掉的那一行就是空的。
    const cells = (Array.isArray(child.content) ? child.content : []).flatMap((cell) => {
      if (!isRecord(cell)) return []
      if (cell.type === 'tableCell') return normalizeTableCell(cell, 'tableCell')
      if (cell.type === 'tableHeader') return normalizeTableCell(cell, 'tableHeader')
      return []
    })
    return [{ type: 'tableRow', content: cells }]
  })
}

function normalizeTable(value: unknown): Array<Record<string, unknown>> {
  const rows = normalizeTableRows(value)
  return rows.length ? [{ type: 'table', content: rows }] : []
}

function normalizeBlockNodes(value: unknown): Array<Record<string, unknown>> {
  if (!isRecord(value) || typeof value.type !== 'string') return []
  if (value.type === 'paragraph') return [{ type: 'paragraph', content: normalizeInlineContent(value) }]
  if (value.type === 'heading') {
    return [{ type: 'heading', attrs: normalizeHeadingAttrs(value.attrs), content: normalizeInlineContent(value) }]
  }
  if (value.type === 'codeBlock') return [{ type: 'codeBlock', ...attrsOf(value), content: normalizeCodeBlockContent(value) }]
  if (value.type === 'blockquote') {
    const content = normalizeBlockContent(value)
    return [{ type: 'blockquote', content: content.length ? content : [{ type: 'paragraph' }] }]
  }
  if (value.type === 'bulletList' || value.type === 'orderedList') {
    const content = normalizeListItems(value)
    return content.length ? [{ type: value.type, ...attrsOf(value), content }] : []
  }
  if (value.type === 'taskList') {
    const content = normalizeTaskItems(value)
    return content.length ? [{ type: 'taskList', content }] : []
  }
  if (value.type === 'table') return normalizeTable(value)
  if (value.type === 'horizontalRule') return [{ type: 'horizontalRule' }]
  const inlineNodes = normalizeInlineNodes(value)
  return inlineNodes.length ? [{ type: 'paragraph', content: inlineNodes }] : []
}

function normalizeBlockContent(value: unknown): Array<Record<string, unknown>> {
  if (!isRecord(value) || !Array.isArray(value.content)) return []
  return value.content.flatMap(normalizeBlockNodes)
}

/**
 * 存着的正文原样的那些块；null = 不是正文的形状，读不懂。
 * 整段纯文字读得懂：按换行分段。缺失、空串、空对象 = 还没写过，没有块。
 */
function storedBlocks(contentJson: unknown): readonly unknown[] | null {
  if (contentJson === undefined || contentJson === null || contentJson === '') return []
  if (typeof contentJson === 'string') {
    return contentJson.split(/\r?\n/).map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] }))
  }
  if (!isRecord(contentJson)) return null
  if (!Object.keys(contentJson).length) return []
  if (contentJson.type !== 'doc') return null
  const { content } = contentJson
  if (content === undefined || content === null) return []
  return Array.isArray(content) ? content : null
}

export function normalizeWorkbenchContentJson(value: unknown): { type: 'doc'; content: Array<Record<string, unknown>> } {
  return { type: 'doc', content: (storedBlocks(value) ?? []).flatMap(normalizeBlockNodes) }
}

/** 空值和空文字不算「有东西」。 */
function carriesSomething(value: unknown): boolean {
  return value !== null && value !== undefined && value !== '' && !(isRecord(value) && value.type === 'text' && !value.text)
}

/**
 * 原来有的东西里，归一之后第一处不在了的位置（相对路径，就在这里 = 空串）；都在 = null。归一补上的默认值不算少。
 * 路径只在真少了东西时才往回拼：每次打开和保存都整篇比一遍，正常的那遍不为它造字符串。
 */
function firstLost(original: unknown, kept: unknown): string | null {
  if (!carriesSomething(original) || Object.is(original, kept)) return null
  if (Array.isArray(original)) {
    const before = original.filter(carriesSomething)
    const after = Array.isArray(kept) ? kept.filter(carriesSomething) : []
    if (before.length !== after.length) return ''
    for (let index = 0; index < before.length; index += 1) {
      const lost = firstLost(before[index], after[index])
      if (lost !== null) return `[${index}]${lost}`
    }
    return null
  }
  if (!isRecord(original)) return ''
  const keptRecord = isRecord(kept) ? kept : {}
  for (const key of Object.keys(original)) {
    const lost = firstLost(original[key], keptRecord[key])
    if (lost !== null) return `.${key}${lost}`
  }
  return null
}

/**
 * 读盘时没能原样读进来的那些：`whole` = 整份读不懂（或读完一块不剩），`part` = 大部分读得懂、夹着不认识的。null = 一点没少。
 * 判据是拿原来的和归一后的逐处比，不是另列一份「不认识的有哪些」：归一以后漏了什么，这里自己会发现。
 */
export function unreadDocumentContent(contentJson: unknown): { extent: 'whole' | 'part'; path: string } | null {
  const blocks = storedBlocks(contentJson)
  if (!blocks) return { extent: 'whole', path: 'contentJson' }
  const read = blocks.flatMap(normalizeBlockNodes)
  const lost = firstLost(blocks, read)
  return lost === null ? null : { extent: read.length ? 'part' : 'whole', path: `contentJson.content${lost}` }
}

/**
 * 正文里的文字：和编辑器的 `getText({ blockSeparator: '\n' }).trim()` 逐字相同（每个块——含列表项、单元格这些里层的块——
 * 各起一行，软换行也是一行）。workbenchTypes.schemaRoundTrip.test.ts 拿真编辑器的取法逐种对。
 */
export function documentPlainText(contentJson: unknown): string {
  let text = ''
  const visit = (nodes: unknown): void => {
    if (!Array.isArray(nodes)) return
    for (const node of nodes as Array<Record<string, unknown>>) {
      if (node.type === 'text') text += String(node.text ?? '')
      else if (node.type === 'hardBreak') text += '\n'
      else {
        text += '\n'
        visit(node.content)
      }
    }
  }
  visit(normalizeWorkbenchContentJson(contentJson).content)
  return text.trim()
}

/** 回执和「写之前核对正文没变」用的摘要。 */
export function documentContentHash(text: string): string {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

/** 文稿的稳定编号。 */
export function mintDocumentId(): string {
  return `doc-${globalThis.crypto.randomUUID()}`
}

/** 项目里存着的文稿。老项目只有单独一篇 `workbenchDocument`，算一篇的集合；还没写过的项目是空数组。 */
export function storedDocuments(payload: Readonly<{ workbenchDocuments?: unknown; workbenchDocument?: unknown }>): unknown[] {
  if (Array.isArray(payload.workbenchDocuments) && payload.workbenchDocuments.length) return payload.workbenchDocuments
  return payload.workbenchDocument ? [payload.workbenchDocument] : []
}

/** 往一篇正文里写。原来的块原样留着（同一批对象，不归一、不重排），新的块由 Markdown 转来。 */
export function writeDocumentContent(contentJson: unknown, { operation, content }: DocumentWholeWrite): { type: 'doc'; content: unknown[] } {
  const added = markdownToTiptapContent(content)
  if (!added.length) throw new SurfacePortWireError('capability_input_invalid')
  // 编辑器总在末尾留一个空段好接着写（TipTap TrailingNode）。这里先补上，不然打开后它自己补的那一下会算进「撤销」。
  if (added.at(-1)?.type !== 'paragraph') added.push({ type: 'paragraph', content: [] })
  const kept = storedBlocks(contentJson)
  // 读不懂的正文这里不动它：只有窗口打开时能先把原样留一份。
  if (!kept) throw new SurfacePortWireError('surface_port_unavailable')
  return {
    ...(isRecord(contentJson) ? contentJson : {}),
    type: 'doc',
    content: operation === 'replace' ? added : [...kept, ...added],
  }
}
