// 官网底子的两把尺子（check-site-layout.mjs 用）：
//   1. 样式里只许写名字：字、颜色、圆角、间距、宽度的数只活在 scripts/marketing/tokens.css。字只有一种写法：font: var(--type-…)，大小、粗细、行距、字距、字体一个都不许单写。
//      扫的是构建产物里真正发给浏览器的 <style> 和 style=、svg 属性，不扫生成器源码（CSS 散在十来个模块里，`#add` 这种锚点会误报）。
//   2. 整页量一遍：1440 宽时字号 ≤6 种、主内容左边线 ≤2 条、右边线 1 条、居中的字落在页面正中、整宽画面上面那段字居中、同一行卡片标题齐平、大标题不带句号；390 宽没有吸住不放的目录、开头的图不超过半屏、一问一答的短说明不从一截中间折、整宽画面上面的字不是有的居中有的靠左。
//      左右摇（390 横向溢出）由 check-site-orphan-lines.mjs 逐页量，不在这里写第二遍。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const TOKENS_FILE = 'scripts/marketing/tokens.css'
export const siteTokensCss = () => fs.readFileSync(path.join(repoRoot, TOKENS_FILE), 'utf8')

export const MAX_FONT_SIZES = 6
export const MAX_LEFT_EDGES = 2
export const MAX_RIGHT_EDGES = 1
export const EDGE_TOLERANCE_PX = 4
export const CARD_TITLE_TOLERANCE_PX = 2

/** 字的写法：正文这几步随便用；标题那三步只由 tokens.css 自己给 h1、h2、.t-display、.t-big、.t-title。 */
const TEXT_STEP = /^var\(--type-(?:lead|subtitle|body|body-strong|control|caption|caption-strong|code)\)$/
const TITLE_STEPS = /--type-(?:display|big|title)\b|--font-title\b/
/** 标题那款字用在哪些地方：tokens.css 里用了它的每一条规则，是大字还是小一号的标题。切字（marketing/fonts.mjs）照这份收，不另列一份。 */
export function titleSelectors(css = siteTokensCss()) {
  const list = []
  postcss.parse(css).walkDecls((decl) => {
    if (decl.prop.startsWith('--') || !TITLE_STEPS.test(decl.value)) return
    for (const selector of decl.parent.selectors) {
      const [, name, not = ''] = /^([a-z][a-z\d]*|\.[\w-]+)(?::where\(:not\((\.[\w-]+)\)\))?$/.exec(selector) ?? []
      if (!name) throw new Error(`${TOKENS_FILE}：用标题那款字的「${selector}」收字时看不懂，写成一个标签名或一个 class`)
      list.push({ name, not, big: !decl.value.includes('--type-title') })
    }
  })
  return list
}
const TYPE_PARTS = { 'font-size': '字号', 'line-height': '行高', 'font-weight': '粗细', 'letter-spacing': '字距', 'font-family': '字体' }

const NAMED = /^(?:inherit|initial|unset|revert|normal|none|auto|0|transparent|currentcolor)$/i
const RAW_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|(?<![\w-])(?:white|black|gr[ae]y|silver|red|blue|green|yellow|orange|purple|pink|gold|navy|teal|beige|ivory)(?![\w-])/i
const RAW_LENGTH = /(?<![\w.-])-?(?:\d+\.?\d*|\.\d+)(?:px|rem|em|ch|ex|vw|vh|svh|dvh|lvh|vmin|vmax|pt|cm|mm|in)\b/gi
const SPACING = /^(?:margin|padding)(?:-|$)|^(?:gap|row-gap|column-gap|grid-gap)$|^scroll-(?:margin|padding)/
const WIDTH = /^(?:max-width|min-width|width|inline-size|max-inline-size|min-inline-size|flex-basis|flex|grid-template-columns|grid-auto-columns|columns|column-width)$/
/** 1px 是一根线，不是一档间距；视口单位只许写进 calc / min 里配合轨道用。 */
const HAIRLINE = new Set(['1px', '-1px'])

