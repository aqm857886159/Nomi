import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { expect, it } from 'vitest'
import tailwindConfig from '../../../../../tailwind.config'
import { bundleProduct, openProductPage } from '../../../../design/productPage.testkit'

const HOST = (locale: string, colorScheme: string) => `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { buildNomiTheme, nomiCssVariablesResolver } from './src/theme/nomiTheme'
import i18n from './src/i18n'
import { seedAudioDubbingParams, seedAudioGenerateParams } from './electron/shared/audioCapabilities/seedAudio15WireFacts'
import { constrainParameterControls } from './electron/shared/videoCapabilities/crossFieldConstraints'
import { SubtitleChoices, VideoOutputSwitch } from './src/workbench/generationCanvas/nodes/controls/VoiceOutputs'
import { subtitleChoices } from './src/workbench/generationCanvas/nodes/controls/voiceOutputModel'
import { parameterControlChangePatch } from './src/workbench/generationCanvas/nodes/controls/parameterControlModel'

function Rows({ mode, count, pending = false, subtitlesOnly = false }) {
  const controls = constrainParameterControls(mode === 'generate' ? seedAudioGenerateParams() : seedAudioDubbingParams(), {}, { video_ref: count })
    .map(control => ({ ...control, binding: 'parameter' }))
  const formats = key => subtitleChoices(controls.find(control => control.key === key), controls)
  const [meta, setMeta] = React.useState({ include_video: count > 0 || pending, include_srt: true, include_jsonl: true, include_source_jsonl: true })
  const commit = edits => setMeta(previous => Object.assign({}, previous, ...edits.map(({control, value}) => parameterControlChangePatch(control, value))))
  return <div style={{ width: subtitlesOnly ? 220 : 294 }} className="grid gap-2 bg-nomi-paper" data-output-panel={subtitlesOnly ? 'narrow' : mode}>
    {!subtitlesOnly && <VideoOutputSwitch control={controls.find(control => control.key === 'include_video')} meta={meta} onParameterControlChange={(control, value) => commit([{control, value}])} />}
    {!pending && <SubtitleChoices formats={formats('include_srt')} hasSource={mode === 'dubbing'} meta={meta} onParameterControlsChange={commit} />}
    {mode === 'dubbing' && <SubtitleChoices formats={formats('include_source_srt')} hasSource meta={meta} onParameterControlsChange={commit} />}
  </div>
}
i18n.changeLanguage('${locale}').then(() => createRoot(document.getElementById('root')).render(
  <MantineProvider theme={buildNomiTheme()} cssVariablesResolver={nomiCssVariablesResolver} forceColorScheme="${colorScheme}">
    <div className="grid gap-3 p-3"><Rows mode="generate" count={0} /><Rows mode="dubbing" count={1} /><Rows mode="generate" count={0} pending /><Rows mode="dubbing" count={1} subtitlesOnly /></div>
  </MantineProvider>
))
`

