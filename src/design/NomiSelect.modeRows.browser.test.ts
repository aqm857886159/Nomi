import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { expect, it } from 'vitest'
import tailwindConfig from '../../tailwind.config'
import { bundleProduct, openProductPage } from './productPage.testkit'

const HOST = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { NomiSelect } from './src/design/NomiSelect'
import i18n from './src/i18n'
import { MODEL_ARCHETYPES } from './electron/shared/modelArchetypes/builtInCatalog'
import { modeForInputs } from './electron/shared/modelArchetypes/modeForInputs'
import { buildModeMenu } from './src/workbench/generationCanvas/nodes/controls/modeMenuModel'
import { modeMenuOptions } from './src/workbench/generationCanvas/nodes/controls/modeMenuOptions'

const archetype = MODEL_ARCHETYPES.find(item => item.id === 'muse-video-ext')
const t = i18n.getFixedT('zh-CN')
const heading = t('generationCommon.modeMenu.heading')
function Host() {
  const [chosen, choose] = React.useState('')
  const mode = modeForInputs(archetype, [], chosen ? { modeId: chosen, chosenBy: 'human' } : null).mode
  const menu = buildModeMenu({ nodeKind: 'video', archetype, visible: archetype.modes, inputs: [], resolvedModeId: mode.id })
  return <MantineProvider>
    <NomiSelect heading={heading} ariaLabel={heading} value={menu.activeId} options={modeMenuOptions(t, menu.rows)} onChange={choose} />
    <output>{mode.id}</output>
  </MantineProvider>
}
createRoot(document.getElementById('root')).render(<Host />)
`

it('Muse keeps ten real choices, fits eight full action rows and accepts both scrolled choices', async () => {
  const require = createRequire(import.meta.url)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: ['src/design/NomiSelect.tsx'], safelist: [] })])
    .process('@tailwind base; @tailwind utilities;', { from: undefined })
  const script = await bundleProduct(HOST)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 700, height: 720 } })
    await openProductPage(page, {
      styles: [readFileSync(require.resolve('@mantine/core/styles.css'), 'utf8'), css.css],
      scripts: [script],
    })
    const list = page.getByRole('listbox')
    const rows = page.getByRole('option')
    const open = async () => {
      await page.locator('#root button').click()
      await list.waitFor({ state: 'visible' })
      expect(await rows.count()).toBe(10)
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
  } finally {
    await browser.close()
  }
}, 60_000)
