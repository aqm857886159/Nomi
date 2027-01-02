import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { expect, it } from 'vitest'
import tailwindConfig from '../../../../tailwind.config'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'

const host = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { MantineProvider } from '@mantine/core'
import { buildNomiTheme, nomiCssVariablesResolver } from './src/theme/nomiTheme'
import i18n from './src/i18n'
import InlineParameterBar from './src/workbench/generationCanvas/nodes/InlineParameterBar'
import { composerBarSummary } from './src/workbench/generationCanvas/nodes/composerBarSummary'
import { resolveArchetypeForOption, resolveRenderedControls, resolveRenderedMode } from './src/workbench/generationCanvas/nodes/nodeModelArchetype'
import { parameterControlChangePatch } from './src/workbench/generationCanvas/nodes/controls/parameterControlModel'
import { variantRecordedInMeta } from './electron/shared/modelArchetypes'
import { BUILTIN_VOICE_SUCCESSORS } from './electron/shared/audioCapabilities/seedAudio15WireFacts'
import { MODEL_ARCHETYPES } from './electron/shared/modelArchetypes/builtInCatalog'

const { lang, theme, scenario } = document.documentElement.dataset
history.replaceState({}, '', '?lang=' + lang)
const choice = (key, label, labels) => ({
  key, label, type: 'select', binding: 'parameter',
  options: labels.map((label, i) => ({ value: String(i), label })), defaultValue: '0',
})
const controls = {
  short: [choice('resolution', '清晰度', ['1K', '2K'])],
  labels: [choice('workflow_model', 'Model', ['Short', 'Much longer workflow label'])],
  dense: [choice('aspect_ratio', '比例', Array.from({length: 56}, (_, i) => (i+1) + ':9'))],
  long: [choice('workflow_model', '模型文件', ['Very-long-unbroken-workflow-model-filename-without-spaces.safetensors', 'A second model file', 'Third model file'])],
}
function Fixture() {
  const [meta, setMeta] = React.useState({})
  const model = { value: 'fixture', modelKey: 'fixture', vendor: 'apimart', label: 'Model', kind: 'image' }
  return <div data-shell-main data-workspace-input-active="true" style={{ position: 'fixed', inset: '40px 0 0' }}>
    <div className="bg-nomi-paper" style={{ position: 'fixed', right: 8, bottom: 32, width: 'max-content' }}>
      <InlineParameterBar modelOptions={[model]} selectedModelOption={model} hideModel
        modelCatalogStatus={{ status: 'ready', message: '' }}
        renderedControls={controls[scenario]} archetype={null} meta={meta}
        onModelChange={() => {}}
        onCatalogControlChange={(control, value) => setMeta(previous => ({...previous, [control.key]: value}))}
        onParameterControlChange={(control, value) => setMeta(previous => ({...previous, [control.key]: value}))}
      />
    </div>
  </div>
}
function VoiceFixture() {
  const { t } = useTranslation()
  const profile = MODEL_ARCHETYPES.find(({ id }) => id === 'seed-audio-1.5')
  const option = { value: profile.id, modelKey: profile.id, vendor: 'apimart', vendorName: 'APIMart', label: profile.label, kind: 'audio', meta: { archetypeId: profile.id } }
  const [meta, setMeta] = React.useState(() => ({ modelKey: profile.id, modelVendor: 'apimart', preset_voice: BUILTIN_VOICE_SUCCESSORS.alloy.presetVoice }))
  const context = { plannedModeId: profile.defaultModeId, counts: { video_ref: 1 } }
  const controls = resolveRenderedControls(option, meta, false, false, context)
  const mode = resolveRenderedMode(option, meta, false, context)
  const summary = composerBarSummary({ t, workflowParamCount: undefined, isImageLike: false, isVideoLike: false, controls, meta, mode, sendCost: undefined, spokenLine: '' })
  const commit = (changes) => setMeta((previous) => changes.reduce((next, { control, value }) => ({ ...next, ...parameterControlChangePatch(control, value) }), previous))
  return <div style={{ position: 'relative', width: 680, height: 500 }}>
    <div className="bg-nomi-paper" style={{ position: 'absolute', left: 28, top: 420, width: 600 }}>
      <InlineParameterBar modelOptions={[option]} selectedModelOption={option}
        modelCatalogStatus={{ status: 'ready', message: '' }}
        renderedControls={controls} archetype={resolveArchetypeForOption(option, variantRecordedInMeta(meta, meta.modelKey))} meta={meta}
        onModelChange={() => {}}
        onCatalogControlChange={(control, value) => setMeta((previous) => ({ ...previous, [control.key]: value }))}
        onParameterControlChange={(control, value) => commit([{ control, value }])}
        onParameterControlsChange={commit}
        footer={{ singleLine: true }}
        {...summary}
      />
    </div>
  </div>
}
i18n.changeLanguage(lang).then(() => createRoot(document.getElementById('root')).render(
  <MantineProvider theme={buildNomiTheme()} cssVariablesResolver={nomiCssVariablesResolver} forceColorScheme={theme}>
    <div data-workspace-input-active="true">{scenario === 'voice' ? <VoiceFixture/> : <Fixture/>}</div>
  </MantineProvider>
))
`

const panelSelector = '[data-agent-parameter-panel]'
const triggerSelector = 'button[data-parameter-summary]'

async function measure(page: Page, label: string) {
  const panel = page.locator(panelSelector)
  await panel.waitFor({ state: 'visible' })
  const result = await panel.evaluate(el => {
    const box = el.getBoundingClientRect()
    const trigger = document.querySelector('button[data-parameter-summary]')!.getBoundingClientRect()
    const scroll = el.firstElementChild!
    const overflow = [...el.querySelectorAll<HTMLElement>('[role="radio"], [data-parameter-range-header], [data-subtitle-options], [data-voice-video-output]')]
      .filter(item => item.scrollWidth > item.clientWidth + 1).map(item => item.textContent)
    return { x: box.x, y: box.y, width: box.width, height: box.height, trigger: { left: trigger.left, top: trigger.top, right: trigger.right }, scrolls: scroll.scrollHeight > scroll.clientHeight + 1, overflow }
  })
  console.log(label, JSON.stringify(result))
  if (process.env.PARAMETER_PANEL_EVIDENCE) await page.screenshot({ path: join(process.env.PARAMETER_PANEL_EVIDENCE, label + '.png'), animations: 'disabled' })
  return result
}

it('尺寸由实际内容派生，320 封顶，窄视口与选项交互不改变这一几何事实', async () => {
  const require = createRequire(import.meta.url)
  const script = await bundleProduct(host)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: [
    'src/design/*.tsx', 'src/workbench/generationCanvas/nodes/{controls/,}*.tsx',
  ], safelist: [] })]).process('@tailwind base; @tailwind utilities;', { from: undefined })
  const styles = [readFileSync(require.resolve('@mantine/core/styles.css'), 'utf8'), css.css]
  const browser = await chromium.launch()
  try {
    for (const [lang, theme] of [['zh-CN', 'light'], ['en', 'dark']] as const) {
      for (const scenario of ['short', 'labels', 'long', 'dense', 'voice'] as const) {
        const page = await browser.newPage({ viewport: { width: 700, height: 720 }, locale: lang })
        page.setDefaultTimeout(5000)
        await openProductPage(page, { styles, scripts: [
          `Object.assign(document.documentElement.dataset, ${JSON.stringify({ lang, theme, scenario })})`, script,
        ] })
        const trigger = page.locator(triggerSelector)
        const panel = page.locator(panelSelector)
        await trigger.waitFor()
        await page.evaluate(() => document.fonts.ready)
        await trigger.click()
        const initial = await measure(page, lang + '-' + scenario)
        expect(initial.width).toBeLessThanOrEqual(320)
        expect(initial.x).toBeGreaterThanOrEqual(8)
        expect(initial.x + initial.width).toBeLessThanOrEqual(692)
        const center = (initial.trigger.left + initial.trigger.right) / 2
        const anchoredLeft = Math.max(8, Math.min(center - initial.width / 2, 692 - initial.width))
        expect(Math.abs(initial.x - anchoredLeft)).toBeLessThanOrEqual(1)
        expect(initial.overflow).toEqual([])
        if (scenario === 'short') {
          expect(initial.width).toBeLessThan(250)
          expect(initial.width).toBeGreaterThan(68)
          await panel.getByRole('radio').last().click()
          expect(await panel.getByRole('radio').last().getAttribute('aria-checked')).toBe('true')
          expect(await measure(page, lang + '-short-selected')).toMatchObject({ x: initial.x, y: initial.y, width: initial.width })
        }
        if (scenario === 'labels') {
          expect(initial.width).toBeLessThan(320)
          await panel.getByRole('radio').last().click()
          expect(await panel.getByRole('radio').last().getAttribute('aria-checked')).toBe('true')
          expect(await measure(page, lang + '-labels-selected')).toMatchObject({ x: initial.x, y: initial.y, width: initial.width, overflow: [] })
        }
        if (scenario === 'long') {
          expect(initial.width).toBe(320)
          await panel.getByRole('radio').first().click()
          expect(await panel.getByRole('radio').first().getAttribute('aria-checked')).toBe('true')
        }
        if (scenario === 'dense') {
          expect(await panel.getByRole('radio').count()).toBe(56)
          const radio = panel.getByRole('radio').last()
          await radio.scrollIntoViewIfNeeded()
          await radio.click()
          expect(await radio.getAttribute('aria-checked')).toBe('true')
          await page.setViewportSize({width: 260, height: 200})
          await expect.poll(async () => {
            const rect = (await panel.boundingBox())!
            return rect.x >= 8 && rect.x + rect.width <= 252 && rect.y >= 40 && rect.y + rect.height <= 192
          }).toBe(true)
          const narrow = await measure(page, lang + '-dense-narrow')
          expect(narrow.x).toBeGreaterThanOrEqual(8)
          expect(narrow.x + narrow.width).toBeLessThanOrEqual(252)
          expect(narrow.y).toBeGreaterThanOrEqual(40)
          expect(narrow.y + narrow.height).toBeLessThanOrEqual(192)
          expect(narrow.scrolls || await panel.locator('[data-option-group-capped]').count() > 0).toBe(true)
          expect(narrow.overflow).toEqual([])
          const first = panel.getByRole('radio').first()
          await first.scrollIntoViewIfNeeded()
          await first.click()
          expect(await first.getAttribute('aria-checked')).toBe('true')
        }
        if (scenario === 'voice') {
          expect(await panel.getByRole('slider').count()).toBe(3)
          const first = panel.getByRole('slider').first()
          const firstValue = await first.getAttribute('aria-valuenow')
          const track = (await panel.locator('.mantine-Slider-trackContainer').first().boundingBox())!
          const thumb = (await first.boundingBox())!
          expect(track.width).toBeGreaterThan(100)
          await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2)
          await page.mouse.down()
          await page.mouse.move(track.x + track.width * 0.8, track.y + track.height / 2, { steps: 5 })
          await page.mouse.up()
          await expect.poll(() => first.getAttribute('aria-valuenow')).not.toBe(firstValue)
          const outputs = panel.locator('[data-parameter-stack=outputs]')
          expect(await outputs.locator('[data-voice-video-output]').count()).toBe(1)
          expect(await outputs.locator('[data-subtitle-options]').count()).toBe(1)
          const video = outputs.getByRole('switch')
          const videoTrack = outputs.locator('.mantine-Switch-track')
          await videoTrack.click()
          expect(await video.isChecked()).toBe(true)
          const changed = await measure(page, lang + '-voice-selected')
          expect(changed).toMatchObject({ x: initial.x, y: initial.y, width: initial.width, overflow: [] })
          await page.setViewportSize({ width: 300, height: 500 })
          await expect.poll(async () => {
            const rect = (await panel.boundingBox())!
            return rect.x >= 8 && rect.x + rect.width <= 292 && rect.y >= 8 && rect.y + rect.height <= 492
          }).toBe(true)
          const narrowVoice = await measure(page, lang + '-voice-narrow')
          expect(narrowVoice.overflow).toEqual([])
          await videoTrack.click()
          expect(await video.isChecked()).toBe(false)
        }
        await page.keyboard.press('Escape')
        await panel.waitFor({ state: 'hidden' })
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}, 45_000)
