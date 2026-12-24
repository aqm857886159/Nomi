import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { isListedOnly, probeOrphanLines, probeWrapOverrides, UNBALANCED_TEXT_SELECTOR } from '../../../scripts/lib/orphanLineProbe.mjs'
import tailwindConfig from '../../../tailwind.config'

// 查「生效的是不是根上那条换行规则」：真 CSS（tailwind.config.ts 编出的 base 层）加真浏览器。
let browser
let page
let baseCss
beforeAll(async () => {
  baseCss = (await postcss([tailwindcss({ ...tailwindConfig, content: [{ raw: '', extension: 'html' }], safelist: [] })]).process('@tailwind base;', { from: undefined })).css
  browser = await chromium.launch()
  page = await browser.newPage()
}, 120_000)
afterAll(async () => { await browser?.close() })

async function probe(html, css = '') {
  await page.setContent(`<style>${baseCss}</style><style>${css}</style>${html}`)
  return page.evaluate(probeWrapOverrides, UNBALANCED_TEXT_SELECTOR)
}

const SENTENCE = 'A plain sentence that is long enough to break into two lines somewhere, whatever the font'

describe('能换行的字都用根上那条换行规则', () => {
  it('一个组件盖掉规则：现在只排成一行也红，点名那段字和盖掉它的那一处', async () => {
    const hits = await probe(`<p>好的一段</p><section class="cover" style="text-wrap: wrap"><div><p>${SENTENCE}</p></div></section>`, 'p { font-size: 13px }')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ block: 'p.', by: 'section.cover', wrapStyle: 'auto' })
    expect(hits[0].text).toContain('A plain sentence')
    // 同一刻短末行什么都看不见：这正是换机器、换字体会漏的那一种。
    expect((await page.evaluate(probeOrphanLines, UNBALANCED_TEXT_SELECTOR)).filter((hit) => !isListedOnly(hit))).toEqual([])
  })

  it('换成 pretty 也红；写在行内元素上不起作用的不红', async () => {
    expect(await probe(`<p style="text-wrap: pretty">${SENTENCE}</p>`)).toHaveLength(1)
    expect(await probe(`<p>${SENTENCE} <b style="text-wrap: wrap">Nomi</b></p>`)).toEqual([])
  })

  it('根上那条整个没了：每一段都红，点名到 body', async () => {
    const hits = await probe(`<h1>标题</h1><p>${SENTENCE}</p><button>按钮</button>`, 'body { text-wrap: wrap }')
    expect(hits.map((hit) => hit.by)).toEqual(['body.', 'body.', 'body.'])
  })

  it('不误伤：正常文字、单行省略、名单里还在变的文字和等宽块', async () => {
    expect(await probe(`<h1>标题</h1><p>${SENTENCE}</p><button>按钮</button><select><option>一项</option></select>
      <p style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis">${SENTENCE}</p>
      <textarea>${SENTENCE}</textarea><div contenteditable="true"><p>${SENTENCE}</p></div>
      <pre style="white-space: pre-wrap">${SENTENCE}</pre><p>运行 <code>pnpm</code> 或按 <kbd>K</kbd></p>
      <div data-streaming="true"><p>${SENTENCE}</p></div>`)).toEqual([])
    // 说完了还不平衡，就是真的没用上规则。
    expect(await probe(`<div data-streaming="false" style="text-wrap: wrap"><p>${SENTENCE}</p></div>`)).toHaveLength(1)
  })

  it('没传名单当场报错，不会悄悄量到 0 处', async () => {
    await page.setContent('<p>字</p>')
    await expect(page.evaluate(probeWrapOverrides)).rejects.toThrow('名单')
  })
})
