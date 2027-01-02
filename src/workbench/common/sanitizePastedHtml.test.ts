// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { sanitizePastedHtml } from './sanitizePastedHtml'

/**
 * 攻击样例取自 Cure53 DOMPurify 官方测试集（test/fixtures/expect.js）的典型 XSS / mXSS / 协议绕过载体。
 * 在换上 DOMPurify 之前，旧手写白名单会放行多条（见本分支记录）。
 */
describe('sanitizePastedHtml — XSS / mXSS 防护（DOMPurify 官方测试载体）', () => {
  it.each([
    ['javascript: 链接', '<a href="javascript:alert(1)">click</a>'],
    ['实体编码 javascript: 链接', '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;:alert(1)">click</a>'],
    ['空白/控制符混淆 javascript: 链接', '<a href=" \t\njava\tscript:alert(1)">click</a>'],
    ['vbscript: 链接', '<a href="vbscript:msgbox(1)">click</a>'],
    ['javascript: 图片 src', '<img src="javascript:alert(1)" alt="x">'],
    ['data:text/html 链接', '<a href="data:text/html,<script>alert(1)</script>">click</a>'],
    ['data:text/html 图片 src', '<img src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">'],
    ['行内 script 标签与正文', '<p>ok</p><script>alert(1)</script>'],
    ['style 标签与 CSS 注入正文', '<style>body{background:url(javascript:alert(1))}</style><p>ok</p>'],
    ['img onerror 事件属性', '<img src="https://example.com/a.png" onerror="alert(1)">'],
    ['svg onload 与内嵌 script', '<svg onload="alert(1)"><script>alert(1)</script></svg><p>ok</p>'],
    ['iframe javascript: 载荷', '<iframe src="javascript:alert(1)">fallback</iframe><p>ok</p>'],
    ['noscript 属性逃逸 mXSS', '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>'],
    ['math+style 注释逃逸 mXSS', '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">'],
    ['form+math+style 嵌套 mXSS', '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>'],
  ])('拦住 %s', (_label, payload) => {
    const out = sanitizePastedHtml(payload)
    // 解析成真实 DOM 复核：不许出现危险标签、事件属性、危险协议或 script/style 残留正文。
    const doc = new DOMParser().parseFromString(out, 'text/html')
    expect(doc.querySelector('script, style, iframe, svg, math, object, embed, form')).toBeNull()
    expect(out).not.toMatch(/javascript:|vbscript:|data:text\/html|onerror\s*=|onload\s*=/i)
    for (const el of doc.querySelectorAll('[href], [src]')) {
      const raw = el.getAttribute('href') ?? el.getAttribute('src') ?? ''
      const uri = Array.from(raw).filter((ch) => ch.charCodeAt(0) > 0x20).join('')
      expect(uri).not.toMatch(/^(?:javascript|vbscript):|^data:(?!image\/(?:png|jpe?g|gif|webp|avif|bmp);)/i)
    }
    expect(doc.body.textContent ?? '').not.toContain('alert(1)')
    expect(doc.body.textContent ?? '').not.toContain('background:url')
  })
})

describe('sanitizePastedHtml — 正常排版、表格与图片保真', () => {
  it('保留标题、段落、行内样式、列表、引用、代码块，剥离内联 style/class/mso 属性', () => {
    const wordHtml = `
      <h1 class="MsoTitle" style="color:red;mso-bidi-font-size:18pt">第一章</h1>
      <p class="MsoNormal" style="mso-margin-top-alt:auto">正文 <strong>加粗</strong> <em>斜体</em> <u>下划线</u> <s>删除线</s> <code>code()</code></p>
      <p>&nbsp;</p>
      <span>&nbsp;</span>
      <ul><li style="margin:0">条目一</li><li>条目二</li></ul>
      <blockquote><p>引用</p></blockquote>
      <pre><code>const x = 1</code></pre>
    `
    const out = sanitizePastedHtml(wordHtml)
    expect(out).toContain('<h1>第一章</h1>')
    expect(out).toContain('<strong>加粗</strong>')
    expect(out).toContain('<em>斜体</em>')
    expect(out).toContain('<u>下划线</u>')
    expect(out).toContain('<s>删除线</s>')
    expect(out).toContain('<code>code()</code>')
    expect(out).toContain('<ul><li>条目一</li><li>条目二</li></ul>')
    expect(out).toContain('<blockquote><p>引用</p></blockquote>')
    expect(out).not.toMatch(/class=|style=|mso-/i)
    expect(out).not.toMatch(/<p>\s*(&nbsp;|\u00a0)?\s*<\/p>/)
  })

  it('保留 Excel 表格结构与合并单元格属性（colspan/rowspan/colwidth）', () => {
    const excelHtml = `
      <table border="1" style="border-collapse:collapse">
        <thead><tr><th colspan="2" colwidth="120" align="center">镜头表</th></tr></thead>
        <tbody><tr><td rowspan="2" valign="top">S1</td><td>开场</td></tr></tbody>
      </table>
    `
    const out = sanitizePastedHtml(excelHtml)
    const doc = new DOMParser().parseFromString(out, 'text/html')
    const th = doc.querySelector('th')
    const td = doc.querySelector('td')
    expect(th?.getAttribute('colspan')).toBe('2')
    expect(th?.getAttribute('colwidth')).toBe('120')
    expect(th?.getAttribute('align')).toBeNull()
    expect(td?.getAttribute('rowspan')).toBe('2')
    expect(td?.getAttribute('valign')).toBeNull()
    expect(doc.querySelector('table')?.getAttribute('style')).toBeNull()
  })

  it('保留安全链接与正常图片（https 与 data:image）', () => {
    const html = `
      <p><a href="https://example.com/a?x=1" title="参考" target="_blank">参考</a> <a href="mailto:hi@example.com">邮件</a></p>
      <p><img src="https://example.com/frame.png" alt="静帧" width="640"></p>
      <p><img src="data:image/png;base64,iVBORw0KGgo=" alt="内嵌图"></p>
    `
    const out = sanitizePastedHtml(html)
    const doc = new DOMParser().parseFromString(out, 'text/html')
    const links = Array.from(doc.querySelectorAll('a'))
    expect(links[0]?.getAttribute('href')).toBe('https://example.com/a?x=1')
    expect(links[0]?.getAttribute('title')).toBe('参考')
    expect(links[1]?.getAttribute('href')).toBe('mailto:hi@example.com')
    const imgs = Array.from(doc.querySelectorAll('img'))
    expect(imgs).toHaveLength(2)
    expect(imgs[0]?.getAttribute('src')).toBe('https://example.com/frame.png')
    expect(imgs[0]?.getAttribute('alt')).toBe('静帧')
    expect(imgs[1]?.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=')
  })

  it('空字符串或纯空段落返回空串', () => {
    expect(sanitizePastedHtml('')).toBe('')
    expect(sanitizePastedHtml('<p>&nbsp;</p><p>   </p>')).toBe('')
  })
})
