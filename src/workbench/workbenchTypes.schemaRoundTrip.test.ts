import { describe, expect, it } from 'vitest'
import { Editor, generateText, type JSONContent } from '@tiptap/core'
import { Fragment, type Mark, type MarkType, type Node as ProseMirrorNode, type NodeType } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { RICH_TEXT_CONTENT_EXTENSIONS } from './common/useNomiRichTextEditor'
import { markdownToTiptapContent } from '../../electron/shared/document/markdownToTiptap'
import { documentPlainText, normalizeWorkbenchContentJson, unreadDocumentContent, writeDocumentContent } from '../../electron/shared/document/documentContent'

// 文稿「存盘即归一」的合同：编辑器认得的每一种块、标记、属性，归一之后都还是它，也不会被当成「读不懂」。
// 清单不手写：从编辑器自己登记的 schema 里取，每一种造一块、每个属性都给一个不是默认的值。新接一个扩展而没教会归一化，
// 这里就红，而不是等创作者重开文稿才发现内容没了（链接曾漏在这里，保存后整条丢失）。
const editor = new Editor({ element: null, extensions: RICH_TEXT_CONTENT_EXTENSIONS, content: { type: 'doc', content: [{ type: 'paragraph' }] } })
const { schema } = editor

/** 每个属性都给一个不是默认的值：归一漏带哪一个，比出来就不一样。 */
function nonDefaultAttrs(type: NodeType | MarkType): Record<string, unknown> {
  return Object.fromEntries(Object.entries(type.spec.attrs ?? {}).map(([name, { default: value }]) => [
    name, typeof value === 'number' ? value + 1 : typeof value === 'boolean' ? !value : `${value ?? ''}x`,
  ]))
}

/** 把一个节点放进它在正文里待得住的位置（单元格进表格、列表项进列表、行内的进段落）。 */
function inDocument(node: ProseMirrorNode): ProseMirrorNode {
  const wrappers = schema.nodes.doc.contentMatch.findWrapping(node.type)
  if (!wrappers) throw new Error(`正文里放不下 ${node.type.name}`)
  const doc = schema.nodes.doc.create(null, [...wrappers].reverse().reduce((inner, wrapper) => wrapper.create(null, inner), node))
  doc.check()
  return doc
}

function sample(type: NodeType, marks: readonly Mark[] = []): ProseMirrorNode {
  if (type.isText) return schema.text('字', marks)
  const node = type.createAndFill(nonDefaultAttrs(type), type.inlineContent ? schema.text('字') : null, marks)
  if (!node) throw new Error(`造不出 ${type.name}`)
  return node
}

const markSamples = Object.values(schema.marks).map((type) => type.create(nonDefaultAttrs(type)))
const nodeTypes = Object.values(schema.nodes).filter((type) => type.name !== 'doc')
const inlineTypes = nodeTypes.filter((type) => type.isInline)

const EVERY_KIND: ReadonlyArray<readonly [string, ProseMirrorNode]> = [
  ...nodeTypes.map((type) => [`块·${type.name}`, inDocument(sample(type))] as const),
  ...inlineTypes.flatMap((type) => markSamples.map((mark) => [`标记·${mark.type.name} 在 ${type.name} 上`, inDocument(sample(type, [mark]))] as const)),
]
const json = (node: ProseMirrorNode): JSONContent => node.toJSON() as JSONContent

