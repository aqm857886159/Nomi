import type { JSONContent } from '@tiptap/react'
import { encodeMention, parsePromptSegments } from './promptMentions'
import type { PromptReference } from './promptMentions'
import { isPromptCommand } from './promptCommand'

export function promptToContent(
  prompt: string,
  references: readonly string[] | readonly PromptReference[] = [],
): JSONContent {
  const segments = parsePromptSegments(prompt)
  const paragraphs: JSONContent[] = [{ type: 'paragraph', content: [] }]
  const pushInline = (node: JSONContent) => { (paragraphs[paragraphs.length - 1].content as JSONContent[]).push(node) }
  for (const seg of segments) {
    if (seg.type === 'mention') {
      const index = references.length && typeof references[0] === 'string'
        ? (references as readonly string[]).indexOf(seg.url)
        : -1
      const reference = typeof references[0] === 'string'
        ? (index >= 0 ? { url: seg.url, kind: 'image' as const, index: index + 1 } : null)
        : (references as readonly PromptReference[]).find((candidate) => candidate.url === seg.url)
      pushInline({
        type: 'assetMention',
        attrs: {
          url: seg.url,
          index: reference ? reference.index : null,
          ...(reference?.kind && reference.kind !== 'image' ? { kind: reference.kind } : {}),
        },
      })
      continue
    }
    seg.value.split('\n').forEach((line, index) => {
      if (index > 0) paragraphs.push({ type: 'paragraph', content: [] })
      if (line) pushInline({ type: 'text', text: line })
    })
  }
  return {
    type: 'doc',
    content: paragraphs.map((p) => {
      const inline = p.content as JSONContent[]
      return inline.length ? { type: 'paragraph', content: inline } : { type: 'paragraph' }
    }),
  }
}

/** Preserve hard breaks (Shift+Enter) and paragraph breaks in both node and Agent drafts. 「/帮写 …」那一段不是提示词，跳过。 */
export function contentToPrompt(content: JSONContent): string {
  return (content.content ?? []).map(paragraph => (paragraph.content ?? []).map(node =>
    node.type === 'assetMention' ? encodeMention(String(node.attrs?.url ?? ''))
      : node.type === 'hardBreak' ? '\n' : isPromptCommand(node.marks) ? '' : node.text ?? '',
  ).join('')).join('\n')
}
