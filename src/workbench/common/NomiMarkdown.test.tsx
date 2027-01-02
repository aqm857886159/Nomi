// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { NomiMarkdown, normalizeMarkdownHeadings } from './NomiMarkdown'

function parseHtml(markup: string): Document {
  return new DOMParser().parseFromString(markup, 'text/html')
}

function renderMarkdown(children: string, options?: { status?: 'streaming' | 'interrupted' | 'complete'; compact?: boolean; profile?: 'agent-v4' }): string {
  return renderToStaticMarkup(
    <NomiMarkdown
      compact={options?.compact ?? true}
      profile={options?.profile ?? 'agent-v4'}
      status={options?.status}
    >
      {children}
    </NomiMarkdown>,
  )
}

describe('normalizeMarkdownHeadings', () => {
  it('inserts missing space in line-leading ATX headings like #开场分镜 and ###镜头一', () => {
    expect(normalizeMarkdownHeadings('#标题\n\n###镜头一\n##分镜概述')).toBe('# 标题\n\n### 镜头一\n## 分镜概述')
  })

  it('preserves #01, #fff, #ff00aa, and mid-line hashtags', () => {
    expect(normalizeMarkdownHeadings('#01 开场\n#fff\n#ff00aa\n第 #02 镜 #标签')).toBe(
      '#01 开场\n#fff\n#ff00aa\n第 #02 镜 #标签',
    )
  })

  it('skips fenced code blocks (``` and ~~~) and multi-line inline code spans', () => {
    const source = [
      '#开场',
      '```python',
      '# comment',
      '###not-a-heading',
      '```',
      '~~~bash',
      '#comment',
      '~~~',
      'Here is `inline',
      '#still-inline` end',
      '##镜头二',
    ].join('\n')

    expect(normalizeMarkdownHeadings(source)).toBe(
      [
        '# 开场',
        '```python',
        '# comment',
        '###not-a-heading',
        '```',
        '~~~bash',
        '#comment',
        '~~~',
        'Here is `inline',
        '#still-inline` end',
        '## 镜头二',
      ].join('\n'),
    )
  })
})

describe('NomiMarkdown', () => {
  it('renders #标题 as <h1>标题</h1> with zero # in textContent', () => {
    const doc = parseHtml(renderMarkdown('#标题'))
    const h1 = doc.querySelector('h1')
    expect(h1).not.toBeNull()
    expect(h1?.textContent).toBe('标题')
    expect(doc.body.textContent).not.toContain('#')
  })

  it('keeps #01, #ff00aa, and fenced # comment intact', () => {
    const doc = parseHtml(
      renderMarkdown('#01 镜头\n\n主色调 #ff00aa\n\n#ff00aa\n\n```python\n# comment\n```'),
    )
    expect(doc.querySelector('h1')).toBeNull()
    expect(doc.body.textContent).toContain('#01 镜头')
    expect(doc.body.textContent).toContain('#ff00aa')
    expect(doc.querySelector('pre')?.textContent).toContain('# comment')
  })

  it('handles streaming partial headings and incomplete inline markup without leaking raw markers', () => {
    const headingDoc = parseHtml(renderMarkdown('### 镜头', { status: 'streaming' }))
    const h3 = headingDoc.querySelector('h3')
    expect(h3).not.toBeNull()
    expect(h3?.textContent).toContain('镜头')
    expect(h3?.textContent).not.toContain('#')

    const boldDoc = parseHtml(renderMarkdown('正在生成 **重点内容', { status: 'streaming' }))
    expect(boldDoc.querySelector('strong')?.textContent).toContain('重点内容')
    expect(boldDoc.body.textContent).not.toContain('**')

    const inlineCodeDoc = parseHtml(renderMarkdown('使用 `nomi_tool', { status: 'streaming' }))
    expect(inlineCodeDoc.querySelector('code')?.textContent).toContain('nomi_tool')
    expect(inlineCodeDoc.body.textContent).not.toContain('`')
  })

  // [写法, 写完该看到的字, 几处强调]。去掉 package.json 里 remend 的锁定，这一组就会红。
  it.each([
    ['这是**“重点”**内容，后面还有。', '这是“重点”内容，后面还有。', 1],
    ['再**「推近」**到小鹿摆件。', '再「推近」到小鹿摆件。', 1],
    ['请看**（重要）**说明，再继续。', '请看（重要）说明，再继续。', 1],
    ['参考**《片名》**的光。', '参考《片名》的光。', 1],
    ['用**【特写】**开场。', '用【特写】开场。', 1],
    ['他说**‘再来一条’**就走。', '他说‘再来一条’就走。', 1],
    ['上涨**(100%)**左右。', '上涨(100%)左右。', 1],
    ['叫**"小满"**的女孩。', '叫"小满"的女孩。', 1],
    ['做~~「删除」~~测试。', '做「删除」测试。', 1],
    ['这是*“斜体”*的句子。', '这是“斜体”的句子。', 1],
    ['夜景——**“霓虹”**——很亮。', '夜景——“霓虹”——很亮。', 1],
    ['这是**重点。**下一句。', '这是重点。下一句。', 1],
    ['- **镜头一：**推近\n- **镜头二：**拉远', '镜头一：推近镜头二：拉远', 2],
    ['1. **「开场」**特写\n2. **「转场」**黑场', '「开场」特写「转场」黑场', 2],
    ['> 先**「推近」**再停。', '先「推近」再停。', 1],
    ['| 镜头 | 说明 |\n| --- | --- |\n| 一 | **「推近」**到脸 |', '镜头说明一「推近」到脸', 1],
    ['把**「推近」**放前面，**「拉远」**放后面。', '把「推近」放前面，「拉远」放后面。', 2],
    ['先**「推近」**再停。\n\n然后**“拉远”**收尾。', '先「推近」再停。然后“拉远”收尾。', 2],
  ])('Chinese emphasis leaves no stray marker: %s', (source, visible, spans) => {
    const read = (text: string, status: 'streaming' | 'interrupted' | 'complete') =>
      parseHtml(renderMarkdown(text, { status })).body.textContent!.replace(/\s+/g, '')
    expect(read(source, 'complete')).toBe(visible)
    expect(read(source, 'interrupted')).toBe(visible)
    // 逐字到达：每处强调只有开头那对符号刚到、后面还没字的一两步会看到它。
    const chars = [...source]
    const leaking = chars.map((_, index) => read(chars.slice(0, index + 1).join(''), 'streaming')).filter((text) => /[*~]/.test(text))
    expect(leaking.length, leaking.join(' ｜ ')).toBeLessThanOrEqual(2 * spans)
  })

  it('completes only unfinished text: a finished one is never altered, a stopped one closes without a caret', () => {
    const finished = parseHtml(renderMarkdown('倍率 2**3 不变，镜头 [待定'))
    expect(finished.body.textContent).toBe('倍率 2**3 不变，镜头 [待定')

    const stopped = parseHtml(renderMarkdown('正在生成 **重点内容', { status: 'interrupted' }))
    expect(stopped.querySelector('strong')?.textContent).toBe('重点内容')
    expect(stopped.querySelector('[style*="--streamdown-caret"]')).toBeNull()
    expect(parseHtml(renderMarkdown('正在写', { status: 'streaming' })).querySelector('[style*="--streamdown-caret"]')).not.toBeNull()
  })

  it('renders GFM tables with horizontal hairline borders and no vertical cell borders', () => {
    const markup = renderMarkdown('| 镜头 | 时长 |\n| --- | --- |\n| 开场 | 4s |\n| 收尾 | 3s |')
    const doc = parseHtml(markup)
    const th = doc.querySelector('th')
    const td = doc.querySelector('td')
    const tbody = doc.querySelector('tbody')

    expect(th?.className).toContain('border-b')
    expect(th?.className).toContain('border-nomi-line')
    expect(th?.className).not.toMatch(/(?:^|\s)border(?:\s|$)/)

    expect(td?.className).toContain('border-b')
    expect(td?.className).toContain('border-nomi-line-soft')
    expect(td?.className).not.toMatch(/(?:^|\s)border(?:\s|$)/)

    expect(tbody?.className).toContain('[&_tr:last-child_td]:border-b-0')
  })

  it('uses one calm tinted surface and borderless copy action for code/prompt blocks', () => {
    const markup = renderMarkdown('```\n镜头一：晨光微露\n```')
    expect(markup).toContain('[&amp;_[data-streamdown=code-block]]:bg-nomi-bg')
    expect(markup).toContain('[&amp;_[data-streamdown=code-block]]:border-nomi-line-soft')
    expect(markup).toContain('[&amp;_[data-streamdown=code-block]]:rounded-nomi')
    expect(markup).toContain('[&amp;_[data-streamdown=code-block-actions]]:border-0')
  })
})

