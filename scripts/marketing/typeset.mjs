// 排字的最后一步（主站和教程站共用）：页面生成完，把标题和表格过一遍，样子在 typeset.css。
//   1. 中文、日文没有空格，浏览器会在任何两个字之间断行。标题和表格里按词（Intl.Segmenter）插 <wbr>，配上 keep-all：
//      一行只在词和词之间断，「客户」不会拆成两行；表格一列最窄也放得下最长的那个词，「创作」竖不起来。
//      句尾的几个词不给断点：「主题先行」整个下去，不会只掉一个「先行」。
//      首屏那句和各段说明（SHORT_COPY）也这样排，只管中文：日文正文由浏览器按文节断（styles.mjs 的 auto-phrase），比按词断好。
//   2. 表格第一列都很短，就一行放完，不和别的列抢宽度。
//   3. 三列以上、格子里是话的普通表，手机上一行变一张小卡：第一格当标题，其余左边列名、右边内容，不左右滑、不切字。
//      四列以内、后面都是数的表（价格）不拆：手机上放得下，竖着一眼能比。
import { decodeEntities } from './html-scan.mjs'

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u
const WORDISH = /[\p{L}\p{N}ー]/u
const segmenters = new Map()
const segmenter = (lang) => segmenters.get(lang) ?? segmenters.set(lang, new Intl.Segmenter(lang, { granularity: 'word' })).get(lang)

