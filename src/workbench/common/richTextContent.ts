import { getSchema, markInputRule, markPasteRule, type AnyExtension, type JSONContent } from '@tiptap/core'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Fragment, Slice, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model'
import { ReplaceStep, Transform } from '@tiptap/pm/transform'
import StarterKit from '@tiptap/starter-kit'

/**
 * 正文的内容规则和落地手法，不带界面：编辑器和「没有编辑器时的写入」（模型写完、节点没打开）用同一份。
 */

// ==高亮== 输入/粘贴规则：Tiptap 默认规则要求 `==` 前是行首或空白，中文「这是==重点==」
// 无空格场景会失效；这里放宽为任意位置触发，对齐 ColaMD 的 `/==([^=]+)==/`。
const HighlightWithZh = Highlight.extend({
  addInputRules() {
    return [markInputRule({ find: /==([^=]+)==$/, type: this.type })]
  },
  addPasteRules() {
    return [markPasteRule({ find: /==([^=]+)==/g, type: this.type })]
  },
})

/**
 * 正文认得哪些内容，只有这一份：文稿和画布文字节点都用它，没有「挂不挂」可选。
 * 少一种，TipTap 遇到它就把整篇换成空文档——画布节点曾经少挂三种，续写出表格后整篇变空（v0.25.1）。
 */
export const RICH_TEXT_CONTENT_EXTENSIONS: AnyExtension[] = [
  StarterKit,
  HighlightWithZh,
  TaskList,
  // TipTap 画待办项时不带 data-type，勾选框会掉到字的上一行；这里补上，workbench.css 那几条才生效。
  TaskItem.configure({ HTMLAttributes: { 'data-type': 'taskItem' } }),
  TableKit,
]

let contentSchema: Schema | undefined
/** 同一份内容规则的 schema，给没有编辑器的地方解析正文。 */
export function richTextSchema(): Schema {
  return contentSchema ??= getSchema(RICH_TEXT_CONTENT_EXTENSIONS)
}

/** 零块的旧稿也是可写的空稿。编辑器和会话都先补齐根节点，不改存着的正文。 */
export function editorDocumentContent(doc: JSONContent, schema = richTextSchema()): JSONContent {
  return doc?.type === schema.topNodeType.name && !doc.content?.length
    ? schema.topNodeType.createAndFill(doc.attrs)!.toJSON()
    : doc
}

/** 存着的正文 → 文档；有这一版不认识的格式（或不成一篇）就是 null。 */
export function parseRichText(body: unknown, schema = richTextSchema()): ProseMirrorNode | null {
  try {
    const doc = schema.nodeFromJSON(body)
    doc.check()
    return doc
  } catch {
    return null
  }
}

/** 区间文字 + 每个字符对应的文档位置（块之间补的换行没有位置，记 -1）。 */
type RangeText = { text: string; positions: number[] }

export function readRange(doc: ProseMirrorNode, from: number, to: number): RangeText {
  let text = ''
  const positions: number[] = []
  let seenBlock = false
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) {
      if (doc.type.schema.nodes.assetMention ? seenBlock : text.length > 0) {
        text += '\n'
        positions.push(-1)
      }
      seenBlock = true
      return true
    }
    if (doc.type.schema.nodes.assetMention && (node.type.name === 'hardBreak' || node.type.name === 'assetMention')) {
      // A chip occupies one editor position regardless of the encoded URL length.
      positions.push(pos)
      text += node.type.name === 'hardBreak' ? '\n' : '\ufffc'
      return false
    }
    if (node.isText) {
      const start = Math.max(from, pos)
      const end = Math.min(to, pos + node.nodeSize)
      const chunk = node.text!.slice(start - pos, end - pos)
      for (let index = 0; index < chunk.length; index += 1) positions.push(start + index)
      text += chunk
      return false
    }
    return true
  })
  return { text, positions }
}

export function rangeText(doc: ProseMirrorNode, from: number, to: number): string {
  return readRange(doc, from, to).text
}

/** 正文里的一段：位置，加上当时的字。 */
export type TextSpan = { from: number; to: number; text: string }