describe('renderLink', () => {
  const draw = (href: string, words: string): React.JSX.Element | null => (href.startsWith('nomi:') ? <b data-own={href}>{words}</b> : null)
  const render = (source: string, renderLink?: typeof draw): Document =>
    parseHtml(renderToStaticMarkup(<NomiMarkdown compact profile="agent-v4" renderLink={renderLink}>{source}</NomiMarkdown>))

  it('hands a nomi: link to the caller with its address and words intact, and leaves web links alone', () => {
    const doc = render('看 [镜 **03**](nomi:canvas/n3?v=v1&box=0.5,0.5,0.1,0.1) 和 [官网](https://example.com/)', draw)
    const own = doc.querySelector('[data-own]')
    expect(own?.getAttribute('data-own')).toBe('nomi:canvas/n3?v=v1&box=0.5,0.5,0.1,0.1')
    expect(own?.textContent).toBe('镜 03')
    expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com/')
  })

  it('without a caller a nomi: link is just its words, and script links are still scrubbed', () => {
    expect(render('看 [镜 03](nomi:canvas/n3)').querySelector('a')).toBeNull()
    const doc = render('[x](javascript:alert(1))', draw)
    expect(doc.body.innerHTML).not.toContain('javascript:')
  })

  it('while it is still being written: the address never shows, and a finished tag stays the same element', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.createElement('div')
    const root = createRoot(host)
    const line = '- [镜 03](nomi:canvas/n3?v=v1&box=0.5,0.5,0.1,0.1&n=1) 是陶杯，[镜 04](nomi:canvas/n4) 不是'
    let first: Element | null = null
    for (let end = 1; end <= line.length; end += 1) {
      await act(async () => root.render(<NomiMarkdown compact status="streaming" profile="agent-answer" renderLink={draw}>{line.slice(0, end)}</NomiMarkdown>))
      expect(host.textContent, line.slice(0, end)).not.toMatch(/nomi:|box=|\]\(/)
      const tag = host.querySelector('[data-own="nomi:canvas/n3?v=v1&box=0.5,0.5,0.1,0.1&n=1"]')
      if (first) expect(tag, line.slice(0, end)).toBe(first)
      first ??= tag
    }
    expect(host.querySelectorAll('[data-own]')).toHaveLength(2)
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  })
})