function rawLengths(value) {
  return (value.replace(/url\([^)]*\)/g, '').match(RAW_LENGTH) ?? []).filter((n) => !HAIRLINE.has(n) && !/^-?0(?:\.0+)?[a-z]+$/i.test(n))
}

/** 一条声明里有没有现取的数；没有返回空串，有就返回哪一类。 */
export function rawValueKind(prop, value) {
  const name = prop.toLowerCase()
  const text = value.trim()
  if (name === 'src' || name === 'content' || name === 'unicode-range' || NAMED.test(text)) return ''
  if (RAW_COLOR.test(text.replace(/url\([^)]*\)/g, '').replace(/"[^"]*"|'[^']*'/g, ''))) return '颜色'
  if (name === 'font') return TITLE_STEPS.test(text) ? '标题那款字用错地方' : TEXT_STEP.test(text) ? '' : '字没用名字'
  if (name in TYPE_PARTS) return TYPE_PARTS[name]
  if (/radius$/.test(name)) return text.split(/[\s/]+/).every((part) => /^(?:var\(--radius-[\w-]+\)|0|50%|inherit)$/.test(part)) ? '' : '圆角'
  if (SPACING.test(name)) return rawLengths(text).length ? '间距' : ''
  if (WIDTH.test(name)) return rawLengths(text.replace(/\b100(?:vw|vh|svh|dvh)\b/g, '')).length ? '宽度' : ''
  if (name.startsWith('--') && /size|text|radius|space|gap|width|track/.test(name)) return rawLengths(text).length ? '另起的数' : ''
  return ''
}

/** 扫一段 CSS。`tokens` 是 tokens.css 原文：原样出现的那一份先拿掉，剩下的只许写名字。 */
export function rawStyleValues(css, { tokens = siteTokensCss() } = {}) {
  const problems = []
  const rest = css.replaceAll(tokens, '')
  postcss.parse(rest).walkDecls((decl) => {
    let owner = decl.parent
    while (owner && owner.type !== 'rule' && owner.type !== 'atrule') owner = owner.parent
    // 字体换上之前的顶替字：那些百分比是量出来的字形数据，不是一档字号。
    if (owner?.type === 'atrule' && owner.name === 'font-face') return
    // 看不见的占位（读屏文字、藏起来的表头）写 1px / -1px 是固定写法，由 1px 那条放行。
    const kind = rawValueKind(decl.prop, decl.value)
    if (kind) problems.push({ kind, selector: owner?.selector ?? `@${owner?.name ?? ''}`, declaration: `${decl.prop}: ${decl.value}` })
  })
  return problems
}

const STYLE_TAG = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
const STYLE_ATTR = /\sstyle=(?:"([^"]*)"|'([^']*)')/gi
const SVG_ATTR = /\s(fill|stroke|stop-color|flood-color|color|font-size)=(?:"([^"]*)"|'([^']*)')/gi

/** 一页真正发给浏览器的样式里现取的数：<style>、style=、svg 上的颜色和字号。脚本与 noscript 不算。 */
export function rawPageStyles(html, { tokens = siteTokensCss() } = {}) {
  const problems = []
  const sheets = [...html.matchAll(STYLE_TAG)].map((match) => match[1])
  if (!sheets.some((css) => css.includes(tokens))) problems.push({ kind: '没用底子', selector: '<style>', declaration: `页面没有带上 ${TOKENS_FILE}` })
  for (const css of sheets) problems.push(...rawStyleValues(css, { tokens }))
  const body = html.replace(STYLE_TAG, '').replace(/<script\b[\s\S]*?<\/script>/gi, '')
  for (const match of body.matchAll(STYLE_ATTR)) {
    for (const item of rawStyleValues(`x{${(match[1] ?? match[2]).replaceAll('&quot;', '"')}}`, { tokens })) problems.push({ ...item, selector: 'style=' })
  }
  for (const match of body.matchAll(SVG_ATTR)) {
    const value = match[2] ?? match[3]
    const kind = rawValueKind(match[1], value)
    if (kind) problems.push({ kind, selector: `svg ${match[1]}=`, declaration: `${match[1]}="${value}"` })
  }
  return problems
}

