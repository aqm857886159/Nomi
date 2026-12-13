import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PhraseText } from './phraseText'

const language = vi.hoisted(() => ({ current: 'zh-CN' }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: language.current } }) }))

/**
 * PhraseText：中文提示类文字只在词边界断行。
 * ① 词边界处放 <wbr>（不是字符）：去掉标签后文字与原文逐字相同，复制不带零宽字符；
 * ② 英文界面、没有中文的文字原样输出；③ 词中间（「中断」「节点」）不放断点。
 */
const ZERO_WIDTH = new RegExp('[\\u200b-\\u200d\\u2060\\ufeff]')

describe('PhraseText', () => {
  it('中文：放 <wbr>，去标签后与原文逐字相同，不含任何零宽字符', () => {
    language.current = 'zh-CN'
    const source = '画布节点复制粘贴与升级后重启已经装好，导演台节点会出现在这里。'
    const html = renderToStaticMarkup(<PhraseText>{source}</PhraseText>)
    expect(html).toContain('data-phrase-text')
    expect(html).toContain('<wbr/>')
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toBe(source)
    expect(ZERO_WIDTH.test(html)).toBe(false)
  })

  it('词中间不放断点：中断、节点、导演台、火山方舟各自连着', () => {
    language.current = 'zh-CN'
    const html = renderToStaticMarkup(<PhraseText>{'更新过程中断，导演台节点连到火山方舟。'}</PhraseText>)
    for (const word of ['中断', '节点', '导演台']) expect(html).toContain(word)
    expect(html).not.toMatch(/中<wbr\/>断|节<wbr\/>点|导<wbr\/>演|演<wbr\/>台/)
  })

  it('英文界面与没有中文的文字原样输出', () => {
    language.current = 'en'
    expect(renderToStaticMarkup(<PhraseText>{'Pay the models directly.'}</PhraseText>)).toBe('Pay the models directly.')
    language.current = 'zh-CN'
    expect(renderToStaticMarkup(<PhraseText>{'OpenAI / Key'}</PhraseText>)).toBe('OpenAI / Key')
  })
})
