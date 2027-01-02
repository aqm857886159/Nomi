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

  it('真实 Excel 框选剪贴板（CF_HTML + 合并单元格 + mso 样式）原样保留表格与合并结构', () => {
    const excelClipboard = `
      <html xmlns:v="urn:schemas-microsoft-com:vml"
            xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:x="urn:schemas-microsoft-com:office:excel"
            xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta name=ProgId content=Excel.Sheet>
        <style>
          tr { mso-height-source:auto; }
          col { mso-width-source:auto; }
          .xl65 { mso-style-parent:style0; font-weight:700; text-align:center; border:.5pt solid windowtext; }
          .xl66 { mso-number-format:"\\@"; vertical-align:middle; }
        </style>
      </head>
      <body>
        <!--StartFragment-->
        <table border=0 cellpadding=0 cellspacing=0 width=360 style='border-collapse:collapse;table-layout:fixed;width:270pt'>
          <colgroup>
            <col width=80 style='mso-width-source:userset;width:60pt'>
            <col width=140 style='mso-width-source:userset;width:105pt'>
            <col width=140 style='mso-width-source:userset;width:105pt'>
          </colgroup>
          <thead>
            <tr height=24 style='height:18.0pt'>
              <th colspan="3" colwidth="360" class="xl65" style="background:#D9E1F2">第一幕分镜表</th>
            </tr>
          </thead>
          <tbody>
            <tr height=21 style='height:15.75pt'>
              <td rowspan="2" class="xl66" style="mso-ignore:colspan">镜头 01</td>
              <td class="xl65">雨夜街道全景</td>
              <td class="xl66">3s</td>
            </tr>
            <tr height=21 style='height:15.75pt'>
              <td class="xl66">人物推门特写</td>
              <td class="xl66">2s</td>
            </tr>
          </tbody>
        </table>
        <!--EndFragment-->
      </body>
      </html>
    `
    const out = sanitizePastedHtml(excelClipboard)
    const doc = new DOMParser().parseFromString(out, 'text/html')
    expect(out).not.toMatch(/mso-|xl65|xl66|style=|class=|border-collapse/i)
    expect(doc.querySelector('style')).toBeNull()
    expect(doc.querySelectorAll('table')).toHaveLength(1)
    expect(doc.querySelectorAll('colgroup col')).toHaveLength(3)
    const th = doc.querySelector('thead th')
    expect(th?.getAttribute('colspan')).toBe('3')
    expect(th?.getAttribute('colwidth')).toBe('360')
    expect(th?.textContent?.trim()).toBe('第一幕分镜表')
    const rows = Array.from(doc.querySelectorAll('tbody tr'))
    expect(rows).toHaveLength(2)
    expect(rows[0]?.querySelector('td')?.getAttribute('rowspan')).toBe('2')
    expect(rows[0]?.textContent).toContain('镜头 01')
    expect(rows[0]?.textContent).toContain('雨夜街道全景')
    expect(rows[1]?.textContent).toContain('人物推门特写')
  })

  it('真实 Word 剪贴板（CF_HTML + 标题 + 列表 + Office 条件注释与空段）原样保留语义结构', () => {
    const wordClipboard = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:w="urn:schemas-microsoft-com:office:word"
            xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta name=Generator content="Microsoft Word 15">
        <!--[if gte mso 9]><xml><w:WordDocument><w:View>Normal</w:View></w:WordDocument></xml><![endif]-->
        <style>
          p.MsoNormal { margin:0cm; font-size:10.5pt; font-family:"Calibri",sans-serif; }
          h1 { mso-style-link:"Heading 1 Char"; color:#2F5496; }
        </style>
      </head>
      <body lang=ZH-CN>
        <!--StartFragment-->
        <div class=WordSection1>
          <h1 style='mso-outline-level:1'><span lang=ZH-CN style='font-family:宋体'>第一场：雨夜开场</span><o:p></o:p></h1>
          <p class=MsoNormal><o:p>&nbsp;</o:p></p>
          <p class=MsoNormal style='text-indent:21.0pt'>
            <span style='mso-bidi-font-weight:normal'>霓虹倒映在积水里，<strong>主角</strong><em>推门而入</em>。</span><o:p></o:p>
          </p>
          <h2 style='mso-outline-level:2'>机位要点<o:p></o:p></h2>
          <ul style='margin-top:0cm' type=disc>
            <li class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'>低机位贴近地面水洼<o:p></o:p></li>
            <li class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'>逆光勾出雨丝轮廓<o:p></o:p></li>
          </ul>
          <ol start=1 type=1>
            <li class=MsoNormal>定场远景 3 秒</li>
            <li class=MsoNormal>推门近景 2 秒</li>
          </ol>
          <p class=MsoNormal><span>&nbsp;</span></p>
        </div>
        <!--EndFragment-->
      </body>
      </html>
    `
    const out = sanitizePastedHtml(wordClipboard)
    const doc = new DOMParser().parseFromString(out, 'text/html')
    expect(out).not.toMatch(/MsoNormal|WordSection1|mso-|font-family|style=|class=|<o:p|<w:/i)
    expect(doc.querySelector('style, xml')).toBeNull()
    expect(doc.querySelector('h1')?.textContent?.trim()).toBe('第一场：雨夜开场')
    expect(doc.querySelector('h2')?.textContent?.trim()).toBe('机位要点')
    expect(doc.querySelector('p strong')?.textContent).toBe('主角')
    expect(doc.querySelector('p em')?.textContent).toBe('推门而入')
    expect(Array.from(doc.querySelectorAll('ul li')).map((li) => li.textContent?.trim())).toEqual([
      '低机位贴近地面水洼',
      '逆光勾出雨丝轮廓',
    ])
    expect(Array.from(doc.querySelectorAll('ol li')).map((li) => li.textContent?.trim())).toEqual([
      '定场远景 3 秒',
      '推门近景 2 秒',
    ])
    // 空段落与 <o:p>&nbsp;</o:p> 已被移除，只剩一条正文段落
    expect(doc.querySelectorAll('p')).toHaveLength(1)
  })
})
