// 提示词里的参考小块要和文字同一行：图好的、图没了的、视频、音频，四种都一样高。
// 旧毛病：小图格把里面内容的基线当成自己的，图没了换成「图标 + 字」的占位，整枚就往下掉半行。
import { expect, test } from 'vitest'
import { chromium } from 'playwright'
import { useBrowserFixture } from './_browserFixture.mjs'
import { freshTailwindCss } from './_freshTailwindCss.mjs'

const ENTRY = 'tests/ux/fixtures/asset-mention-chip-harness.html'
const css = freshTailwindCss()
const fixture = useBrowserFixture({ entries: [ENTRY], browserType: chromium, ready: '[data-row="audio"]' })

test('图没了、视频、音频的小块，都和好图的小块在同一行', async () => {
  const page = await fixture.browser.newPage({ viewport: { width: 700, height: 500 } })
  try {
    await page.goto(fixture.url(ENTRY))
    await page.addStyleTag({ content: css })
    // 等「图没了」真发生。只等它在页面上：旧样子里图标被字挤成 0 宽，等「看得见」会等到超时，说不出错在哪。
    await page.locator('[data-row="gone"] [data-storyboard-mention-thumb] svg').waitFor({ state: 'attached' })
    const rows = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-row]')].map((row) => {
      const chip = row.querySelector('[data-storyboard-mention-chip]')
      const thumb = chip.querySelector('[data-storyboard-mention-thumb]')
      const mark = thumb.querySelector('svg')?.getBoundingClientRect()
      const box = thumb.getBoundingClientRect()
      return [row.dataset.row, {
        height: row.getBoundingClientRect().height,
        chipToText: chip.getBoundingClientRect().top - row.querySelector('[data-after]').getBoundingClientRect().top,
        text: thumb.textContent,
        brokenImages: [...thumb.querySelectorAll('img')].filter((img) => img.complete && !img.naturalWidth).length,
        markInside: !mark || (mark.top >= box.top && mark.bottom <= box.bottom && mark.left >= box.left && mark.right <= box.right),
      }]
    })))
    for (const id of ['gone', 'video', 'audio']) {
      expect({ id, height: rows[id].height, chipToText: rows[id].chipToText }).toEqual({ id, height: rows.image.height, chipToText: rows.image.chipToText })
    }
    // 小格子里放不下字：只画图标，不裁半截字，也不露浏览器的破图标。
    expect(rows.gone).toMatchObject({ text: '', brokenImages: 0, markInside: true })
  } finally { await page.close() }
})