/** 这个位置上还是那几个字。 */
export function spanHolds(doc: ProseMirrorNode, { from, to, text }: TextSpan): boolean {
  return from < to && to <= doc.content.size && rangeText(doc, from, to) === text
}

/** 选区两头的空白不算要改的字：缩到第一个 / 最后一个非空白字符。 */
export function trimmedRange(doc: ProseMirrorNode, from: number, to: number): TextSpan | null {
  const { text, positions } = readRange(doc, from, to)
  let start = 0
  let end = text.length
  while (start < end && /\s/.test(text[start]!)) start += 1
  while (end > start && /\s/.test(text[end - 1]!)) end -= 1
  if (start >= end) return null
  let first = start
  while (first < end && positions[first] === -1) first += 1
  let last = end - 1
  while (last > first && positions[last] === -1) last -= 1
  const trimmedFrom = positions[first]
  const trimmedTo = positions[last]
  if (trimmedFrom === undefined || trimmedTo === undefined || trimmedFrom < 0 || trimmedTo < 0) return null
  const resolvedTo = trimmedTo + 1
  return { from: trimmedFrom, to: resolvedTo, text: rangeText(doc, trimmedFrom, resolvedTo) }
}

/**
 * 把 [from, to] 换成几块。Agent 写文稿、画布文字节点改写、AI 改写接受都从这里落。
 *
 * 位置怎么摆交给 ProseMirror 的 replaceRange，这里只告诉它两头接不接：
 *   · 同一段里换成一段普通的话、在字中间插一段普通的话：还是这一段；
 *   · 正文剩下的半段碰上普通段落：接上；其余各自成块，后半段留着自己的样子（正文不会变标题）；
 *   · `content.openStart`：调用方说首块接着前半段写（AI 改写只有字、没有块，首行跟着原来那块）。
 */
export function replaceWithBlocks(tr: Transform, from: number, to: number, { content, openStart }: Slice): void {
  const $from = tr.doc.resolve(from)
  const $to = tr.doc.resolve(to)
  const isParagraph = (node: ProseMirrorNode | null) => node?.type === tr.doc.type.schema.nodes.paragraph
  const sameBlock = content.childCount === 1 && isParagraph(content.firstChild) && $from.parent.isTextblock && $from.sameParent($to)
    && (from < to || ($from.parentOffset > 0 && to < $to.end()))
  const start = sameBlock || openStart > 0 || (from < to && isParagraph($from.parent) && isParagraph(content.firstChild))
  const end = sameBlock || (from < to && isParagraph($to.parent) && isParagraph(content.lastChild))
  // 起点在一块的最开头：从这块前面换起，不留下一个空标题（replaceRange 只替正文段做这一步）。
  const atHead = !start && $from.parent.isTextblock && $from.parentOffset === 0 && (from < to || to < $to.end())
  const head = atHead ? $from.before() : from
  tr.replaceRange(head, from < to ? to : head, new Slice(content, Number(start), Number(end)))
}

/** 把文档变成 `next`，只动不一样的那一截：没变的地方光标、选区都留在原处。 */
export function replaceChanged(tr: Transform, next: ProseMirrorNode): void {
  const start = tr.doc.content.findDiffStart(next.content)
  if (start === null) return
  const end = tr.doc.content.findDiffEnd(next.content)!
  // 两头各数各的，重复的字会数重：重叠多少，终点就往后让多少。
  const overlap = Math.max(0, start - Math.min(end.a, end.b))
  tr.step(new ReplaceStep(start, end.a + overlap, next.slice(start, end.b + overlap)))
}

/** 没有编辑器时换掉正文里的一段。正文认不出、那一段的字已经不是原来的 → null，一个字都不动。 */
export function replaceSpan(body: unknown, span: TextSpan, blocks: readonly unknown[]): ReturnType<ProseMirrorNode['toJSON']> | null {
  const doc = parseRichText(body)
  if (!doc || !spanHolds(doc, span)) return null
  const tr = new Transform(doc)
  replaceWithBlocks(tr, span.from, span.to, new Slice(Fragment.from(blocks.map((block) => richTextSchema().nodeFromJSON(block))), 0, 0))
  return tr.doc.toJSON()
}
