import type { GenerationCanvasNode, TextWriting, TiptapDocJson } from '../model/generationCanvasTypes'
import { docToPlainText } from '../../../../electron/shared/canvas/textNodeBody'
import { markdownToTiptapContent } from '../../../../electron/shared/document/markdownToTiptap'
import { synchronousSha256 } from '../../../../electron/shared/synchronousSha256'
import { parseRichText, replaceSpan, spanHolds, type TextSpan } from '../../common/richTextContent'
import { readTextProcessPreset } from './textProcessPresets'

/**
 * 文本节点的三种写法：append 续写（默认）、replace 整篇重写、rewrite 改写选中的那段。
 *
 * 模型写的字怎么进正文，只有这个文件说了算：写的时候放在运行记录的 `writing` 里，正文一个字不动；
 * 写完、停下、断掉时 landWriting 并一次。节点有没有开着、项目在不在前台，都走这一条。
 */
export type TextGenMode = 'append' | 'replace' | 'rewrite'

export function getTextGenMode(node: Pick<GenerationCanvasNode, 'meta'>): TextGenMode {
  const mode = node.meta?.textGenMode
  return mode === 'replace' || mode === 'rewrite' ? mode : 'append'
}

export { docToPlainText }

/** Hash the exact plain text consumed by generation, without persisting another document. */
export function textDocumentDigest(doc?: TiptapDocJson): string {
  return `sha256-${synchronousSha256(docToPlainText(doc))}`
}

/** 创作者在节点里选的那段（TextDocumentNode 随选区写进 meta）。旧版本只存了字、没有位置，不算选了。 */
export function readTextSelection(meta: GenerationCanvasNode['meta']): TextSpan | null {
  const span = meta?.textGenSelection as Partial<TextSpan> | null | undefined
  return typeof span?.from === 'number' && typeof span.to === 'number' && typeof span.text === 'string' ? span as TextSpan : null
}

/** 正文里的块。末尾的空段是编辑器补的光标位，不算内容。 */
function bodyBlocks(body: TiptapDocJson | undefined): unknown[] {
  const blocks = [...(body?.content ?? [])]
  const blank = (block: unknown) => (block as { type?: string }).type === 'paragraph' && !(block as { content?: unknown[] }).content?.length
  while (blocks.length && blank(blocks[blocks.length - 1])) blocks.pop()
  return blocks
}

/** 正文连格式的指纹。编辑器补上默认属性、补一个空段，不算动过。 */
export function bodyFingerprint(body: TiptapDocJson | undefined): string {
  return `sha256-${synchronousSha256(JSON.stringify(bodyBlocks(parseRichText(body)?.toJSON() ?? body)))}`
}

/** 这次用哪种写法、字落到哪。选中改写要选的那段还在原处，不在就当续写；正文是空的，怎么写都是往后写。 */
export function planTextRun(node: Pick<GenerationCanvasNode, 'meta' | 'contentJson'>): { mode: TextGenMode; into: TextWriting['into'] } {
  // 加工框的预设（扩写 / 看图写描述 / 翻译 / 拆成多条）= 整篇重写成新的一版。
  const mode = readTextProcessPreset(node.meta) ? 'replace' : getTextGenMode(node)
  if (mode === 'replace') return { mode, into: bodyBlocks(node.contentJson).length ? 'whole' : 'end' }
  const span = mode === 'rewrite' ? readTextSelection(node.meta) : null
  const doc = span && parseRichText(node.contentJson)
  return span && doc && spanHolds(doc, span) ? { mode, into: span } : { mode: 'append', into: 'end' }
}

/** 这个节点上还没进正文的字：正在写的，或写完、停下以后没换上的（下一次运行起跑时清掉）。 */
export function pendingWriting(node: Pick<GenerationCanvasNode, 'runs'>): TextWriting | undefined {
  return node.runs?.find((run) => run.writing)?.writing
}

/** 起跑时放进运行记录的那一份。 */
export function startWriting(node: Pick<GenerationCanvasNode, 'meta' | 'contentJson'>): TextWriting {
  return { text: '', into: planTextRun(node).into, before: bodyFingerprint(node.contentJson) }
}

/**
 * 一次文本运行结束（写完 `finished`；停下、断掉不是），把收到的字并进**此刻**的正文。
 * 续写：收到多少接多少。会换掉原文的：写完了、原文（或选的那段）没动过才换，否则原文不动、字留在 `writing` 里给创作者看。
 */
export function landWriting(body: TiptapDocJson | undefined, writing: TextWriting, finished: boolean): { contentJson?: TiptapDocJson; writing?: TextWriting } {
  const blocks = markdownToTiptapContent(writing.text.trim())
  if (!blocks.length) return {}
  const { into } = writing
  if (into === 'end') return { contentJson: { type: 'doc', content: [...(bodyBlocks(body).length ? body!.content! : []), ...blocks] } }
  const replaced = !finished ? null
    : into !== 'whole' ? replaceSpan(body, into, blocks) as TiptapDocJson | null
    : bodyFingerprint(body) === writing.before ? { type: 'doc' as const, content: blocks } : null
  return replaced ? { contentJson: replaced } : { writing: { ...writing, ...(finished ? { done: true as const } : {}) } }
}
