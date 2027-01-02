import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { expect, it } from 'vitest'
import tailwindConfig from '../../../../../tailwind.config'
import { bundleProduct, openProductPage } from '../../../../design/productPage.testkit'

const HOST = (language: string, colorScheme: string) => `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { buildNomiTheme, nomiCssVariablesResolver } from './src/theme/nomiTheme'
import i18n from './src/i18n'
import { seedAudioGenerateParams } from './electron/shared/audioCapabilities/seedAudio15WireFacts'
import { ParameterPanelGroup } from './src/workbench/generationCanvas/nodes/controls/ParameterControlBody'

const ranges = seedAudioGenerateParams().filter(control => control.type === 'number').map(control => ({ ...control, binding: 'parameter' }))
function Host() {
  const [meta, setMeta] = React.useState({})
  const [writes, setWrites] = React.useState(0)
  return <MantineProvider theme={buildNomiTheme()} cssVariablesResolver={nomiCssVariablesResolver} forceColorScheme="${colorScheme}">
    <div style={{ width: 320 }} className="bg-nomi-paper p-3">
      {ranges.map(control => <ParameterPanelGroup key={control.key} control={control} meta={meta}
        onCatalogControlChange={() => {}}
        onParameterControlChange={(control, value) => {
          setMeta(values => ({ ...values, [control.key]: value }))
          setWrites(count => count + 1)
        }} />)}
      <output data-writes>{writes}</output>
    </div>
  </MantineProvider>
}
i18n.changeLanguage('${language}').then(() => createRoot(document.getElementById('root')).render(<Host />))
`

it.each([
  ['zh-CN', 'light', '语速'],
  ['en', 'dark', 'Speed'],
])('%s %s: tuning rows fit together and remain editable with a thin, full-hit-area slider', async (language, colorScheme, label) => {
  const require = createRequire(import.meta.url)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: [
    'src/workbench/generationCanvas/nodes/controls/ParameterRangeInput.tsx',
    'src/workbench/generationCanvas/nodes/controls/ParameterControlBody.tsx',
    'src/design/forms.tsx',
  ], safelist: [] })]).process('@tailwind base; @tailwind utilities;', { from: undefined })
  const script = await bundleProduct(HOST(language, colorScheme))
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 450, height: 350 } })
    await openProductPage(page, { styles: [readFileSync(require.resolve('@mantine/core/styles.css'), 'utf8'), css.css], scripts: [script] })
    const groups = page.locator('[data-agent-parameter-control]')
    await groups.first().waitFor()
    expect(await groups.count()).toBe(3)
    const height = await groups.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height))
    expect(height.every(value => value >= 40 && value <= 43), String(height)).toBe(true)
    expect(height.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(130)
    const speech = groups.first()
    const title = speech.getByText(label, { exact: true })
    const readout = speech.getByRole('textbox', { name: label })
    const slider = speech.getByRole('slider', { name: label })
    const writes = page.locator('[data-writes]')
    const titleBox = (await title.boundingBox())!
    const readoutBox = (await readout.boundingBox())!
    const sliderBox = (await slider.boundingBox())!
    expect(Math.abs(titleBox.y + titleBox.height / 2 - readoutBox.y - readoutBox.height / 2)).toBeLessThanOrEqual(1)
    expect(readoutBox.x).toBeGreaterThan(titleBox.x + titleBox.width)
    expect(sliderBox.y).toBeGreaterThan(titleBox.y + titleBox.height)
    expect(await readout.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
    expect(await slider.evaluate(element => element.closest('.mantine-Slider-root')!.getBoundingClientRect().height)).toBe(24)
    expect(await slider.evaluate(element => element.getBoundingClientRect().height)).toBe(12)
    await readout.hover()
    expect(await readout.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
    await readout.click()
    expect(await readout.evaluate(element => getComputedStyle(element).boxShadow)).not.toBe('none')
    await readout.fill('25')
    expect(await writes.textContent()).toBe('0')
    await readout.press('Enter')
    await expect.poll(() => writes.textContent()).toBe('1')
    expect(await slider.getAttribute('aria-valuenow')).toBe('25')
    await readout.fill('101')
    await expect.poll(() => readout.getAttribute('aria-invalid')).toBe('true')
    expect(await speech.getByRole('status').isVisible()).toBe(true)
    await readout.press('Enter')
    await expect.poll(() => writes.textContent()).toBe('2')
    expect(await readout.inputValue(), '超出范围的落到最近能用的那个').toBe('100')
    await readout.fill('25')
    await readout.press('Enter')
    await expect.poll(() => writes.textContent()).toBe('3')
    await readout.fill('50')
    await readout.press('Escape')
    expect(await readout.inputValue()).toBe('25')
    await slider.focus()
    await slider.press('ArrowRight')
    await expect.poll(() => writes.textContent()).toBe('4')
    expect(await readout.inputValue()).toBe('26')
    const track = speech.locator('.mantine-Slider-trackContainer')
    const trackBox = (await track.boundingBox())!
    const currentThumb = (await slider.boundingBox())!
    await page.mouse.move(currentThumb.x + currentThumb.width / 2, currentThumb.y + currentThumb.height / 2)
    await page.mouse.down()
    await page.mouse.move(trackBox.x + trackBox.width * 0.8, trackBox.y + trackBox.height - 2, { steps: 5 })
    expect(await writes.textContent()).toBe('4')
    await page.mouse.up()
    await expect.poll(() => writes.textContent()).toBe('5')
  } finally {
    await browser.close()
  }
}, 60_000)
