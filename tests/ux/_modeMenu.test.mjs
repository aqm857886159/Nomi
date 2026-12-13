import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { chromium } from 'playwright'
import { CANVAS_STAGE_SELECTOR } from './_canvasHit.mjs'
import { CANVAS_ZOOM_BAR } from './_shell.mjs'
import { modeCellLabel, modeName, openModeMenu, pickModeByName } from './_modeMenu.mjs'

let browser
beforeAll(async () => { browser = await chromium.launch({ headless: true }) }, 120_000)
afterAll(async () => { await browser?.close() })

/**
 * 复现 Nightly #1121 下拉竞态：
 * 上一份模型菜单（同样挂着 `[data-nomi-select-dropdown]`）刚关闭、还在退场（宽 > 0、仍可见 ~160ms）；
 * 此时点方式格，方式格设上 `aria-controls="mode-list-1"` 并延迟 60ms 才把自己的 `[data-nomi-select-dropdown]` 显出来。
 * 旧实现拿全局 `[data-nomi-select-dropdown] [role="option"]:visible` 等，直接命中小退出中的模型菜单并读回模型行。
 */
async function modeRacePage(page, { closeDelayMs = 180, openDelayMs = 60 } = {}) {
  const heading = modeCellLabel('zh')
  const textLabel = modeName('zh', 'text')
  const imageLabel = modeName('zh', 'image')
  await page.setContent(`<!doctype html><body>
    <div class="${CANVAS_STAGE_SELECTOR.slice(1)}" style="position:relative;width:960px;height:640px">
      <div class="react-flow__pane" style="position:absolute;inset:0"></div>
      <div class="${CANVAS_ZOOM_BAR.slice(1)}"><span data-canvas-zoom-percent>100%</span></div>
      <div class="generation-canvas-v2-node__composer" style="position:relative;left:240px;top:240px;width:300px">
        <div data-node-composer-footer>
          <button type="button" aria-label="${heading}" style="width:90px;height:28px">${textLabel}</button>
        </div>
      </div>
    </div>
    <!-- 正在退场中的上一个下拉（例如刚选完的模型菜单） -->
    <div data-nomi-select-dropdown id="stale-model-dropdown" style="position:fixed;top:10px;left:10px;width:160px;background:#fff;">
      <div id="model-list-1" role="listbox">
        <div role="option" style="display:flex;height:30px">
          <span data-nomi-select-option-label>Seedance 2.5</span>
        </div>
      </div>
    </div>
    <!-- 方式格自己的下拉（初始隐藏） -->
    <div data-nomi-select-dropdown id="mode-dropdown" style="display:none;position:fixed;top:60px;left:10px;width:160px;background:#fff;">
      <div data-nomi-select-heading>${heading}</div>
      <div id="mode-list-1" role="listbox">
        <div role="option" style="display:flex;height:30px">
          <span data-nomi-select-option-label>${textLabel}</span>
          <span class=""><svg class="tabler-icon tabler-icon-check"></svg></span>
        </div>
        <div role="option" data-picked-target="image" style="display:flex;height:30px">
          <span data-nomi-select-option-label>${imageLabel}</span>
          <span class="invisible"><svg class="tabler-icon tabler-icon-check"></svg></span>
        </div>
      </div>
    </div>
    <script>
      window.pickedMode = null
      const stale = document.getElementById('stale-model-dropdown')
      const modeDropdown = document.getElementById('mode-dropdown')
      const trigger = document.querySelector('button[aria-label="${heading}"]')
      trigger.addEventListener('click', () => {
        setTimeout(() => { stale.style.display = 'none' }, ${closeDelayMs})
        setTimeout(() => {
          trigger.setAttribute('data-expanded', 'true')
          trigger.setAttribute('aria-controls', 'mode-list-1')
          modeDropdown.style.display = 'block'
        }, ${openDelayMs})
      })
      document.querySelector('[data-picked-target="image"]').addEventListener('click', () => {
        window.pickedMode = 'image'
        trigger.removeAttribute('data-expanded')
        trigger.removeAttribute('aria-controls')
        setTimeout(() => { modeDropdown.style.display = 'none' }, 80)
      })
    </script>
  </body>`)
}

describe('openModeMenu / pickModeByName scoped dropdown wait', () => {
  test('ignores a still-closing prior dropdown and reads only the opened mode popover options', async () => {
    const page = await browser.newPage()
    try {
      await modeRacePage(page, { closeDelayMs: 2500, openDelayMs: 60 })
      const composer = page.locator('.generation-canvas-v2-node__composer')
      const rows = await openModeMenu(page, composer, 'zh')
      expect(rows.map((row) => row.name)).toEqual([modeName('zh', 'text'), modeName('zh', 'image')])
    } finally {
      await page.close()
    }
  }, 60_000)

  test('pickModeByName clicks only inside the mode popover and waits for its close transition to settle', async () => {
    const page = await browser.newPage()
    try {
      await modeRacePage(page, { closeDelayMs: 2500, openDelayMs: 60 })
      const composer = page.locator('.generation-canvas-v2-node__composer')
      await pickModeByName(page, composer, 'zh', modeName('zh', 'image'))
      expect(await page.evaluate(() => window.pickedMode)).toBe('image')
      expect(await page.locator('#mode-dropdown').isVisible()).toBe(false)
    } finally {
      await page.close()
    }
  }, 60_000)
})
