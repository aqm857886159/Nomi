import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { NomiMarkdown, normalizeMarkdownHeadings } from './NomiMarkdown'

function parseHtml(markup: string): Document {
  return new JSDOM(markup).window.document
}

function renderMarkdown(children: string, options?: { streaming?: boolean; compact?: boolean; profile?: 'agent-v4' }): string {
  return renderToStaticMarkup(
    <NomiMarkdown
      compact={options?.compact ?? true}
      profile={options?.profile ?? 'agent-v4'}
      streaming={options?.streaming ?? false}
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
    const headingDoc = parseHtml(renderMarkdown('### 镜头', { streaming: true }))
    const h3 = headingDoc.querySelector('h3')
    expect(h3).not.toBeNull()
    expect(h3?.textContent).toContain('镜头')
    expect(h3?.textContent).not.toContain('#')

    const boldDoc = parseHtml(renderMarkdown('正在生成 **重点内容', { streaming: true }))
    expect(boldDoc.querySelector('strong')?.textContent).toContain('重点内容')
    expect(boldDoc.body.textContent).not.toContain('**')

    const inlineCodeDoc = parseHtml(renderMarkdown('使用 `nomi_tool', { streaming: true }))
    expect(inlineCodeDoc.querySelector('code')?.textContent).toContain('nomi_tool')
    expect(inlineCodeDoc.body.textContent).not.toContain('`')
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
