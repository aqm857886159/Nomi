// 中文「可以断行的词边界」唯一一份：官网生成插 <wbr>（scripts/marketing/phrase-breaks.mjs）、App 的 PhraseText 组件、
// 换行量具判词中断行（scripts/lib/phraseBreakJudge.mjs）三处共用，所以「生成时说能断的地方」与「量具认的词边界」不会分叉。
// 写成 .mjs（+ .d.mts 类型）：node 脚本、Playwright 与渲染进程都能直接 import 这一份，不另存副本。
//
// 一个边界要两家都同意才算：
//   · Google BudouX（Apache-2.0，简体中文模型）——短语级切分，但常把双字词拆开（「中|断」「节|点」）；
//   · Intl.Segmenter('zh')（平台自带的 ICU 词典）——词典词不拆（中断、节点、列表），但会把「重|启」「装|好」切碎。
// 只取交集：宁可少一个断点，也不把一个词拆到两行。两个都不自写。
import { loadDefaultSimplifiedChineseParser } from 'budoux'

const budoux = loadDefaultSimplifiedChineseParser()
const icu = new Intl.Segmenter('zh', { granularity: 'word' })

/** 文字里允许断行的偏移集合（偏移 k 表示断在第 k-1 与第 k 个字符之间）。 */
export function phraseBoundaries(text) {
  const fromBudoux = new Set()
  let offset = 0
  for (const phrase of budoux.parse(text)) fromBudoux.add((offset += phrase.length))
  const out = new Set()
  for (const { index } of icu.segment(text)) if (index > 0 && fromBudoux.has(index)) out.add(index)
  return out
}

/** 按词边界切开（每段是一个不可再断的短语）；没有任何边界就是原文一段。 */
export function phraseSplit(text) {
  const cuts = [...phraseBoundaries(text)].sort((a, b) => a - b)
  const parts = []
  let from = 0
  for (const cut of cuts) { parts.push(text.slice(from, cut)); from = cut }
  parts.push(text.slice(from))
  return parts
}