describe('编辑器认得的每一种内容，存盘后都还在', () => {
  it.each(EVERY_KIND)('%s', (_name, node) => {
    expect(schema.nodeFromJSON(normalizeWorkbenchContentJson(json(node))).toJSON()).toEqual(json(node))
    expect(unreadDocumentContent(json(node))).toBeNull()
  })

  // 模型一段一段写进来，每一刻的半截 Markdown 都会交给编辑器；有一刻不认得，那一刻节点就写不了字。
  it.each([
    ['待办套待办、待办里有代码和表格', '- [ ] a\n  - [x] b\n    - [ ] c\n- [ ] d\n\n  ```js\n  x\n  ```\n- [ ] e\n\n  | a | b |\n  | --- | --- |\n  | 1 | 2 |'],
    ['列表开头是引用、标题、代码、表格', '- > a\n- # b\n- ```\n  c\n  ```\n- | a | b |\n  | --- | --- |\n  | 1 | 2 |'],
    ['引用里有列表、待办、表格', '> - a\n>   1. b\n> - [ ] c\n>\n> | a | b |\n> | --- | --- |\n> | 1 |  |'],
    ['表格里有格式、换行、缺格、多格', '| ==a== | **b** |\n| --- | --- |\n| `1` | [2](https://example.com) |\n| 1<br>2 |\n| 1 | 2 | 3 |'],
    ['混在一起', '# 第一集\n\n林夏==攥着==~~旧~~船票。  \n![图](https://example.com/a.png)\n\n---\n\n1. [ ] 买船票\n2. 订旅馆\n\n<div>灯</div>'],
  ])('写到一半的每一刻编辑器都认得：%s', (_name, markdown) => {
    const unread = Array.from({ length: markdown.length }, (_, index) => markdown.slice(0, index + 1)).filter((text) => {
      const content = markdownToTiptapContent(text)
      try { if (content.length) schema.nodeFromJSON({ type: 'doc', content }).check(); return false } catch { return true }
    })
    expect(unread).toEqual([])
  })

  it('竖着合并单元格之后留下的那一行空行也还在', () => {
    const { table, tableRow, tableCell } = schema.nodes
    const merged = schema.nodes.doc.create(null, table.create(null, [tableRow.create(null, tableCell.createAndFill({ rowspan: 2 })), tableRow.create()]))
    expect(schema.nodeFromJSON(normalizeWorkbenchContentJson(json(merged))).toJSON()).toEqual(json(merged))
    expect(unreadDocumentContent(json(merged))).toBeNull()
  })
})

/** 同一份内容，里面某一种的名字换成今天不认识的：以后版本加了新东西、拿到这一版来打开，就是这个样子。 */
function renamed(value: unknown, name: string): unknown {
  if (Array.isArray(value)) return value.map((item) => renamed(item, name))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === 'type' && item === name ? 'addedLater' : renamed(item, name)]))
}

describe('不认识的内容绝不悄悄丢', () => {
  it.each(nodeTypes.map((type) => type.name))('不认识的块（形状像 %s）：报出来', (name) => {
    const node = inDocument(sample(schema.nodes[name]))
    expect(unreadDocumentContent(renamed(json(node), name))).not.toBeNull()
  })

  it.each(Object.keys(schema.marks))('不认识的标记（形状像 %s）：字照常显示，报出来', (name) => {
    const content = renamed(json(inDocument(sample(schema.nodes.text, [schema.marks[name].create(nonDefaultAttrs(schema.marks[name]))]))), name)
    expect(documentPlainText(content)).toBe('字')
    expect(unreadDocumentContent(content)).toMatchObject({ extent: 'part' })
  })

  it('认得的块上多了不认识的属性：报出来，说得出在哪', () => {
    expect(unreadDocumentContent({ type: 'doc', content: [{ type: 'paragraph' }, { type: 'paragraph', attrs: { addedLater: 1 }, content: [{ type: 'text', text: '字' }] }] }))
      .toEqual({ extent: 'part', path: 'contentJson.content[1].attrs.addedLater' })
  })

  it.each([
    ['缺失', undefined], ['空', null], ['空串', ''], ['空对象', {}], ['没有块', { type: 'doc' }], ['空的正文', { type: 'doc', content: [] }],
    ['空的一段', { type: 'doc', content: [{ type: 'paragraph', attrs: { addedLater: null }, content: [{ type: 'text', text: '' }] }] }],
  ])('还没写过（%s）不算读不懂', (_name, content) => {
    expect(unreadDocumentContent(content)).toBeNull()
    expect(documentPlainText(content)).toBe('')
  })

  it.each([
    ['别的形状', { schema: 'later/2', blocks: [{ text: '字' }] }], ['一串块', [{ type: 'paragraph' }]], ['数字', 7],
    ['块不是一串', { type: 'doc', content: { 0: { type: 'paragraph' } } }], ['一块都不认识、也没有字', { type: 'doc', content: [{ type: 'addedLater', attrs: { text: '字' } }] }],
  ])('整份读不懂（%s）', (_name, content) => {
    expect(unreadDocumentContent(content)).toMatchObject({ extent: 'whole' })
  })

  it('整段纯文字读得懂：按换行分段，一个字不少，不算读不懂', () => {
    const content = '第一场\n\n  林岚不敢回头。\r\n雨越下越大。'
    expect(unreadDocumentContent(content)).toBeNull()
    expect(generateText(normalizeWorkbenchContentJson(content), RICH_TEXT_CONTENT_EXTENSIONS, { blockSeparator: '\n' })).toBe('第一场\n\n  林岚不敢回头。\n雨越下越大。')
  })
})