const lettersIn = (text) => [...text].filter((char) => WORDISH.test(char)).length
/** 字符实体（&amp;）是一个字符，不拆开。 */
const wordsOf = (text, lang) => text.split(/(&#?\w+;)/).flatMap((part, index) => (index % 2 ? [part] : [...segmenter(lang).segment(part)].map(({ segment }) => segment)))
/**
 * 只插在两个词之间，标点前后不插：句子该在哪断行由浏览器按标点规则管。
 * 数字和单位（「15 秒」）不拆。标点后面单独一个字（「，只｜重做」「、谁｜要点头」）跟着下一个词走，不把它留在行尾。
 */
const joinWords = (words) => words.reduce((out, word, index) => {
  const before = [...out].at(-1) ?? ''
  const next = [...word][0] ?? ''
  if (word === ' ' && /\d$/.test(before) && [...(words[index + 1] ?? '')].length === 1) return `${out}\u00a0`
  const alone = [...(words[index - 1] ?? '')].length === 1 && !/[\p{L}\p{N}\sー]$/u.test(words[index - 2] ?? '')
  return out + (!alone && WORDISH.test(before) && WORDISH.test(next) && (CJK.test(before) || CJK.test(next)) ? '<wbr>' : '') + word
}, '')
/** 前面的括号、￥、# 跟着后面的词走。 */
const LEADS_NEXT = /^[（「『【《“‘(["'¥$#@≈~+-]+$/u

/** 收在一截里的几个词：空格换成不断行的，标点后面加一个零宽连接符。 */
const glueWords = (words) => words.map((word, index) => (/^\s+$/.test(word) ? '\u00a0' : CLOSES.test(word) && index < words.length - 1 ? `${word}\u2060` : word)).join('')
const CLOSES = /[，、。；：！？）」』】》…]$/u
const TAIL_WIDTH = 16

/**
 * 一段纯文字按词插断点。last = 这一格的最后一段：句尾凑够三个字的那几个词不给断点，不会只掉一两个字下来。
 * 不用 inline-block 的盒子包：浏览器对盒子不收行尾标点的空，均分断行也会算错。
 */
function breakAtWords(text, lang, last) {
  if (!CJK.test(text)) return text
  const words = wordsOf(text, lang)
  let start = words.length
  let letters = 0
  while (last && start > 0 && letters < 3) {
    start -= 1
    if (!words[start].startsWith('&')) letters += lettersIn(words[start])
  }
  while (start > 0 && LEADS_NEXT.test(words[start - 1])) start -= 1
  const tail = words.slice(start)
  if (widthOf(tail.join('')) > TAIL_WIDTH) return joinWords(words)
  return joinWords([...words.slice(0, start), glueWords(tail)])
}

const textOf = (html) => decodeEntities(html.replace(/<[^>]+>/g, '')).trim()
/** 标签原样留着，只改里面的字；change 的第二个参数：这是不是最后一段有字的。 */
function eachText(html, change) {
  const parts = html.split(/(<[^>]+>)/)
  const last = parts.findLastIndex((part, index) => !(index % 2) && lettersIn(part))
  return parts.map((part, index) => (index % 2 ? part : change(part, index === last))).join('')
}

/** 一个汉字算 2，一个字母算 1。 */
const widthOf = (text) => [...text].reduce((sum, char) => sum + (CJK.test(char) ? 2 : 1), 0)
const SHORT_LEAD = 20
const FIGURE = 10

const CELL = /<(t[hd])\b([^>]*)>([\s\S]*?)<\/\1>/g
const ROW = /<tr\b[^>]*>[\s\S]*?<\/tr>/g

/** 手机小卡里的一格：左边列名，右边内容。对比表也用它（library/common.mjs）。 */
export const labelledCell = ({ label, html, attrs = '' }) => html
  ? `<td${attrs} data-label="${label.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"><div>${html}</div></td>`
  : `<td${attrs}></td>`

function finishTable(table, lang) {
  const rows = table.match(ROW) ?? []
  const cellsOf = (row) => [...row.matchAll(CELL)].map((match) => textOf(match[3]))
  const heads = rows.length ? cellsOf(rows[0]) : []
  // 每一列最长的那一格有多宽
  const widths = rows.slice(1).map(cellsOf).reduce((most, cells) => cells.map((cell, index) => Math.max(most[index] ?? 0, widthOf(cell))), [])
  const cards = heads.length > 2 && widths.length > 0 && (heads.length > 4 || widths.slice(1).some((width) => width > FIGURE))
  const oneLineLead = widths[0] <= SHORT_LEAD && (cards || heads.length < 3)
  // 自己已经带类名的表（价格表、模型表、对比表）有自己的排法，这里只管断行。
  const plain = /^<table>/.test(table) && !/\b(?:row|col)span=/.test(table)
  const classes = plain ? [
    oneLineLead ? 'short-lead' : '',
    cards ? 'row-cards' : '',
  ].filter(Boolean).join(' ') : ''
  const body = table.replace(ROW, (row) => {
    let column = -1
    return row.replace(CELL, (_, tag, attrs, inner) => {
      column += 1
      // 一行放完的第一列不插断点：<wbr> 在 nowrap 里照样会断。
      const text = !column && classes.includes('short-lead') ? inner.trim() : eachText(inner.trim(), (part, last) => breakAtWords(part, lang, last))
      if (!classes.includes('row-cards') || tag !== 'td' || !column || !heads[column]) return `<${tag}${attrs}>${text}</${tag}>`
      return labelledCell({ label: heads[column], html: text, attrs })
    })
  })
  return classes ? body.replace('<table>', `<table class="${classes}">`) : body
}

/** 标题里带数字的连写词（30-second、GPT-4o）不从短横线后面断开。 */
const holdNumbered = (text) => text.replace(/\b(?:\w*\d\w*-|[A-Za-z]+-(?=\d))(?=\w)/g, '$&\u2060')

/** 标题下面那几句短话。长文章不收：一段好几行，断在哪都读得顺。typeset.css 和 probeSplitWords 用同一份名单。 */
const SHORT_COPY = /\bclass="(?:[^"]*\s)?(?:lede|body|section-intro)(?:\s[^"]*)?"/

export function typeset(html) {
  const lang = /<html\b[^>]*\blang="([a-z]+)/.exec(html)?.[1] ?? 'zh'
  return html
    .replace(/<table\b[\s\S]*?<\/table>/g, (table) => finishTable(table, lang))
    .replace(/(<h([1-4])\b[^>]*>)([\s\S]*?)(<\/h\2>)/g, (whole, open, level, inner, close) => (/\bvisually-hidden\b/.test(open) ? whole : `${open}${eachText(inner, (text, last) => breakAtWords(holdNumbered(text), lang, last))}${close}`))
    .replace(/(<p\b[^>]*>)([\s\S]*?)(<\/p>)/g, (whole, open, inner, close) => (lang === 'zh' && SHORT_COPY.test(open) ? `${open}${eachText(inner, (text, last) => breakAtWords(text, lang, last))}${close}` : whole))
}
