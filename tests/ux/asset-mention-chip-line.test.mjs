// 提示词里的参考小块要和文字同一行：图好的、图没了的、视频、音频，四种都一样高。
// 旧毛病：小图格把里面内容的基线当成自己的，图没了换成「图标 + 字」的占位，整枚就往下掉半行。
import { expect, test } from 'vitest'
import { chromium } from 'playwright'
import { useBrowserFixture } from './_browserFixture.mjs'
import { freshTailwindCss } from './_freshTailwindCss.mjs'

const ENTRY = 'tests/ux/fixtures/asset-mention-chip-harness.html'
const css = freshTailwindCss()
const fixture = useBrowserFixture({ entries: [ENTRY], browserType: chromium, ready: '[data-row="audio"]' })

test.each([['zh-CN', '图已失效'], ['en', 'Image unavailable']])('%s：图没了、视频、音频的小块，都和好图的小块在同一行', async (locale, words) => {
  const page = await fixture.browser.newPage({ viewport: { width: 700, height: 500 } })
  try {
    await page.goto(`${fixture.url(ENTRY)}?locale=${locale}`)
    await page.addStyleTag({ content: css })
    // 等「图没了」真发生。只等它在页面上：旧样子里图标被字挤成 0 宽，等「看得见」会等到超时，说不出错在哪。
    await page.locator('[data-row="gone"] [data-storyboard-mention-thumb] svg').waitFor({ state: 'attached' })
    await page.waitForFunction(() => [...document.querySelectorAll('[data-cell]')].every((cell) => cell.querySelector('svg')))
    await page.evaluate(() => {
      const inside = (box, r) => r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5
      window.placeholder = (cell) => {
        const box = cell.getBoundingClientRect(), mark = cell.querySelector('svg')?.getBoundingClientRect(), label = cell.querySelector('[aria-label] span')
        return {
          text: cell.innerText.replace(/\s+/g, ' ').trim(),
          brokenImages: [...cell.querySelectorAll('img')].filter((img) => img.complete && !img.naturalWidth).length,
          markInside: !mark || (mark.width >= 8 && inside(box, mark)),
          textInside: !label?.getClientRects().length || (inside(box, label.getBoundingClientRect()) && label.scrollWidth <= Math.ceil(box.width)),
        }
      }
    })
    const rows = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-row]')].map((row) => {
      const chip = row.querySelector('[data-storyboard-mention-chip]')
      const thumb = chip.querySelector('[data-storyboard-mention-thumb]')
      return [row.dataset.row, {
        height: row.getBoundingClientRect().height,
        chipToText: chip.getBoundingClientRect().top - row.querySelector('[data-after]').getBoundingClientRect().top,
        ...window.placeholder(thumb),
      }]
    })))
    for (const id of ['gone', 'video', 'audio']) {
      expect({ id, height: rows[id].height, chipToText: rows[id].chipToText }).toEqual({ id, height: rows.image.height, chipToText: rows.image.chipToText })
    }
    // 小格子里放不下字：只画图标，不裁半截字，也不露浏览器的破图标。
    expect(rows.gone).toMatchObject({ text: '', brokenImages: 0, markInside: true })
    // 同一张图没了，别的格子也一样；放得下字的大格子要把「图已失效」写出来，英文长也不裁。
    const cells = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-cell]')].map((cell) => [cell.dataset.cell, window.placeholder(cell)])))
    const iconOnly = { text: '', brokenImages: 0, markInside: true, textInside: true }
    expect(cells).toEqual({ 40: iconOnly, 'size-7': iconOnly, 'size-12': iconOnly, 72: { ...iconOnly, text: words }, 'w-40': { ...iconOnly, text: words } })
  } finally { await page.close() }
})
