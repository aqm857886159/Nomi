// 技能正文、模型介绍的 Markdown → HTML。
// 正文有一部分来自第三方仓库（配方原文），所以原文里的 HTML 一律转义成文字，不当标签渲染。
// 二级、三级标题带锚点，并把二级标题收成目录（技能页左侧的「本页目录」）。
import { Marked } from 'marked'
import { escapeText } from '../shell.mjs'

// 锚点照 GitHub 的规矩起名：资料原文里的 `#标题` 链接就是按它写的，换一种起法就点不到。
const slugify = (text) => text
  .toLowerCase()
  .replace(/&[a-z0-9#]+;|[^\p{L}\p{N}\p{M}_\- ]/gu, '')
  .trim()
  .replace(/ /g, '-')

/** 渲染一段 Markdown；返回 HTML 与二级标题目录。`idPrefix` 防止同页两段正文的锚点撞车。 */
export function renderMarkdown(markdown, { idPrefix = '', resolveLink = null, resolveCode = null } = {}) {
  const toc = []
  const used = new Map()
  const marked = new Marked({ gfm: true, breaks: false })
  marked.use({
    renderer: {
      html({ text }) {
        return escapeText(text)
      },
      // 原文里拿一排等号画的线，Markdown 不认，会当成一段字；页面自己有分隔线，不画第二道。
      paragraph: ({ text }) => /^=+$/.test(text.trim()) ? '' : false,
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens)
        const plain = inner.replace(/<[^>]+>/g, '')
        if (depth === 1) return ''
        const base = `${idPrefix}${slugify(plain) || 'section'}`
        const count = used.get(base) ?? 0
        used.set(base, count + 1)
        const id = count ? `${base}-${count}` : base
        if (depth === 2) toc.push({ id, text: plain })
        return `<h${depth} id="${id}">${inner}</h${depth}>\n`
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
  // 表格一律套上可横滑的外框（原文里的 HTML 已转义成文字，这里替换到的只会是渲染出来的表）。
  const html = marked.parse(markdown).replaceAll('<table>', '<div class="table-wrap"><table>').replaceAll('</table>', '</table></div>')
  return { html, toc }
}