describe('同一段 Markdown，关着项目写和开着写存下来逐字段相同', () => {
  // 关着写没有编辑器经手；开着写由编辑器自己插（它替每个块补默认属性、在末尾留空段），存盘再归一。
  const before = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '前' }] }] }
  const writtenInEditor = (content: string) => {
    const state = EditorState.create({ doc: schema.nodeFromJSON(before), plugins: editor.extensionManager.plugins })
    return state.apply(state.tr.insert(state.doc.content.size, Fragment.fromJSON(schema, markdownToTiptapContent(content))))
  }
  it.each([
    ['标题', '# 一\n\n###### 六'], ['一段两行，带标记', '一**粗**`码`\n==亮==_斜_'], ['无序列表', '- 甲\n- 乙'], ['有序列表', '3. 甲\n4. 乙'],
    ['待办', '- [ ] 甲\n- [x] 乙'], ['表格，带空格子', '| 镜 | 秒 |\n| --- | --- |\n| 01 | |'], ['引用，带空行', '> 甲\n>\n> 乙'], ['空引用', '>'],
    ['代码', '```\nCUT TO:\n```'], ['空代码', '```\n```'], ['分隔线', '---'],
  ])('%s', (_name, content) => {
    const closed = writeDocumentContent(before, { operation: 'append', content })
    expect(JSON.parse(JSON.stringify(closed))).toStrictEqual(normalizeWorkbenchContentJson(writtenInEditor(content).doc.toJSON()))
  })
})

describe('正文取文字：和编辑器自己的取法逐字相同', () => {
  const editorText = (content: JSONContent) => generateText(content, RICH_TEXT_CONTENT_EXTENSIONS, { blockSeparator: '\n' }).trim()
  const paragraph = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] })

  it.each(EVERY_KIND)('%s', (_name, node) => {
    const content = { type: 'doc', content: [paragraph('前'), ...json(node).content!, paragraph('后')] }
    expect(documentPlainText(content)).toBe(editorText(content))
    expect(documentPlainText(content)).toMatch(/^前\n[^]*后$/)
  })

  it('几种连成一篇：列表套列表、两行两列的表格、夹着空段', () => {
    const cell = (text: string): JSONContent => ({ type: 'tableCell', content: [paragraph(text)] })
    const item = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content })
    const content = { type: 'doc', content: [
      ...EVERY_KIND.flatMap(([, node]) => [...json(node).content!, { type: 'paragraph' }]),
      { type: 'bulletList', content: [item(paragraph('外'), { type: 'orderedList', content: [item(paragraph('里'))] }), item(paragraph('又一条'))] },
      { type: 'table', content: [{ type: 'tableRow', content: [cell('一'), cell('二')] }, { type: 'tableRow', content: [cell('三'), cell('四')] }] },
    ] }
    expect(documentPlainText(content)).toBe(editorText(content))
  })
})