/** 浏览器里跑：整页量字号、左右边线、同行卡片标题、手机上吸住不放的目录。自带全部依赖，直接传给 page.evaluate。 */
export function probeFoundation({ edges = true, phone = false } = {}) {
  const vw = document.documentElement.clientWidth
  const shown = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  const distinctTops = (rects) => rects.filter((rect, i) => !rects.slice(0, i).some((other) => Math.abs(other.top - rect.top) < rect.height / 2)).length
  const label = (el) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : ''}`

  // 字号：看得见的每一段字的计算字号；svg 里的字按画出来的大小算。
  const sizes = new Map()
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement
    // 字标是一个标，不是一档字。
    if (!node.textContent.trim() || !el || el.closest('script,style,noscript,template,.wordmark') || !shown(el)) continue
    const box = el.getBoundingClientRect()
    if (box.width <= 1 || box.height <= 1 || box.bottom < 0) continue
    let size = Number.parseFloat(getComputedStyle(el).fontSize)
    const svg = el.closest('svg')
    if (svg && el.getScreenCTM) size = Math.round(size * el.getScreenCTM().a)
    size = Math.round(size * 10) / 10
    if (!sizes.has(size)) sizes.set(size, `${label(el)}「${node.textContent.trim().slice(0, 16)}」`)
  }

  // 标题用标题那款字，别处不用；标题里夹的小字（日期、标签）不许带着标题的字距。
  const face = (value) => value.split(',')[0].replace(/["']/g, '').trim()
  const titleFace = face(getComputedStyle(document.documentElement).getPropertyValue('--font-title'))
  const wrongFace = []
  if (titleFace) for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg,script,style,noscript,template,.wordmark') || ![...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) || !shown(el)) continue
    const style = getComputedStyle(el)
    const titled = face(style.fontFamily) === titleFace
    // 标题里另起一档的小字（中文名旁边的英文名）是说明，不是标题；目录（nav）的头也不是。
    const title = el.closest('nav') ? null : el.closest('h1,h2,.t-big,.t-title')
    const aside = title && title !== el && Number.parseFloat(style.fontSize) < Number.parseFloat(getComputedStyle(title).fontSize)
    if (titled !== Boolean(title && !aside)) wrongFace.push({ el: label(el), text: el.textContent.trim().slice(0, 20), titled })
    else if (!titled && Number.parseFloat(style.letterSpacing)) wrongFace.push({ el: label(el), text: el.textContent.trim().slice(0, 20), spaced: true })
  }

  // 边线：从 main 往下走。占满整屏的往里走；带框、带底、图和表是一块；字块、列表和单个按钮只算左边；一行几块只算这一行的外框，
  // 其中有一块占到这行一半以上（目录旁的正文）再走进去。目录、面包屑、绝对定位的不算主内容。
  const left = []
  const right = []
  const center = []
  const MEDIA = new Set(['IMG', 'SVG', 'VIDEO', 'IFRAME', 'CANVAS', 'PICTURE', 'TABLE'])
  const clear = (color) => color === 'transparent' || /^rgba\(.*,\s*0\)$/.test(color)
  const boxed = (el, style) => MEDIA.has(el.tagName.toUpperCase())
    || !clear(style.backgroundColor)
    || (Number.parseFloat(style.borderLeftWidth) > 0 && Number.parseFloat(style.borderRightWidth) > 0 && !clear(style.borderLeftColor))
  const hasOwnText = (el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())
  const add = (list, at, el) => list.push({ at: Math.round(at * 10) / 10, el: label(el) })
  const walk = (el) => {
    if (!shown(el)) return
    const style = getComputedStyle(el)
    const box = el.getBoundingClientRect()
    if (box.width <= 1 || box.height <= 1 || style.position === 'absolute' || style.position === 'fixed' || el.tagName === 'NAV') return
    if (style.display.startsWith('inline')) return
    const innerLeft = box.left + Number.parseFloat(style.paddingLeft)
    const innerRight = box.right - Number.parseFloat(style.paddingRight)
    const full = box.width >= vw - 2
    if (/^(?:A|BUTTON|INPUT|SELECT)$/.test(el.tagName) && box.height <= 64) { add(left, box.left, el); return }
    if (!full && boxed(el, style)) { add(left, box.left, el); add(right, box.right, el); return }
    // 居中的字和跟在它后面的那排按钮没有左边线，看的是它们落没落在页面正中。左对齐的页面里单独居中一排按钮，照旧算多一条线。
    const centredButtons = style.display === 'flex' && style.justifyContent === 'center' && el.previousElementSibling && getComputedStyle(el.previousElementSibling).textAlign === 'center'
    if (!full && (style.textAlign === 'center' || centredButtons)) { add(center, (innerLeft + innerRight) / 2, el); return }
    if (!full && (hasOwnText(el) || /^(?:H[1-6]|P)$/.test(el.tagName))) { add(left, el.tagName === 'BLOCKQUOTE' ? box.left : innerLeft, el); return }
    const kids = [...el.children].filter((kid) => shown(kid) && !/^(?:absolute|fixed)$/.test(getComputedStyle(kid).position))
    // 一行里有没有左右并排的两块（不看书写次序：图文互换过左右的也是一行）；多列的格子哪怕只放了一张卡，也按格子的外框算。
    const boxes = kids.map((kid) => kid.getBoundingClientRect())
    const row = (style.display === 'grid' && style.gridTemplateColumns.split(' ').length > 1)
      || (/grid|flex/.test(style.display) && boxes.some((a) => boxes.some((b) => b.left >= a.right - 1 && b.top < a.bottom && b.bottom > a.top)))
    if (row && !full) {
      add(left, innerLeft, el); add(right, innerRight, el)
      for (const kid of kids) {
        const kidBox = kid.getBoundingClientRect()
        // 并排的卡是这一行自己的格子，不是另一条线；目录旁的正文才走进去。
        if (kidBox.width > (innerRight - innerLeft) * 0.55 && kidBox.width < innerRight - innerLeft - 1 && !boxed(kid, getComputedStyle(kid))) walk(kid)
      }
      return
    }
    // 列表的圆点是缩进，不是一条新的线：整个列表按它自己的外框算。
    if (/^(?:UL|OL|DL|BLOCKQUOTE|DETAILS)$/.test(el.tagName)) { add(left, box.left, el); return }
    for (const kid of kids) walk(kid)
  }
  const main = document.querySelector('main')
  if (edges && main) for (const kid of main.children) walk(kid)

  // 字下面直接是整宽的画面：量这些字居没居中（用户 12-31 看首屏：「为什么不居中 感觉怪怪的」）。
  // 字在画面旁边、画面在字上面的不管；自己带标题的是卡片，不是画面；自己带画面的是上一张卡，不是说明。
  const overPicture = []
  if (main && (edges || phone)) for (const wrap of main.querySelectorAll('.wrap')) {
    const wrapStyle = getComputedStyle(wrap)
    const room = wrap.clientWidth - Number.parseFloat(wrapStyle.paddingLeft) - Number.parseFloat(wrapStyle.paddingRight)
    const kids = [...wrap.children].filter(shown)
    kids.forEach((kid, index) => {
      const words = kids[index - 1]
      const picture = kid.matches('img,video') ? kid : kid.querySelector('img,video')
      if (!words || !picture || !shown(picture) || picture.getBoundingClientRect().width < room * 0.85) return
      if (kid.querySelector('h2,h3,h4') || words.querySelector('img,video')) return
      const text = words.matches('h1,h2,h3,p') ? words : words.querySelector(':scope > :is(h1, h2, h3)')
      if (text && kid.getBoundingClientRect().top >= text.getBoundingClientRect().bottom) overPicture.push({ el: label(text), text: text.textContent.trim().slice(0, 20), centred: getComputedStyle(text).textAlign === 'center' })
    })
  }

  // 大标题（h1、h2）不带句号：句尾、一行的行尾、中日文句中都不许有。技能页正文是别人的原文，照抄不改，不算；U.S. 这种缩写不算。
  const quoted = /^(?:\/(?:en|ja))?\/skills\//.test(location.pathname) ? '.prose' : 'template'
  const stops = [...document.querySelectorAll('h1,h2')].filter((el) => !el.closest(quoted)).filter((el) => {
    const parts = [el, ...el.children].map((part) => part.textContent.trim())
    return /[。．]/.test(parts[0]) || parts.some((part) => part.endsWith('.') && !/(?:[A-Za-z]\.){2,}$/.test(part))
  }).map((el) => ({ el: label(el), text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40) }))

  // 同一行的卡片：同样写法的兄弟块上沿齐时，各自第一个标题也要齐。
  const titles = []
  for (const parent of (main ?? document.body).querySelectorAll('*')) {
    const display = getComputedStyle(parent).display
    if (!/grid|flex/.test(display) || !shown(parent)) continue
    const rows = new Map()
    for (const kid of parent.children) {
      if (!shown(kid)) continue
      const heading = kid.matches('h2,h3,h4') ? null : kid.querySelector('h2,h3,h4')
      if (!heading || !shown(heading)) continue
      const key = `${kid.tagName}.${kid.className}|${Math.round(kid.getBoundingClientRect().top)}`
      rows.set(key, [...(rows.get(key) ?? []), heading.getBoundingClientRect().top])
    }
    for (const tops of rows.values()) if (tops.length > 1) titles.push({ el: label(parent), delta: Math.max(...tops) - Math.min(...tops) })
  }

  // 手机上还吸着的大块（目录压正文）：顶栏和横向一条的不算。
  const stuck = [...(main ?? document.body).querySelectorAll('*')].filter((el) => {
    if (!shown(el) || getComputedStyle(el).position !== 'sticky') return false
    return el.getBoundingClientRect().height > 96
  }).map(label)

  // 一页开头的图：手机上超过半屏，打开就只剩一张图，看不见这页是什么。
  const tallHero = [...document.querySelectorAll('.page-hero img')].filter(shown)
    .map((el) => ({ el: label(el.parentElement), height: Math.round(el.getBoundingClientRect().height) }))
    .filter(({ height }) => height > innerHeight / 2)

  // 一问一答的短说明（问号后面还有话），和首屏大标题下那句：一截（到问号、句号为止）一行放得下，就不许折成两行。
  // 不看用没用现成零件，只量画出来占几行；长文（.prose）里的问句照常折。
  const splitTurns = []
  for (const el of (main ?? document.body).querySelectorAll('p')) {
    const text = el.textContent
    if (!(/[?？]\s*[^\s?？]/.test(text) || el.matches('.home-hero .lede')) || el.closest('.prose') || !shown(el)) continue
    const letters = []
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = texts.nextNode(); node; node = texts.nextNode()) for (let i = 0; i < node.length; i += 1) letters.push([node, i])
    const style = getComputedStyle(el)
    const room = el.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
    for (const { 0: turn, index } of text.matchAll(/\S(?:[^？！。?!.]|[?!.](?!\s|$))*[？！。?!.]*/g)) {
      const range = document.createRange()
      range.setStart(...letters[index])
      const [lastNode, lastAt] = letters[index + turn.trimEnd().length - 1]
      range.setEnd(lastNode, lastAt + 1)
      const rects = [...range.getClientRects()].filter((rect) => rect.width > 0)
      const lines = distinctTops(rects)
      const width = rects.reduce((sum, rect) => sum + rect.width, 0)
      if (lines > 1 && width <= room) splitTurns.push({ el: label(el), text: turn.trim(), lines })
    }
  }

  return { sizes: [...sizes].map(([size, where]) => ({ size, where })).sort((a, b) => a.size - b.size), left, right, center, middle: vw / 2, wrongFace, overPicture, stops, titles, stuck, tallHero, splitTurns }
}

/** 把相差不超过容差的边归成一条线：返回 [{ at, el, count }]。 */
export function distinctEdges(points, tolerance = EDGE_TOLERANCE_PX) {
  const lines = []
  for (const point of [...points].sort((a, b) => a.at - b.at)) {
    const last = lines.at(-1)
    if (last && point.at - last.at <= tolerance) last.count += 1
    else lines.push({ at: point.at, el: point.el, count: 1 })
  }
  return lines
}

/** 量到的数判红：每条说清哪一页、多了什么、是谁。 */
export function foundationProblems(page, probe, { phone = false } = {}) {
  const problems = []
  if (phone) {
    for (const { el, height } of probe.tallHero) problems.push(`${page} @390px：开头那张图 ${el} 高 ${height}px，超过半屏，打开页面只看得见一张图`)
    for (const { el, text, lines } of probe.splitTurns) problems.push(`${page} @390px：${el} 里「${text}」一行放得下却折成 ${lines} 行（用 shell.mjs 的 renderTurns，只在两截之间断）`)
    const left = probe.overPicture.filter(({ centred }) => !centred)
    if (left.length < probe.overPicture.length) for (const { el, text } of left) problems.push(`${page} @390px：${el}「${text}」靠左，同一页别的段落在整宽画面上面是居中的（字那一块加 words，叠成一列就跟着居中）`)
    for (const el of probe.stuck) problems.push(`${page} @390px：${el} 还吸在屏幕上，会压住正文（手机上要跟着正文走）`)
    return problems
  }
  if (probe.sizes.length > MAX_FONT_SIZES) problems.push(`${page}：字号 ${probe.sizes.length} 种（最多 ${MAX_FONT_SIZES}）：${probe.sizes.map(({ size, where }) => `${size}px ${where}`).join('、')}`)
  for (const { el, text, titled, spaced } of probe.wrongFace) problems.push(`${page}：${el}「${text}」${spaced ? '带着标题的字距' : titled ? '用了标题那款字，它不是标题' : '是标题，却没用标题那款字'}（标题用 h1、h2 或 t-big、t-title，别处不用）`)
  const lefts = distinctEdges(probe.left)
  const rights = distinctEdges(probe.right)
  const list = (lines) => lines.map(({ at, el, count }) => `${at}px ×${count} ${el}`).join('、')
  if (lefts.length > MAX_LEFT_EDGES) problems.push(`${page}：主内容左边线 ${lefts.length} 条（最多 ${MAX_LEFT_EDGES}）：${list(lefts)}`)
  if (rights.length > MAX_RIGHT_EDGES) problems.push(`${page}：主内容右边线 ${rights.length} 条（最多 ${MAX_RIGHT_EDGES}）：${list(rights)}`)
  for (const { at, el } of distinctEdges(probe.center)) if (Math.abs(at - probe.middle) > EDGE_TOLERANCE_PX) problems.push(`${page}：${el} 居中却落在 ${at}px，页面正中是 ${probe.middle}px`)
  for (const { el, text } of probe.overPicture.filter(({ centred }) => !centred)) problems.push(`${page}：${el}「${text}」下面是整宽的画面，字要居中（那一段加 centered）`)
  for (const { el, text } of probe.stops) problems.push(`${page}：大标题 ${el}「${text}」带句号（展示大字不带句号：句尾去掉，句中改逗号或换行）`)
  for (const { el, delta } of probe.titles) if (delta > CARD_TITLE_TOLERANCE_PX) problems.push(`${page}：${el} 同一行的标题高低差 ${delta.toFixed(1)}px（最多 ${CARD_TITLE_TOLERANCE_PX}px）`)
  return problems
}
