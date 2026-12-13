// 中文断行判据（node 侧）：换行必须落在词边界（phraseBoundaries）（或标点 / 空格旁）上，落在词中间判红。
// 浏览器里的量具 `probeOrphanLines('breaks')` 只交出渲染文字和换行偏移，分词由这里做，
// 与官网生成阶段（scripts/marketing/phrase-breaks.mjs）插 <wbr> 用同一个 phraseBoundaries，所以「生成时说能断的地方」与「量具认的词边界」不会分叉。
import { phraseBoundaries } from '../../electron/shared/phraseBoundaries.mjs'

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
  return blocks.flatMap((block) => midWordBreaks(block).map(({ before, after }) => ({
    midWord: true, shortLabel: false, longBlock: false,
    width: block.width, tag: block.tag, className: block.className, lines: block.lines,
    lastLine: `${before}｜${after}`, text: block.text.slice(0, 60),
  })))
}
