// 中文断行判据（node 侧）：换行必须落在词边界（phraseBoundaries）（或标点 / 空格旁）上，落在词中间判红。
// 浏览器里的量具 `probeOrphanLines('breaks')` 只交出渲染文字和换行偏移，分词由这里做，
// 与官网生成阶段（scripts/marketing/phrase-breaks.mjs）插 <wbr> 用同一个 phraseBoundaries，所以「生成时说能断的地方」与「量具认的词边界」不会分叉。
import { phraseBoundaries } from '../../electron/shared/phraseBoundaries.mjs'

/**
 * 唯一允许豁免「断词」判据的类（只减不增；宿主元素带 data-phrase-exempt="<类>"）：
 * - streaming：模型流式输出中的文字，边流边切不现实（完成后按段落 / 列表项走 PhraseText）；
 * - lab-note：设计实验室自己的标注，不是产品界面。
 * 第三类「用户可编辑区」（要的是用户打的原字，不能插断点）不在这张表里：量具在选块时就按选择器排除了
 * contenteditable / pre / code / kbd（scripts/lib/orphanLineProbe.mjs），不需要宿主自己标。
 * 写了别的类名一律不豁免。
 */
export const PHRASE_EXEMPT_KINDS = Object.freeze(['streaming', 'lab-note'])

const IDEOGRAPH = /[㐀-鿿]/

/** 一个多行块里落在词中间的换行：[{ before, after }]（各取换行点前后 4 个字）。 */
export function midWordBreaks({ text, breaks }) {
  const boundaries = phraseBoundaries(text)
  return breaks
    .filter((k) => IDEOGRAPH.test(text[k - 1]) && IDEOGRAPH.test(text[k]) && !boundaries.has(k))
    .map((k) => ({ before: text.slice(Math.max(0, k - 4), k), after: text.slice(k, k + 4) }))
}

/** 把 probe('breaks') 的结果转成与孤字同形的违例（orphanKey 取 lastLine，所以把「前|后」放那里）。 */
export function midWordHits(blocks) {
  return blocks.filter((block) => !PHRASE_EXEMPT_KINDS.includes(block.exempt)).flatMap((block) => midWordBreaks(block).map(({ before, after }) => ({
    midWord: true, shortLabel: false, longBlock: false,
    width: block.width, tag: block.tag, className: block.className, lines: block.lines,
    lastLine: `${before}｜${after}`, text: block.text.slice(0, 60),
  })))
}
