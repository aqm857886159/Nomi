// 提示词里的参考小块要和文字同一行：图好的、图没了的、视频、音频，四种都一样高。
// 旧毛病：小图格把里面内容的基线当成自己的，图没了换成「图标 + 字」的占位，整枚就往下掉半行。
import { expect, test } from 'vitest'
import { chromium } from 'playwright'
import i18n from '../../src/i18n'
import MIN_WINDOW from '../../electron/shared/mainWindowSize.json'
import { expectAbsent, measureOverlayReach, proveProbe } from './_assert.mjs'
import { useBrowserFixture } from './_browserFixture.mjs'
import { freshTailwindCss } from './_freshTailwindCss.mjs'

const ENTRY = 'tests/ux/fixtures/asset-mention-chip-harness.html'
const css = freshTailwindCss()
const fixture = useBrowserFixture({ entries: [ENTRY], browserType: chromium, ready: '[data-row="audio"]' })

test.each(['zh-CN', 'en'])('%s：图没了、视频、音频的小块，都和好图的小块在同一行', async (locale) => {
  const words = i18n.t('assetLibrary.expiredReference', { lng: locale })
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
    expect(cells).toEqual({ 40: iconOnly, '40x': iconOnly, 'size-7': iconOnly, 'size-12': iconOnly, 72: { ...iconOnly, text: words }, 'w-40': { ...iconOnly, text: words } })
    // 悬停说的话：有「×」的那格才叫人点「×」，没有的不提；都不露内部地址。
    const said = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-cell]')].map((cell) => [cell.dataset.cell, {
      title: cell.querySelector('[title]').title, x: cell.querySelectorAll('[data-asset-tile-remove]').length,
    }])))
    const fact = { title: i18n.t('assetLibrary.expiredReferenceDetail', { lng: locale }), x: 0 }
    expect(said).toEqual({ 40: fact, '40x': { title: i18n.t('assetLibrary.expiredReferenceRemoveX', { lng: locale }), x: 1 }, 'size-7': fact, 'size-12': fact, 72: fact, 'w-40': fact })
    expect(fact.title).not.toContain('×')
  } finally { await page.close() }
})

// 旧毛病：大图画在输入框里面，被输入框的底边裁掉。现在在窗口最外层，哪边放得下就放哪边。
test.each(['zh-CN', 'en'])('%s：最小窗口的四个角，悬停大图都整张看得见、不贴着窗口边；图没了只说这里做得到的，照着做真的删掉', async (locale) => {
  const page = await fixture.browser.newPage({ viewport: { width: MIN_WINDOW.minWidth, height: MIN_WINDOW.minHeight } })
  try {
    await page.goto(`${fixture.url(ENTRY)}?locale=${locale}&corners`)
    await page.addStyleTag({ content: css })
    const chip = (host) => page.locator(`${host} [data-storyboard-mention-chip]`), card = page.locator('[data-storyboard-mention-preview]')
    for (const at of ['left-1 top-1', 'right-1 top-1', 'left-1 bottom-1', 'right-1 bottom-1']) {
      await chip(`[data-corner="${at}"]`).hover()
      await card.locator('img').waitFor()
      const reach = await measureOverlayReach(card), picture = await card.locator('img').boundingBox()
      const { x, y, width, height } = await card.boundingBox()
      const gap = Math.min(x, y, MIN_WINDOW.minWidth - x - width, MIN_WINDOW.minHeight - y - height)
      expect({ at, seen: reach.hits, inWindow: reach.inViewport, bigEnough: picture.height >= 200, clear: gap >= 8 }).toEqual({ at, seen: reach.samples, inWindow: true, bigEnough: true, clear: true })
      await page.mouse.move(MIN_WINDOW.minWidth / 2, 20)
      await card.waitFor({ state: 'detached' })
    }
    const [label, cause, fix] = ['expiredReference', 'expiredReferenceCause', 'expiredReferenceBackspace'].map((key) => i18n.t(`assetLibrary.${key}`, { lng: locale }))
    for (const [host, says] of [['input', [label, cause, fix]], ['sent', [label, cause]], ['readonly', [label, cause]]]) {
      await chip(`[data-host="${host}"]`).hover()
      await card.getByText(label).waitFor()
      expect({ host, says: (await card.innerText()).split('\n').filter(Boolean) }).toEqual({ host, says })
      await page.mouse.move(MIN_WINDOW.minWidth / 2, 20)
      await card.waitFor({ state: 'detached' })
    }
    const proof = await proveProbe(chip('[data-host="input"]'), '输入框里先有这枚小块')
    await chip('[data-host="input"]').click()
    await page.keyboard.press('Backspace')
    await expectAbsent(chip('[data-host="input"]'), { provenBy: proof, message: '按退格就删掉了' })
    expect(await chip('[data-host="readonly"]').count()).toBe(1)
  } finally { await page.close() }
})

// 生成框里不一样：图是参考行带进来的，只删句子里的小块，图还在参考行、生成照样失败。
test.each(['zh-CN', 'en'])('%s：生成框里图没了，叫人去参考行点「×」，照着做两处一起没', async (locale) => {
  const page = await fixture.browser.newPage({ viewport: { width: 1000, height: 720 } })
  try {
    await page.goto(`${fixture.url(ENTRY)}?locale=${locale}&box`)
    await page.addStyleTag({ content: css })
    const chip = page.locator('[data-host="box"] [data-storyboard-mention-chip]'), card = page.locator('[data-storyboard-mention-preview]')
    const tile = page.locator('[data-node-composer-references] [data-asset-tile="image"]')
    await tile.locator('[aria-label] svg').first().waitFor({ state: 'attached' })
    await chip.hover()
    const says = ['expiredReference', 'expiredReferenceCause', 'expiredReferenceInRow'].map((key) => i18n.t(`assetLibrary.${key}`, { lng: locale }))
    await card.getByText(says[1]).waitFor()
    expect((await card.innerText()).split('\n').filter(Boolean)).toEqual(says)
    // 卡片开着，鼠标从小块往上走，「×」就在手边，不被卡片挡住。
    await tile.hover({ timeout: 3000 })
    await tile.locator('[data-asset-tile-remove]').click({ timeout: 3000 })
    await expect.poll(async () => ({ tile: await tile.count(), chip: await chip.count() })).toEqual({ tile: 0, chip: 0 })
  } finally { await page.close() }
})
