import { describe, expect, it } from 'vitest'

import { projectCanvasRead, MAX_CANVAS_TEXT_NODE_CHARACTERS } from '../agentCapabilities/canvasRead'
import { formatCanvasForAgent } from '../agentCapabilities/canvasReadCompact'
import { markdownToTiptapContent } from '../document/markdownToTiptap'
import { docToPlainText, textNodeBody, tiptapDocFromPlainText } from './textNodeBody'

describe('文本节点正文', () => {
  it('纯文本 → 文档 → 纯文本 往返不丢行，空行被丢掉（与下游拼接口径一致）', () => {
    expect(docToPlainText(tiptapDocFromPlainText('a\n\nb'))).toBe('a\nb')
  })

  const cell = (...texts: string[]) => ({ type: 'tableCell', content: texts.map((text) => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) })) })
  const read = (...content: unknown[]) => docToPlainText({ type: 'doc', content })

  it('表格一行一行读，格子之间一个制表符；空格子也占位，一格里分段、换行都用空格连', () => {
    const table = { type: 'table', content: [
      { type: 'tableRow', content: [cell('镜头'), cell('内容')] },
      { type: 'tableRow', content: [cell('1'), cell('林夏把旧船票', '放在石阶上')] },
      { type: 'tableRow', content: [cell('2'), { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '雨夜' }, { type: 'hardBreak' }, { type: 'text', text: '码头' }] }] }] },
      { type: 'tableRow', content: [cell('3'), cell('')] },
    ] }
    expect(read(table)).toBe('镜头\t内容\n1\t林夏把旧船票 放在石阶上\n2\t雨夜 码头\n3\t')
  })

  it.each([
    ['待办，带下一层', '- [ ] 买船票\n- [x] 订旅馆\n  - [ ] 靠江的房间', '买船票\n订旅馆\n靠江的房间'],
    ['列表，带下一层', '- 雨夜码头\n- 船舱\n  1. 船票\n  2. 红伞', '雨夜码头\n船舱\n船票\n红伞'],
    ['一条引用里两段', '> 她没有回头。\n>\n> 灯灭了。', '她没有回头。\n\n灯灭了。'],
    ['段内换行', '第一行  \n第二行', '第一行\n第二行'],
  ])('%s：一条一行，不粘在一起', (_name, markdown, text) => {
    expect(read(...markdownToTiptapContent(markdown))).toBe(text)
  })

  it.each([
    ['段落', '第一段。\n\n第二段。', '第一段。\n第二段。'],
    ['标题', '# 第一场\n\n雨。', '第一场\n雨。'],
    ['一段里的粗体、高亮', '她把**半张**==旧船票==塞回口袋。', '她把半张旧船票塞回口袋。'],
    ['代码', '```\n{\n  "a": 1\n}\n```', '{\n  "a": 1\n}'],
  ])('%s读出来和以前一字不差', (_name, markdown, text) => {
    expect(read(...markdownToTiptapContent(markdown))).toBe(text)
  })

  it('不认识的格式也读得出里面的字', () => {
    expect(read({ type: 'shotCard', content: [{ type: 'paragraph', content: [{ type: 'castTag', content: [{ type: 'text', text: '林夏' }] }, { type: 'text', text: '回头。' }] }] })).toBe('林夏回头。')
  })

  it('正文优先级：文档 > 最近一次生成结果文本 > 提示词', () => {
    expect(textNodeBody({ contentJson: tiptapDocFromPlainText('doc'), result: { text: 'r' }, prompt: 'p' })).toBe('doc')
    expect(textNodeBody({ result: { text: ' r ' }, prompt: 'p' })).toBe('r')
    expect(textNodeBody({ prompt: ' p ' })).toBe('p')
  })

  it('C16 空文档不复用旧结果或提示词，缺文档的旧节点仍可读', () => {
    const legacy = { result: { text: '旧稿' }, prompt: '只写夜景' }
    for (const contentJson of [{ type: 'doc' as const, content: [] }, tiptapDocFromPlainText(''), tiptapDocFromPlainText('  ')]) {
      expect(textNodeBody({ ...legacy, contentJson })).toBe('')
      expect(textNodeBody({ prompt: legacy.prompt, contentJson })).toBe('')
    }
    expect(textNodeBody({ ...legacy, contentJson: null })).toBe('旧稿')
  })
})

describe('canvas.read 给 Agent 文本节点正文', () => {
  const textNode = (text: string) => ({ id: 'n1', kind: 'text', title: '风格', contentJson: tiptapDocFromPlainText(text) })

  it('文本节点带正文；非文本节点不带 text 字段', () => {
    const read = projectCanvasRead({ nodes: [textNode('暖色逆光'), { id: 'n2', kind: 'image', prompt: 'p' }], edges: [], groups: [], selectedNodeIds: [] })
    expect(read.nodes[0]).toMatchObject({ text: '暖色逆光' })
    expect(read.nodes[0]).not.toHaveProperty('textTruncated')
    expect(read.nodes[1]).not.toHaveProperty('text')
  })

  it('超长正文截断并明说截断了', () => {
    const read = projectCanvasRead({ nodes: [textNode('字'.repeat(MAX_CANVAS_TEXT_NODE_CHARACTERS + 50))], edges: [], groups: [], selectedNodeIds: [] })
    const node = read.nodes[0]!
    expect(node.text!.length).toBe(MAX_CANVAS_TEXT_NODE_CHARACTERS)
    expect(node.text!.endsWith('…')).toBe(true)
    expect(node.textTruncated).toBe(true)
    expect(formatCanvasForAgent(read)).toContain('正文已截断')
  })

  it('选中的文本节点在摘要里展开整段正文，没选中的只给一行开头', () => {
    const long = '第一句。'.repeat(40)
    const selected = formatCanvasForAgent(projectCanvasRead({ nodes: [textNode(long)], edges: [], groups: [], selectedNodeIds: ['n1'] }))
    const unselected = formatCanvasForAgent(projectCanvasRead({ nodes: [textNode(long)], edges: [], groups: [], selectedNodeIds: [] }))
    expect(selected).toContain('文本正文')
    expect(selected).toContain(long)
    expect(unselected).not.toContain('文本正文')
    expect(unselected).toContain('text: 第一句。')
  })
})
