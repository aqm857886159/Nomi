// 富文本粘贴清洗：把网页 / Excel / Word 剪贴板里的脏 HTML 交给 DOMPurify 按白名单洗成安全语义结构。
// 结果与「Word 粘贴保真」的诚实边界对齐：保语义结构、表格与安全图片，剥离脚本、危险协议、mso-*、内联样式与空段落。
import DOMPurify from 'dompurify'

/** 允许保留的语义标签（小写；div/span 不在白名单，由 DOMPurify 自动拍平并保留子内容）。 */
const ALLOWED_TAGS = [
  'p', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'ins', 'code',
  'ul', 'ol', 'li',
  'blockquote', 'pre',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'a', 'img',
]

/** 允许保留的属性。colspan/rowspan 保留合并单元格，colwidth 保留列宽。 */
const ALLOWED_ATTR = ['href', 'title', 'src', 'alt', 'colspan', 'rowspan', 'colwidth']

/** 仅放行常见光栅图片 data URI，拦掉 data:text/html 与 data:image/svg+xml。 */
const SAFE_IMAGE_DATA_URI = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);/i

/**
 * 清洗粘贴 HTML：安全清洗完全由 DOMPurify 负责，再清理 Word 残留的空块。
 * 入口给 ProseMirror 的 `editorProps.transformPastedHTML` 用；空结果返回 ''。
 */
export function sanitizePastedHtml(html: string): string {
  if (!html) return ''
  const body = DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    ALLOWED_NAMESPACES: ['http://www.w3.org/1999/xhtml'],
    RETURN_DOM: true,
  })
  if (!body) return ''

  body.querySelectorAll('img[src]').forEach((img) => {
    const src = Array.from(img.getAttribute('src') ?? '').filter((ch) => ch.charCodeAt(0) > 0x20).join('')
    if (/^data:/i.test(src) && !SAFE_IMAGE_DATA_URI.test(src)) img.removeAttribute('src')
  })

  // 移除 Word 残留的空内容块（如 <p>&nbsp;</p>；\s 覆盖普通空格与 nbsp）。
  body.querySelectorAll('p, h1, h2, h3, h4, h5, h6').forEach((node) => {
    const text = (node.textContent || '').replace(/\s/g, '')
    if (!text && !node.querySelector('img')) node.remove()
  })

  return body.innerHTML.trim()
}
