// 中文只在短语边界断行：官网 / 文档站生成阶段的唯一一道处理（运行时零成本）。
// 分词边界取 Google BudouX 与平台 Intl.Segmenter 的交集（electron/shared/phraseBoundaries.mjs，不自写）；每个边界标成 <wbr>，
// 配合 body 的 `word-break: keep-all`（CJK 只在空格 / 标点 / <wbr> 处断行），再由 `text-wrap: balance` 在这些点里求均衡。
// 一个块里被 <strong> / <a> 等行内标签切开的文字当作一整段分词（上下文不丢，「属<strong>硬约束</strong>」不会被拆成「硬约 | 束」）。
// 不碰 script / style / pre / code / title / textarea / 注释 / 标签属性，所以复制出来的文字、结构化数据、代码块都不带多余字符（<wbr> 不是字符）。
import { phraseBoundaries } from '../../electron/shared/phraseBoundaries.mjs'

const CJK = /[㐀-鿿豈-﫿]/
const OPAQUE = /^<(script|style|pre|code|title|textarea)\b/i
const TOKEN = /<(script|style|pre|code|title|textarea)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->|<[^>]*>|[^<]+/gi
const UNIT = /&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);|[\s\S]/gi
const INLINE_TAGS = new Set(['a', 'b', 'strong', 'em', 'i', 'span', 'mark', 'small', 'sub', 'sup', 'abbr', 'u', 's', 'del', 'ins', 'cite', 'q', 'time', 'wbr', 'bdi', 'bdo', 'data', 'dfn', 'var', 'kbd', 'samp'])
const PLACEHOLDER = '￼'
const ASCII_WORD = /[A-Za-z0-9]/

// 「·」分隔的元数据行（时长 · 4K · 有声音 · 可接 xx）：每一项内部的空格换成不换行空格，「·」贴在前一项末尾，只剩分隔符处能断行。
// 只认每一项都是短文字的行（≤ 40 字符）；正文里偶然出现的「·」不动。
const DOT_LIST = /\s+·\s+/
export function metaListText(text) {
  if (!DOT_LIST.test(text)) return null
  const items = text.split(DOT_LIST)
  if (items.some((item) => item.trim().length > 40)) return null
  return items.map((item) => item.replace(/(?<=\S) (?=\S)/g, ' ')).join(' · ')
}

function insertBreaks(tokens, run) {
  const units = run.flatMap((entry) => entry.units.map((unit) => ({ entry, unit })))
  const full = units.map(({ unit }) => (unit.length > 1 ? PLACEHOLDER : unit)).join('')
  if (!CJK.test(full)) return
  const boundaries = phraseBoundaries(full)
  const pieces = new Map(run.map((entry) => [entry, []]))
  units.forEach(({ entry, unit }, index) => {
    const prev = full[index - 1]
    const next = full[index]
    // 只在 CJK 一侧插：两边都是英文 / 数字（Kie.ai、2K）的边界不动，空白处本来就能断。
    if (boundaries.has(index) && !/\s/.test(prev) && !/\s/.test(next) && !(ASCII_WORD.test(prev) && ASCII_WORD.test(next))) pieces.get(entry).push('<wbr>')
    pieces.get(entry).push(unit)
  })
  for (const entry of run) if (!entry.opaque) tokens[entry.index] = pieces.get(entry).join('')
}

export function phraseBreakHtml(html) {
  const tokens = html.match(TOKEN) ?? []
  let run = []
  let parentTag = ''
  const flush = () => { if (run.length) insertBreaks(tokens, run); run = [] }
  tokens.forEach((token, index) => {
    if (token.startsWith('<!--')) return
    if (OPAQUE.test(token)) {
      // 行内的 code 等整块不动，但在分词文本里按字数占位，上下文不断。
      if (/^<code\b/i.test(token)) run.push({ index: -1, units: (token.replace(/<[^>]*>/g, '').match(UNIT) ?? []).map(() => PLACEHOLDER), opaque: true })
      else flush()
      return
    }
    if (token.startsWith('<')) {
      const name = /^<\/?([a-z0-9-]+)/i.exec(token)?.[1]?.toLowerCase()
      parentTag = token.startsWith('</') ? '' : (name ?? '')
      if (!name || !INLINE_TAGS.has(name)) flush()
      return
    }
    // 标题里的「 · 」是标题自己的标点（「第 2 步 · 把……」），不是元数据行。
    const meta = /^h[1-6]$/.test(parentTag) ? null : metaListText(token)
    if (meta !== null) { tokens[index] = meta; flush(); return }
    run.push({ index, units: token.match(UNIT) })
  })
  flush()
  return tokens.join('')
}
