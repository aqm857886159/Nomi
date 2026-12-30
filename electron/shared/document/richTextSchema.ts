import { getSchema, markInputRule, markPasteRule, type AnyExtension, type JSONContent } from '@tiptap/core'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import type { Node as ProseMirrorNode, Schema } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'

import { SurfacePortWireError } from '../surfacePortBinding'
import { unreadDocumentContent } from './documentContent'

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

// 只清掉旧稿行内的空字。不能用展示用的归一结果写回，它会给损坏的列表等补上子块。
function withoutEmptyText(node: JSONContent): JSONContent {
  if (!Array.isArray(node?.content)) return node
  const inline = node.type && richTextSchema().nodes[node.type]?.inlineContent
  const kept = inline ? node.content.filter(child =>
    child?.type !== 'text' || child.text !== '' || Object.keys(child).some(key => key !== 'text' && key !== 'type'),
  ) : node.content
  return { ...node, content: kept.map(withoutEmptyText) }
}

/** Return precisely the script blocks that passed the editor's check. Canvas text has its own append contract. */
export function assertWritableScript(body: unknown): JSONContent {
  const original = body as JSONContent
  if (original?.type === 'doc' && !unreadDocumentContent(original)) {
    if (parseRichText(editorDocumentContent(original))) return original
    const cleaned = withoutEmptyText(original)
    if (parseRichText(editorDocumentContent(cleaned))) return cleaned
  }
  throw new SurfacePortWireError('document_read_only')
}
