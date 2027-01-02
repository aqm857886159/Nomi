// 富文本粘贴清洗：把网页 / Excel / Word 剪贴板里的脏 HTML 洗成 Nomi 编辑器能解析的干净语义结构。
//
// 背景：Tiptap 的 ProseMirror DOMParser 已能解析粘贴的 <table>（Excel 框选）、<h1>/<p>/<ul> 等
// 语义标签，但它会原样带进 Word / Excel 的一堆脏东西——`mso-*` 前缀属性、内联 `style`、`class`、
// 分节符、SmartArt、批注等，以及网页剪贴板里潜伏的 `javascript:` / `data:text/html` / mXSS 载荷。
//
// 清洗策略（白名单，交给 DOMPurify）：只保留语义标签与基础属性，其余一律剥离。
// 结果与「Word 粘贴保真」的诚实边界对齐：保结构（标题/段落/列表/表格与合并单元格/安全链接与光栅图片），
// 不保字体/字号/颜色/页眉页脚/内联样式（见 docs/设计理念）。
import DOMPurify from 'dompurify'

/**
 * 允许保留的语义标签（小写）。
 * div / span 刻意不进白名单：DOMPurify 默认 KEEP_CONTENT=true，会自动拍平容器标签并保留子内容
 * （顺手剥掉 Word 换页/分节符的空 span 与多余包装 div）。
 */
const ALLOWED_TAGS = [
  'p', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'ins', 'code',
  'ul', 'ol', 'li',
  'blockquote', 'pre',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'a', 'img',
]

/** 允许保留的属性（跨所有标签）。colspan/rowspan 让 Excel 合并单元格能保留；colwidth 保留列宽。 */
const ALLOWED_ATTR = ['href', 'title', 'src', 'alt', 'colspan', 'rowspan', 'colwidth']

/** 仅放行常见光栅图片 data URI，拦掉 data:text/html 与可嵌脚本的 data:image/svg+xml。 */
const SAFE_IMAGE_DATA_URI = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);/i

/**
 * 清洗粘贴 HTML：安全过滤（标签/属性白名单、URI 协议校验、mXSS 防护、Office 命名空间剥离）完全交由 DOMPurify，
 * 再移除 Word 常见的纯空内容块。入口给 ProseMirror 的 `editorProps.transformPastedHTML` 用；
 * 空文档或清洗后为空时返回 ''（让 ProseMirror 走默认纯文本）。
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

  // DOMPurify 默认允许 img 使用任意 data: URI；此处把非光栅图片 data: 剥掉，防 data:text/html 与 svg 载荷。
  body.querySelectorAll('img[src]').forEach((img) => {
    const src = Array.from(img.getAttribute('src') ?? '').filter((ch) => ch.charCodeAt(0) > 0x20).join('')
    if (/^data:/i.test(src) && !SAFE_IMAGE_DATA_URI.test(src)) img.removeAttribute('src')
  })

  // 移除空内容块（Word 常有一串空 <p>&nbsp;</p> 或 <p><o:p>&nbsp;</o:p></p>；\s 覆盖普通空格与 nbsp）。
  body.querySelectorAll('p, h1, h2, h3, h4, h5, h6').forEach((node) => {
    const text = (node.textContent || '').replace(/\s/g, '')
    if (!text && !node.querySelector('img')) node.remove()
  })

  return body.innerHTML.trim()
}
