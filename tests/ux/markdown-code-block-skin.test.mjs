// 代码块的样子由 Streamdown 的结构加我们一层皮肤拼出来：库一改结构，皮肤就可能对不上。
// 旧毛病：升到 2.8.3，按钮外壳换成绝对定位，我们给旧结构写的外边距叠上去，复制键偏了 4–8 像素，夜跑才发现。
// 这里在每个 PR 上用真 Chromium 量定稿那组数（样张：24px 图标，离框内沿上右各 4px，框线 1px）。
import { expect, test } from 'vitest'
import { chromium } from 'playwright'
import { allOf, waitForVisualQuiescence } from './_assert.mjs'
import { useBrowserFixture } from './_browserFixture.mjs'
import { freshTailwindCss } from './_freshTailwindCss.mjs'

const ENTRY = 'tests/ux/fixtures/markdown-code-block-harness.html'
const css = freshTailwindCss()
const fixture = useBrowserFixture({ entries: [ENTRY], browserType: chromium, ready: '[data-streamdown="code-block-copy-button"]' })

test('代码块：一层框、没有语言标题行，复制键 24px 贴在右上角，点了真复制整段', async () => {
  const page = await fixture.browser.newPage({ viewport: { width: 480, height: 600 } })
  try {
    // 不碰本机剪贴板，只记下要写进去的字。
    await page.addInitScript(() => {
      window.copied = []
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.copied.push(text) } } })
    })
    await page.goto(fixture.url(ENTRY))
    await page.addStyleTag({ content: css })
    await page.locator('[data-streamdown="code-block-copy-button"]').nth(2).waitFor()
    // 复制键带 transition-all：样式刚贴上时，边线还在从浏览器默认的 2px 往 0 渐变。
    await waitForVisualQuiescence(page)
    const blocks = await page.locator('[data-streamdown="code-block"]').evaluateAll((all) => all.map((block) => {
      const frame = block.getBoundingClientRect(), copy = block.querySelector('[data-streamdown="code-block-copy-button"]').getBoundingClientRect()
      return {
        copy: { width: copy.width, height: copy.height, fromRight: frame.right - copy.right, fromTop: copy.top - frame.top, insideBottom: copy.bottom <= frame.bottom },
        frames: [block, ...block.querySelectorAll('*')].filter((el) => parseFloat(getComputedStyle(el).borderTopWidth) > 0).length,
        header: getComputedStyle(block.querySelector('[data-streamdown="code-block-header"]')).display,
      }
    }))
    const approved = { copy: { width: 24, height: 24, fromRight: 5, fromTop: 5, insideBottom: true }, frames: 1, header: 'none' }
    expect(blocks).toEqual([approved, approved, approved])
    // 库的按钮外壳是 pointer-events-none，位置对了不等于点得到。
    for (const key of await allOf(page.locator('[data-streamdown="code-block-copy-button"]'), 3)) await key.click()
    const texts = await page.locator('[data-streamdown="code-block-body"]').allInnerTexts()
    expect(await page.evaluate(() => window.copied.map((text) => text.trim()))).toEqual(texts.map((text) => text.trim()))
    expect(texts).toHaveLength(3)
  } finally { await page.close() }
})
