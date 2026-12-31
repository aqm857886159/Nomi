import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { expect, it } from 'vitest'
import tailwindConfig from '../../tailwind.config'
import { bundleProduct, openProductPage } from './productPage.testkit'

const HOST = (initial: string) => `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { NomiSelect } from './src/design/NomiSelect'
import i18n from './src/i18n'
import { MODEL_ARCHETYPES } from './electron/shared/modelArchetypes/builtInCatalog'
import { modeForInputs } from './electron/shared/modelArchetypes/modeForInputs'
import { buildModeMenu } from './src/workbench/generationCanvas/nodes/controls/modeMenuModel'
import { modeMenuOptions } from './src/workbench/generationCanvas/nodes/controls/modeMenuOptions'

const t = i18n.getFixedT('zh-CN')
const heading = t('generationCommon.modeMenu.heading')
function Host() {
  const [model, setModel] = React.useState(${JSON.stringify(initial)})
  const archetype = MODEL_ARCHETYPES.find(item => item.id === model)
  const [chosen, choose] = React.useState('')
  const mode = modeForInputs(archetype, [], chosen ? { modeId: chosen, chosenBy: 'human' } : null).mode
  const menu = buildModeMenu({ nodeKind: 'video', archetype, visible: archetype.modes, inputs: [], resolvedModeId: mode.id })
  return <MantineProvider>
    <NomiSelect heading={heading} ariaLabel={heading} value={menu.activeId} options={modeMenuOptions(t, menu.rows)} onChange={choose} />
    <output>{mode.id}</output>
    <button type="button" data-switch-model onClick={() => {
      choose('')
      setModel(model === 'muse-video-ext' ? 'seedance-2.5-apimart' : 'muse-video-ext')
    }}>{model}</button>
  </MantineProvider>
}
createRoot(document.getElementById('root')).render(<Host />)
`

it.each(['muse-video-ext', 'seedance-2.5-apimart'])('Muse keeps ten real choices, fits eight full action rows and accepts both scrolled choices (from %s)', async (initial) => {
  const require = createRequire(import.meta.url)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: ['src/design/NomiSelect.tsx'], safelist: [] })])
    .process('@tailwind base; @tailwind utilities;', { from: undefined })
  const script = await bundleProduct(HOST(initial))
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 700, height: 720 } })
    await openProductPage(page, {
      styles: [readFileSync(require.resolve('@mantine/core/styles.css'), 'utf8'), css.css],
      scripts: [script],
    })
    const list = page.getByRole('listbox')
    const rows = page.getByRole('option')
    const trigger = page.locator('#root button[aria-expanded]')
    const changeModel = page.locator('[data-switch-model]')
    const firstTrigger = await trigger.elementHandle()
    const open = async (count = 10) => {
      await trigger.click()
      await list.waitFor({ state: 'visible' })
      expect(await rows.count()).toBe(count)
      expect(await firstTrigger.evaluate(el => el.isConnected)).toBe(true)
    }
    const checkShort = async () => {
      await open(6)
      await expect.poll(() => list.evaluate(el => el.clientHeight > 0 && el.clientHeight === el.scrollHeight)).toBe(true)
      await page.keyboard.press('Escape')
      await list.waitFor({ state: 'hidden' })
    }
    if (initial === 'seedance-2.5-apimart') {
      await checkShort()
      await changeModel.click()
    }
    await open()
    await expect.poll(() => list.evaluate(el => {
      const clip = el.getBoundingClientRect()
      const bounds = Array.from(el.querySelectorAll('[role="option"]'), row => row.getBoundingClientRect())
      return clip.top >= 0 && clip.bottom <= innerHeight && el.scrollHeight > el.clientHeight
        && bounds[0]!.top >= clip.top - 1 && Math.abs(bounds[7]!.bottom - clip.bottom) <= 1
    })).toBe(true)
    for (const [index, id] of [[8, 'edit'], [9, 'extend']] as const) {
      if (index === 9) await open()
      await list.hover()
      await page.mouse.wheel(0, 720)
      await expect.poll(() => rows.nth(index).evaluate(row => {
        const menu = row.closest('[role="listbox"]')!
        const clip = menu.getBoundingClientRect()
        const rect = row.getBoundingClientRect()
        return menu.scrollTop > 0 && rect.top >= clip.top - 1 && rect.bottom <= clip.bottom + 1
      })).toBe(true)
      await rows.nth(index).click()
      await list.waitFor({ state: 'hidden' })
      expect(await page.locator('output').textContent()).toBe(id)
    }
    await changeModel.click()
    await checkShort()
    await page.setViewportSize({ width: 300, height: 720 })
    await open(6)
    await expect.poll(() => page.locator('[data-nomi-select-dropdown]').evaluate(el => {
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth && getComputedStyle(el).maxWidth === '284px'
    })).toBe(true)
  } finally {
    await browser.close()
  }
}, 60_000)