it.each([['zh-CN', 'light'], ['en', 'dark']])('%s %s: 294px 和 220px 内容宽度的字幕行完整，格式对齐且可用文字和键盘独立选择', async (locale, colorScheme) => {
  const require = createRequire(import.meta.url)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: [
    'src/workbench/generationCanvas/nodes/controls/VoiceOutputs.tsx', 'src/design/forms.tsx',
  ], safelist: [] })]).process('@tailwind base; @tailwind components; @tailwind utilities;', { from: undefined })
  const script = await bundleProduct(HOST(locale, colorScheme))
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 360 } })
    await openProductPage(page, { colorScheme: colorScheme as 'light' | 'dark', styles: [readFileSync(require.resolve('@mantine/core/styles.css'), 'utf8'), css.css], scripts: [script] })
    const rows = page.locator('[data-subtitle-options], [data-voice-video-output]')
    await rows.first().waitFor()
    expect(await rows.count()).toBe(8)
    const sizes = await rows.evaluateAll(elements => elements.map(element => {
      const row = element.getBoundingClientRect()
      const label = element.firstElementChild!.getBoundingClientRect()
      const last = element.lastElementChild!.getBoundingClientRect()
      const options = [...element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].filter(option => option.getAttribute('role') !== 'switch')
        .map(option => ({ box: option.getBoundingClientRect(), label: option.labels![0]!.getBoundingClientRect() }))
      const hint = element.childElementCount === 3 ? element.children[1]?.getBoundingClientRect() : undefined
      return {
        label: element.firstElementChild!.textContent,
        labelWidth: label.width, contentWidth: last.width,
        height: row.height, labelHeight: label.height,
        hintHeight: hint?.height ?? 0,
        inside: last.right <= row.right + 0.5 && last.left >= label.right && options.every(option => option.label.right <= row.right + 0.5),
        options: options.length,
        oneLine: options.every(option => option.box.top === options[0]!.box.top && option.label.height <= 20),
        columns: options.map(option => option.box.left),
      }
    }))
    expect(sizes.map(row => row.options)).toEqual([0, 2, 0, 2, 2, 0, 2, 2])
    for (const size of sizes) {
      expect(size.height, size.label ?? '').toBe(32)
      expect(size.inside, size.label ?? '').toBe(true)
      expect(size.labelHeight, JSON.stringify(size)).toBeLessThanOrEqual(20)
      expect(size.hintHeight, JSON.stringify(size)).toBeLessThanOrEqual(20)
      expect(size.oneLine, size.label ?? '').toBe(true)
    }
    expect(sizes[3]!.columns).toEqual(sizes[4]!.columns)
    expect(sizes[6]!.columns).toEqual(sizes[7]!.columns)
    const dubbing = page.locator('[data-output-panel="dubbing"]')
    const translated = dubbing.locator('[data-subtitle-options="include_srt"]')
    const source = dubbing.locator('[data-subtitle-options="include_source_srt"]')
    const translatedSrt = translated.getByRole('checkbox', { name: 'SRT', exact: true })
    const translatedJsonl = translated.getByRole('checkbox', { name: 'JSONL', exact: true })
    const sourceSrt = source.getByRole('checkbox', { name: 'SRT', exact: true })
    const sourceJsonl = source.getByRole('checkbox', { name: 'JSONL', exact: true })
    expect(await translatedSrt.isChecked()).toBe(true)
    expect(await translatedJsonl.isChecked()).toBe(true)
    expect(await sourceSrt.isChecked()).toBe(false)
    expect(await sourceJsonl.isChecked()).toBe(true)
    expect(await translatedSrt.getAttribute('aria-description')).toContain('SRT')
    expect(await translatedJsonl.getAttribute('aria-description')).toContain('JSONL')
    expect(await translated.locator('[title]').allTextContents()).toEqual(expect.arrayContaining(['SRT', 'JSONL']))
    expect(await translated.locator('[title]').evaluateAll(elements => elements.map(element => element.getAttribute('title')))).toEqual(expect.arrayContaining([
      await translatedSrt.getAttribute('aria-description'), await translatedJsonl.getAttribute('aria-description'),
    ]))
    await translated.locator('label').filter({ hasText: /^JSONL$/ }).click()
    expect(await translatedJsonl.isChecked()).toBe(false)
    expect(await translatedSrt.isChecked()).toBe(true)
    await sourceSrt.focus()
    await sourceSrt.press('Space')
    expect(await sourceSrt.isChecked()).toBe(true)
    expect(await sourceJsonl.isChecked()).toBe(true)
    expect(await translatedJsonl.isChecked()).toBe(false)
    await sourceSrt.press('Tab')
    expect(await sourceJsonl.evaluate(element => element === document.activeElement)).toBe(true)
    await sourceJsonl.press('Space')
    expect(await sourceJsonl.isChecked()).toBe(false)
    expect(await sourceSrt.isChecked()).toBe(true)
    expect(await translatedSrt.isChecked()).toBe(true)
    expect(await dubbing.getByRole('switch').isChecked()).toBe(true)
  } finally { await browser.close() }
}, 60_000)
