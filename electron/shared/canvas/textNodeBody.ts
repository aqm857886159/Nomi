// 文本节点正文的唯一「读成文字 / 写成文档」口（渲染层与主进程共用）。
//
// 读：下游拼进提示词的、Agent 在 canvas.read 里看到的、界面上以后要显示的，都是同一个 textNodeBody() 的结果——
// 「说的 = 摆的」（铁律⑩）靠它只有一份来保证。
// 写：Agent 写正文（setNodeText）与画布拖入文本都用 tiptapDocFromPlainText 建文档，不各自拼 JSON。
export type TiptapDocShape = { type: 'doc'; content?: unknown[] }

type DocNode = { type?: string; text?: string; content?: DocNode[] }

/**
 * 把 Tiptap 文档拍平成纯文本（数据层，不需要 editor）。分法照 HTML 标准的 innerText：
 * 每个装字的块一行（列表项、待办项里的也是），软换行是换行，表格一行就是一行、格子之间一个制表符。空的块不留。
 */
export function docToPlainText(doc?: TiptapDocShape | null): string {
  const lines = (node: DocNode): string[] => {
    const children = Array.isArray(node?.content) ? node.content : []
    if (node?.type === 'tableRow') return [children.map((cell) => lines(cell).join(' ').replace(/\n/g, ' ')).join('\t')]
    if (children.some((child) => typeof child?.text === 'string')) return [inlineText(node).trim()]
    return children.flatMap(lines)
  }
  return lines(doc as DocNode).filter((line) => line.trim()).join('\n')
}

function inlineText(node: DocNode): string {
  if (typeof node?.text === 'string') return node.text
  return node?.type === 'hardBreak' ? '\n' : (Array.isArray(node?.content) ? node.content : []).map(inlineText).join('')
}

/** 纯文本 → Tiptap 文档：一行一个段落。 */
export function tiptapDocFromPlainText(text: string): TiptapDocShape {
  const lines = text ? text.split(/\r?\n/) : ['']
  return {
    type: 'doc',
    content: lines.map((line) => ({
      type: 'paragraph',
      ...(line ? { content: [{ type: 'text', text: line }] } : {}),
    })),
  }
}

type TextBodySource = {
  contentJson?: TiptapDocShape | null
  result?: { text?: unknown } | null
  prompt?: unknown
}

/** 文本节点「对下游来说的正文」：文档 > 最近一次生成结果文本 > 提示词。 */
export function textNodeBody(node: TextBodySource): string {
  // 删除最后一个字仍有文档。只有没有文档的旧节点才从结果或提示词读正文。
  if (node.contentJson?.type === 'doc') return docToPlainText(node.contentJson)
  const resultText = typeof node.result?.text === 'string' ? node.result.text.trim() : ''
  if (resultText) return resultText
  return typeof node.prompt === 'string' ? node.prompt.trim() : ''
}
