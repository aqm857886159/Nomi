// 技能正文、模型介绍的 Markdown → HTML。
// 正文有一部分来自第三方仓库（配方原文），所以原文里的 HTML 一律转义成文字，不当标签渲染。
// 页面壳子自己已有 <h1> 大标题（技能页 hero / 资料小页标题 / 模型页 hero），
// 因此只省去正文最前面那一个文档标题（前面最多只有空白或前置说明引用块）；
// 正文里其余一级标题与二级标题一样渲染为 <h2> 带锚点，并收进左侧「本页目录」。
import { Marked } from 'marked'
import { escapeText } from '../shell.mjs'

// 锚点照 GitHub 的规矩起名：资料原文里的 `#标题` 链接就是按它写的，换一种起法就点不到。
const slugify = (text) => text
  .toLowerCase()
  .replace(/&[a-z0-9#]+;|[^\p{L}\p{N}\p{M}_\- ]/gu, '')
  .trim()
  .replace(/ /g, '-')

// parseInline 会把引号、&、尖括号等转成 HTML 实体；目录条目要还原成人看的纯文本，
// 外层模板再用 escapeText 转义输出，既不双重转义成 &quot;，也不会把字面 <b> 变成真实标签。
const HTML_ENTITIES = { '&quot;': '"', '&#39;': "'", '&apos;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' }
const decodeEntities = (text) => text.replace(/&(?:quot|#39|apos|lt|gt|amp);|&#(\d+);|&#x([0-9a-f]+);/gi, (match, dec, hex) => (
  dec ? String.fromCodePoint(Number(dec))
    : hex ? String.fromCodePoint(Number.parseInt(hex, 16))
      : HTML_ENTITIES[match.toLowerCase()] ?? match
))

// 原文里拿一排等号画的分隔线（Markdown 只认 --- / *** / ___，不认 ===），
// 放在词法层吃掉：孤立的一排等号不当成字，夹着标题的上一排等号也不会混进下方 Setext 标题里。
const equalsRuleExtension = {
  name: 'equalsRule',
  level: 'block',
  start(src) {
    return src.match(/^[ ]{0,3}={3,}[ \t]*(?:\r?\n|$)/m)?.index
  },
  tokenizer(src) {
    const match = /^[ ]{0,3}={3,}[ \t]*(?:\r?\n+|$)/.exec(src)
    if (!match) return undefined
    return { type: 'equalsRule', raw: match[0] }
  },
  renderer() {
    return ''
  },
}

/** 渲染一段 Markdown；返回 HTML 与二级标题目录。`idPrefix` 防止同页两段正文的锚点撞车。 */
export function renderMarkdown(markdown, { idPrefix = '', resolveLink = null, resolveCode = null } = {}) {
  const toc = []
  const used = new Map()
  const marked = new Marked({ gfm: true, breaks: false })
  marked.use({
    extensions: [equalsRuleExtension],
    renderer: {
      html({ text }) {
        return escapeText(text)
      },
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens)
        const plainHtml = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
        const level = depth === 1 ? 2 : depth
        const base = `${idPrefix}${slugify(plainHtml) || 'section'}`
        const count = used.get(base) ?? 0
        used.set(base, count + 1)
        const id = count ? `${base}-${count}` : base
        if (level === 2) toc.push({ id, text: decodeEntities(plainHtml) })
        return `<h${level} id="${id}">${inner}</h${level}>\n`
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens)
        if (resolveLink) {
          const custom = resolveLink({ href: href ?? '', title: title ?? '', inner })
          if (custom !== undefined) return custom
        }
        const external = /^https?:\/\//.test(href)
        const titleAttr = title ? ` title="${escapeText(title)}"` : ''
        return `<a href="${escapeText(href)}"${titleAttr}${external ? ' target="_blank" rel="noreferrer"' : ''}>${inner}</a>`
      },
      ...(resolveCode ? {
        codespan({ text }) {
          const custom = resolveCode(text)
          if (custom !== undefined) return custom
          return `<code>${escapeText(text)}</code>`
        },
      } : {}),
    },
  })
  const tokens = marked.lexer(markdown)
  // 只省去位于正文最前端的文档主标题（其前最多只有空白或前置说明引用块），避免与页面 <h1> 重复。
  const firstBodyIndex = tokens.findIndex((token) => token.type !== 'space' && token.type !== 'blockquote')
  if (firstBodyIndex >= 0 && tokens[firstBodyIndex].type === 'heading' && tokens[firstBodyIndex].depth === 1) {
    tokens.splice(firstBodyIndex, 1)
  }
  // 表格一律套上可横滑的外框（原文里的 HTML 已转义成文字，这里替换到的只会是渲染出来的表）。
  const html = marked.parser(tokens).replaceAll('<table>', '<div class="table-wrap"><table>').replaceAll('</table>', '</table></div>')
  return { html, toc }
}
