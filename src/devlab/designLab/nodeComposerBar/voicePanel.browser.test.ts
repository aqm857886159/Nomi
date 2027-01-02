import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { expect, it } from 'vitest'
import tailwindConfig from '../../../../tailwind.config'
import i18n from '../../../i18n'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'

const host = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { buildNomiTheme, nomiCssVariablesResolver } from './src/theme/nomiTheme'
import { VoicePanelStage } from './src/devlab/designLab/nodeComposerBar/nodeComposerBarLabKit'

const { lang, theme } = document.documentElement.dataset
history.replaceState({}, '', '?lang=' + lang)
function Host() {
  const [kind, setKind] = React.useState('model-default')
  return <MantineProvider theme={buildNomiTheme()} cssVariablesResolver={nomiCssVariablesResolver} forceColorScheme={theme}>
    <VoicePanelStage key={kind} kind={kind} />
    <button data-test-long-list onClick={() => setKind('long-list')}>49</button>
  </MantineProvider>
}
createRoot(document.getElementById('root')).render(<Host />)
`

it('700 × 720 · 先认人再调声。六个音色一屏看完，长名单过滤时搜索框不跳位', async () => {
  const require = createRequire(import.meta.url)
  const script = await bundleProduct(host)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: [
    'src/design/*.tsx', 'src/workbench/generationCanvas/nodes/{controls/,}*.tsx',
    'src/devlab/designLab/nodeComposerBar/nodeComposerBarLabKit.tsx',
  ], safelist: [] })]).process('@tailwind base; @tailwind utilities;', { from: undefined })
  const styles = [readFileSync(require.resolve('@mantine/core/styles.css'), 'utf8'), css.css]
  const browser = await chromium.launch()
  try {
    for (const [lang, theme] of [['zh-CN', 'light'], ['en', 'dark']] as const) {
      const empty = (i18n.getFixedT(lang) as unknown as (key: string) => string)('generationCommon.parameters.pickVoice')
      const page = await browser.newPage({ viewport: { width: 700, height: 720 }, locale: lang })
      page.setDefaultTimeout(6000)
      await openProductPage(page, { styles, scripts: [
        `Object.assign(document.documentElement.dataset, ${JSON.stringify({ lang, theme })})`, script,
      ] })
      const voice = page.locator('[data-voice-picker] button[aria-haspopup=listbox]')
      const model = page.locator('button[aria-haspopup=listbox]').first()
      const menu = page.locator('[data-nomi-select-dropdown]:visible')
      const rows = menu.getByRole('option')
      await voice.waitFor()
      await page.evaluate(() => document.fonts.ready)
      expect(await voice.innerText()).toBe(empty)
      const row = (await voice.boundingBox())!
      const left = (await model.boundingBox())!
      expect(row.height).toBe(28)
      expect(row.y).toBe(left.y)
      expect(row.height).toBe(left.height)
      expect(row.x - left.x - left.width).toBeLessThanOrEqual(8)
      await voice.click()
      await menu.waitFor()
      if (process.env.NOMI_VOICE_EVIDENCE) await menu.screenshot({ path: process.env.NOMI_VOICE_EVIDENCE + '/' + lang + '-menu.png' })
      expect((await menu.boundingBox())!.width).toBeLessThan(lang === 'zh-CN' ? 280 : 321)
      expect(await rows.first().evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(40)
      expect(await menu.locator('[data-voice-custom] input').count()).toBe(1)
      expect(await rows.count()).toBe(6)
      expect(await menu.locator('[data-combobox-active]').count()).toBe(0)
      expect(await menu.locator('[data-nomi-select-inline-rows]').evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
      await rows.getByText('Vivi', { exact: true }).click()
      await menu.waitFor({ state: 'hidden' })
      expect(await voice.innerText()).toBe('Vivi')
      await voice.click()
      const selected = menu.locator('[data-combobox-active]')
      expect(await selected.innerText()).toContain('Vivi')
      const fill = await selected.evaluate(el => getComputedStyle(el).backgroundColor)
      expect(fill).not.toBe('rgba(0, 0, 0, 0)')
      expect(await menu.locator('[data-voice-custom] [data-voice-clear]').count()).toBe(0)
      expect(await menu.locator('[data-voice-clear]').getAttribute('aria-label')).toContain('Vivi')
      await menu.locator('[data-voice-clear]').click()
      await menu.waitFor({ state: 'hidden' })
      expect(await voice.innerText()).toBe(empty)
      await page.locator('[data-parameter-summary]').click()
      const panel = page.locator('[data-agent-parameter-panel]')
      await panel.waitFor()
      expect(await panel.getByRole('slider').count()).toBe(3)
      expect(await panel.innerText()).not.toContain('Vivi')
      expect((await panel.boundingBox())!.height).toBeLessThanOrEqual(260)
      expect((await panel.locator('[data-parameter-stack=numbers]').boundingBox())!.height).toBeLessThanOrEqual(130)
      expect((await panel.locator('[data-parameter-stack=outputs]').boundingBox())!.height).toBeLessThanOrEqual(68)
      await page.keyboard.press('Escape')
      await page.locator('[data-test-long-list]').click()
      await voice.click()
      const search = menu.locator('input')
      await search.waitFor()
      expect(await rows.count()).toBe(49)
      expect(await menu.locator('[data-voice-preview], [data-voice-custom-open], [data-voice-custom], [data-voice-clear]').count()).toBe(0)
      if (process.env.NOMI_VOICE_EVIDENCE) await menu.screenshot({ path: process.env.NOMI_VOICE_EVIDENCE + '/' + lang + '-runway.png' })
      expect(await menu.locator('[data-nomi-select-inline-rows]').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
      const start = (await search.boundingBox())!
      for (const [query, n] of [['Rachel', 1], ['nobody-703', 0], ['', 49], ['Rachel', 1]] as const) {
        await search.fill(query)
        await expect.poll(() => rows.count()).toBe(n)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const end = (await search.boundingBox())!
        expect(Math.abs(end.y - start.y)).toBeLessThanOrEqual(1)
        expect(Math.abs(end.x - start.x)).toBeLessThanOrEqual(1)
      }
      await rows.getByText('Rachel', { exact: true }).click()
      expect(await voice.innerText()).toBe('Rachel')
      await page.close()
    }
  } finally {
    await browser.close()
  }
}, 30_000)
