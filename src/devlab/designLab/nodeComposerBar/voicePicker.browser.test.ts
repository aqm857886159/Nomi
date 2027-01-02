import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium, type Page } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { expect, it } from 'vitest'
import tailwindConfig from '../../../../tailwind.config'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'

// Silent PCM fixture. Chromium decodes and advances the actual audio clock.
// No fixture enters the production voice sample directory.
function localAudioFixture(): string {
  const samples = 4 * 8_000
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8_000, 24)
  wav.writeUInt32LE(16_000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  return 'data:audio/wav;base64,' + wav.toString('base64')
}

const longNotice = ('完整发送文字 / Full outbound line — This exact wording must remain readable. ').repeat(8).trim()

const host = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { buildNomiTheme, nomiCssVariablesResolver } from './src/theme/nomiTheme'
import { LabLocaleGate } from './src/devlab/designLab/labLocaleGate'
import { VoicePicker } from './src/workbench/generationCanvas/nodes/controls/VoicePicker'
import { VoicePreviewSampleContext } from './src/workbench/generationCanvas/nodes/controls/voicePreview'
import { BUILTIN_VOICE_SUCCESSORS } from './electron/shared/audioCapabilities/seedAudio15WireFacts'
const { lang, theme } = document.documentElement.dataset
history.replaceState({}, '', '?lang=' + lang)
const nativeAudio = window.Audio
window.voiceAudio = []
window.Audio = function(url) {
  const audio = new nativeAudio(url)
  window.voiceAudio.push(audio)
  return audio
}
const six = Object.values(BUILTIN_VOICE_SUCCESSORS).map(voice => ({ value: voice.presetVoice, label: voice.zh }))
const long = [...six, ...Array.from({ length: 43 }, (_, i) => ({ value: 'speaker://extra' + i, label: 'Extra ' + i }))]
const noticeText = ${JSON.stringify(longNotice)}
const sameNameOtherId = [{ value: 'Vivi', label: 'Vivi' }, { value: 'Maya', label: 'Maya' }]
function Host() {
  const [kind, changeKind] = React.useState('seed')
  const [raw, setRaw] = React.useState('')
  const [visible, setVisible] = React.useState(true)
  const commits = React.useRef(0)
  window.changeKind = changeKind
  window.setVisible = setVisible
  const isEnum = kind === 'enum'
  const control = {
    key: isEnum ? 'voice_preset_id' : 'preset_voice',
    type: isEnum ? 'select' : 'text', label: '音色', binding: 'parameter',
    options: isEnum ? sameNameOtherId : [], presets: isEnum ? undefined : kind === 'long' ? long : six,
    defaultValue: isEnum ? 'Maya' : undefined,
  }
  const meta = { modelKey: kind, modelVendor: kind, [control.key]: raw || (isEnum ? 'Maya' : '') }
  const sample = id => six.some(option => option.value === id) ? ${JSON.stringify(localAudioFixture())} : id === 'speaker://extra0' ? 'data:audio/wav;base64,YmFk' : undefined
  return <MantineProvider theme={buildNomiTheme()} cssVariablesResolver={nomiCssVariablesResolver} forceColorScheme={theme}>
    <LabLocaleGate locale={lang}>
      <VoicePreviewSampleContext.Provider value={sample}>
        <div style={{ position: 'absolute', left: 32, top: 410 }}>
          {visible && <VoicePicker control={control} meta={meta} notice={raw ? { text: noticeText, tone: 'plain' } : undefined}
            onCommit={value => { commits.current++; setRaw(value) }} />}
        </div>
        <output data-test-raw>{raw}</output>
        <output data-test-commits>{commits.current}</output>
        <button data-test-outside>Outside</button>
      </VoicePreviewSampleContext.Provider>
    </LabLocaleGate>
  </MantineProvider>
}
createRoot(document.getElementById('root')).render(<Host />)
`
async function audioState(page: Page) {
  return page.evaluate(() => (window as unknown as { voiceAudio: HTMLAudioElement[] }).voiceAudio.map(item => ({ paused: item.paused, time: item.currentTime })))
}
async function startsPlaying(page: Page) {
  await expect.poll(async () => (await audioState(page)).filter(a => !a.paused && a.time > 0).length).toBe(1)
}
async function stopped(page: Page) {
  await expect.poll(async () => (await audioState(page)).every(a => a.paused)).toBe(true)
}

it('试听只听，点姓名才改选。本地音频、取消、键盘、自填、搜索与模型变化均用真实 VoicePicker', async () => {
  const require = createRequire(import.meta.url)
  const script = await bundleProduct(host)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: [
    'src/design/*.tsx', 'src/workbench/generationCanvas/nodes/controls/*.tsx',
  ], safelist: [] })]).process('@tailwind base; @tailwind utilities;', { from: undefined })
  const styles = [readFileSync(require.resolve('@mantine/core/styles.css'), 'utf8'), css.css]
  const browser = await chromium.launch()
  try {
    for (const [lang, theme] of [['zh-CN', 'light'], ['en', 'dark']] as const) {
      const page = await browser.newPage({ viewport: { width: 390, height: 660 }, locale: lang })
      page.setDefaultTimeout(5000)
      await openProductPage(page, { styles, scripts: [
        `Object.assign(document.documentElement.dataset, ${JSON.stringify({ lang, theme })})`, script,
      ] })
      const voice = page.locator('[data-voice-picker] button[aria-haspopup=listbox]')
      const menu = page.locator('[data-nomi-select-dropdown]:visible')
      const rows = menu.getByRole('option')
      const previews = menu.locator('[data-voice-preview]')
      const list = menu.locator('[data-nomi-select-inline-rows]')
      const commits = page.locator('[data-test-commits]')
      const raw = page.locator('[data-test-raw]')
      const custom = menu.locator('[data-voice-custom] input')
      const snapshot = async (name: string) => {
        if (process.env.NOMI_VOICE_EVIDENCE) await menu.screenshot({ path: process.env.NOMI_VOICE_EVIDENCE + '/' + lang + '-' + name + '.png' })
      }
      await voice.click()
      await menu.waitFor()
      expect(await rows.count()).toBe(6)
      expect(await previews.count()).toBe(6)
      expect(await menu.getByRole('listbox').locator('button').count()).toBe(0)
      expect(await list.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
      expect((await menu.boundingBox())!.width).toBeLessThanOrEqual(320)
      for (let i = 0; i < 6; i++) {
        const box = (await rows.nth(i).boundingBox())!
        const icon = (await previews.nth(i).boundingBox())!
        expect(box.height).toBe(38)
        expect(Math.abs(box.y + box.height / 2 - icon.y - icon.height / 2)).toBeLessThanOrEqual(1)
      }
      const unchosenWidth = (await menu.boundingBox())!.width
      const unchosenHeight = (await menu.boundingBox())!.height
      const notice = page.locator('[data-voice-picker] [data-parameter-help]')
      expect(await notice.count()).toBe(0)
      expect(await menu.locator('[data-voice-custom] button:visible').count()).toBe(0)
      await snapshot('six-with-local-test-fixtures')
      await previews.first().click()
      await startsPlaying(page)
      expect(await previews.first().getAttribute('aria-pressed')).toBe('true')
      expect(await commits.innerText()).toBe('0')
      expect(await raw.innerText()).toBe('')
      await snapshot('preview-playing')
      await previews.nth(1).click()
      await startsPlaying(page)
      expect((await audioState(page))[0]!.paused).toBe(true)
      expect(await previews.first().getAttribute('aria-pressed')).toBe('false')
      await previews.nth(1).click()
      await stopped(page)
      expect(await commits.innerText()).toBe('0')
      await previews.nth(2).click()
      await startsPlaying(page)
      await rows.getByText('Vivi', { exact: true }).click()
      await menu.waitFor({ state: 'hidden' })
      await stopped(page)
      expect(await voice.innerText()).toBe('Vivi')
      expect(await commits.innerText()).toBe('1')
      await voice.click()
      expect((await menu.boundingBox())!.height).toBeCloseTo(unchosenHeight, 0)
      expect(await menu.locator('[data-parameter-notice]').count()).toBe(0)
      expect((await menu.boundingBox())!.width).toBeLessThanOrEqual(320)
      expect((await menu.boundingBox())!.width).toBeCloseTo(unchosenWidth, 0)
      expect(await menu.locator('[data-voice-custom] [data-voice-clear]').count()).toBe(0)
      const clearSelected = menu.locator('[data-voice-clear]')
      expect(await clearSelected.getAttribute('aria-label')).toContain('Vivi')
      const selectedRow = (await rows.first().boundingBox())!
      const selectedClear = (await clearSelected.boundingBox())!
      expect(Math.abs(selectedRow.y + selectedRow.height / 2 - selectedClear.y - selectedClear.height / 2)).toBeLessThanOrEqual(1)
      await clearSelected.hover()
      await snapshot('chosen-clear-hover')
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      await notice.hover()
      const tip = page.locator('[data-parameter-help-text]')
      await tip.waitFor()
      expect(await page.getByRole('tooltip').textContent()).toBe(longNotice)
      expect(await tip.evaluate(el => {
        const box = el.getBoundingClientRect()
        return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight
          && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
      })).toBe(true)
      await notice.click()
      await page.locator('[data-test-outside]').hover()
      await tip.waitFor()
      await page.keyboard.press('Escape')
      await tip.waitFor({ state: 'hidden' })
      await voice.focus()
      await page.keyboard.press('Tab')
      expect(await notice.evaluate(el => document.activeElement === el)).toBe(true)
      await tip.waitFor()
      expect(await page.getByRole('tooltip').textContent()).toBe(longNotice)
      await page.keyboard.press('Escape')
      await tip.waitFor({ state: 'hidden' })
      expect(await commits.innerText()).toBe('1')
      expect(await voice.innerText()).toBe('Vivi')

      // The preview is keyboard reachable from the short-list trigger.
      await voice.focus()
      await voice.press('Space')
      await menu.waitFor()
      await voice.press('Tab')
      expect(await previews.first().evaluate(el => document.activeElement === el)).toBe(true)
      await page.keyboard.press('Space')
      await startsPlaying(page)
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      await stopped(page)
      expect(await voice.innerText()).toBe('Vivi')
      await voice.click()
      await previews.nth(3).click()
      await startsPlaying(page)
      await page.locator('[data-test-outside]').click()
      await menu.waitFor({ state: 'hidden' })
      await stopped(page)
      expect(await commits.innerText()).toBe('1')

      await voice.click()
      await custom.fill('bad voice id')
      await custom.press('Enter')
      expect(await custom.getAttribute('aria-invalid')).toBe('true')
      expect(await commits.innerText()).toBe('1')
      await custom.fill('file://voice-valid-custom')
      await custom.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, isComposing: true })))
      expect(await commits.innerText()).toBe('1')
      // 组字中的 Esc 是给输入法的：菜单不收，敲的字还在。
      await custom.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, isComposing: true })))
      await page.waitForTimeout(200)
      expect(await custom.inputValue()).toBe('file://voice-valid-custom')
      expect(await menu.isVisible()).toBe(true)
      await custom.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      expect(await voice.innerText()).toBe('Vivi')
      await voice.click()
      // 敲了没点对勾就点外面：照样算数（和手敲数字同一个规矩），只有 Esc 作罢。
      await custom.fill('file://voice-left-outside')
      await page.locator('[data-test-outside]').click()
      await menu.waitFor({ state: 'hidden' })
      expect(await raw.innerText()).toBe('file://voice-left-outside')
      expect(await commits.innerText()).toBe('2')
      await voice.click()
      await custom.fill('file://voice-valid-custom')
      await custom.press('Enter')
      await menu.waitFor({ state: 'hidden' })
      expect(await raw.innerText()).toBe('file://voice-valid-custom')
      expect(await commits.innerText()).toBe('3')
      expect(await voice.innerText()).not.toContain('file://')
      await voice.click()
      expect(await custom.inputValue()).toBe('file://voice-valid-custom')
      expect(await menu.locator('[data-voice-custom] [data-voice-clear]').count()).toBe(1)
      await menu.locator('[data-voice-clear]').click()
      await menu.waitFor({ state: 'hidden' })
      expect(await raw.innerText()).toBe('')
      expect(await commits.innerText()).toBe('4')
      expect(await notice.count()).toBe(0)

      await page.evaluate(() => (window as unknown as { changeKind: (value: string) => void }).changeKind('long'))
      await voice.click()
      const search = menu.locator('input').first()
      await search.waitFor()
      expect(await rows.count()).toBe(49)
      expect(await menu.locator('[data-voice-custom-open]').count()).toBe(1)
      const initialSearch = (await search.boundingBox())!
      await previews.first().click()
      await startsPlaying(page)
      await search.fill('Extra 0')
      await stopped(page)
      expect(await rows.count()).toBe(1)
      const filteredSearch = (await search.boundingBox())!
      expect(Math.abs(initialSearch.y - filteredSearch.y)).toBeLessThanOrEqual(1)
      expect(Math.abs(initialSearch.x - filteredSearch.x)).toBeLessThanOrEqual(1)
      await previews.first().click()
      await expect.poll(() => menu.getByRole('status').count()).toBe(1)
      expect(await previews.first().getAttribute('aria-pressed')).toBe('false')
      expect(await commits.innerText()).toBe('4')
      await menu.locator('[data-voice-custom-open]').click()
      await custom.waitFor()
      expect(await custom.evaluate(el => document.activeElement === el)).toBe(true)
      await custom.fill('speaker://custom-long')
      await custom.press('Enter')
      expect(await raw.innerText()).toBe('speaker://custom-long')
      expect(await commits.innerText()).toBe('5')
      await voice.click()
      await menu.locator('[data-voice-clear]').click()
      await menu.waitFor({ state: 'hidden' })
      expect(await raw.innerText()).toBe('')
      await voice.click()
      await previews.first().click()
      await startsPlaying(page)
      // Change model without outside click; the menu itself owns cleanup.
      await page.evaluate(() => (window as unknown as { changeKind: (value: string) => void }).changeKind('enum'))
      await stopped(page)
      await voice.click()
      await menu.waitFor()
      expect(await menu.locator('[data-voice-preview], [data-voice-custom-open], [data-voice-custom], [data-voice-clear]').count()).toBe(0)
      expect(await menu.getByRole('option').count()).toBe(2)
      await rows.getByText('Vivi', { exact: true }).click()
      await menu.waitFor({ state: 'hidden' })
      // 敲到一半型号被换掉：那串字属于旧型号，不写到新型号上。
      await page.evaluate(() => (window as unknown as { changeKind: (value: string) => void }).changeKind('seed'))
      await voice.click()
      const before = await commits.innerText()
      await custom.fill('file://voice-old-model')
      await page.evaluate(() => (window as unknown as { changeKind: (value: string) => void }).changeKind('enum'))
      await menu.waitFor({ state: 'hidden' })
      expect(await commits.innerText()).toBe(before)
      await page.evaluate(() => (window as unknown as { changeKind: (value: string) => void }).changeKind('seed'))
      await voice.click()
      await previews.first().click()
      await startsPlaying(page)
      await page.evaluate(() => (window as unknown as { setVisible: (value: boolean) => void }).setVisible(false))
      await stopped(page)
      await page.close()
    }
  } finally {
    await browser.close()
  }
}, 60_000)

const outboundHost = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { IconClipboard } from '@tabler/icons-react'
import { buildNomiTheme, nomiCssVariablesResolver } from './src/theme/nomiTheme'
import { LabLocaleGate } from './src/devlab/designLab/labLocaleGate'
import InlineParameterBar from './src/workbench/generationCanvas/nodes/InlineParameterBar'
import { composerBarSummary } from './src/workbench/generationCanvas/nodes/composerBarSummary'
import { resolveArchetypeForOption, resolveRenderedControls, resolveRenderedMode } from './src/workbench/generationCanvas/nodes/nodeModelArchetype'
import { parameterControlChangePatch } from './src/workbench/generationCanvas/nodes/controls/parameterControlModel'
import { NodePromptToolIconButton } from './src/workbench/generationCanvas/nodes/NodePromptToolCluster'
import { SEED_AUDIO_15_ARCHETYPE } from './electron/shared/modelArchetypes/seedAudio15'
import { variantRecordedInMeta } from './electron/shared/modelArchetypes'
import { BUILTIN_VOICE_SUCCESSORS } from './electron/shared/audioCapabilities/seedAudio15WireFacts'
const { lang, theme } = document.documentElement.dataset
history.replaceState({}, '', '?lang=' + lang)
const line = lang === 'en' ? 'Morning light on the bay, and a quiet wind moves across the water.' : '晨光落在海面上，微风轻轻吹过平静的水面。'
const profile = SEED_AUDIO_15_ARCHETYPE
const option = { value: profile.id, modelKey: profile.id, vendor: 'apimart', vendorName: 'APIMart', label: profile.label, kind: 'audio', meta: { archetypeId: profile.id } }
function Outbound() {
  const { t } = useTranslation()
  const [meta, setMeta] = React.useState({ modelKey: profile.id, modelVendor: 'apimart', preset_voice: BUILTIN_VOICE_SUCCESSORS.onyx.presetVoice, speech_rate: 12, include_srt: true, include_jsonl: true })
  const [sent, setSent] = React.useState(0)
  const context = { plannedModeId: profile.defaultModeId, counts: { video_ref: 0 } }
  const controls = resolveRenderedControls(option, meta, false, false, context)
  const mode = resolveRenderedMode(option, meta, false, context)
  const summary = composerBarSummary({ t, workflowParamCount: undefined, isImageLike: false, isVideoLike: false, controls, meta, mode, sendCost: undefined, spokenLine: line })
  const commit = (changes) => setMeta(previous => changes.reduce((next, { control, value }) => ({ ...next, ...parameterControlChangePatch(control, value) }), previous))
  return <div data-test-composer className="absolute rounded-nomi-lg border border-nomi-line bg-nomi-paper p-3" style={{ width: 600, left: 48, top: 430 }}>
    <div className="mb-6 text-body-sm text-nomi-ink">{line}</div>
    <InlineParameterBar modelOptions={[option]} modelCatalogStatus={{ status: 'ready', message: '' }} renderedControls={controls}
      selectedModelOption={option} archetype={resolveArchetypeForOption(option, variantRecordedInMeta(meta, meta.modelKey))} meta={meta} onModelChange={() => {}}
      onCatalogControlChange={() => {}} onParameterControlChange={(control, value) => commit([{ control, value }])} onParameterControlsChange={commit}
      footer={{ singleLine: true, tools: <NodePromptToolIconButton toolId="presets" icon={<IconClipboard />} label={t('generationCommon.composerBarV1.promptTools')} />,
        send: { ariaLabel: t('generationCommon.parameters.generationParameters'), onClick: () => setSent(value => value + 1) } }} {...summary} />
    <output hidden data-test-send-count>{sent}</output>
  </div>
}
createRoot(document.getElementById('root')).render(<MantineProvider theme={buildNomiTheme()} cssVariablesResolver={nomiCssVariablesResolver} forceColorScheme={theme}>
  <LabLocaleGate locale={lang}><Outbound /></LabLocaleGate></MantineProvider>)
`

it('600px 生成框：长音色名字旁核对真实发送句，调速和字幕仍在参数面板', async () => {
  const require = createRequire(import.meta.url)
  const script = await bundleProduct(outboundHost)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: [
    'src/design/*.tsx', 'src/workbench/generationCanvas/nodes/{controls/,}*.tsx',
  ], safelist: [] })]).process('@tailwind base; @tailwind utilities;', { from: undefined })
  const styles = [readFileSync(require.resolve('@mantine/core/styles.css'), 'utf8'), css.css]
  const browser = await chromium.launch()
  try {
    for (const [lang, theme, chosen, text] of [
      ['zh-CN', 'light', '磁性解说男声', '发出去的是：用 @音频1（磁性解说男声）的音色朗读：“晨光落在海面上，微风轻轻吹过平静的水面。”'],
      ['en', 'dark', 'Deep male narrator', 'What gets sent: Use the voice in @音频1 to say “Morning light on the bay, and a quiet wind moves across the water.”'],
    ] as const) {
      const page = await browser.newPage({ viewport: { width: 700, height: 720 }, locale: lang, colorScheme: theme })
      page.setDefaultTimeout(6000)
      await openProductPage(page, { styles, scripts: [`Object.assign(document.documentElement.dataset, ${JSON.stringify({ lang, theme })})`, script] })
      const voice = page.locator('[data-voice-picker] button[aria-haspopup=listbox]')
      const help = page.locator('[data-voice-picker] [data-parameter-help]')
      const menu = page.locator('[data-nomi-select-dropdown]:visible')
      const summary = page.locator('[data-parameter-summary]')
      const tip = page.locator('[data-parameter-help-text]')
      const snapshot = async (name: string) => {
        if (process.env.NOMI_VOICE_EVIDENCE) await page.screenshot({ path: process.env.NOMI_VOICE_EVIDENCE + '/' + lang + '-600-' + name + '.png' })
      }
      await voice.waitFor()
      await page.evaluate(() => document.fonts.ready)
      expect(await voice.innerText()).toBe(chosen)
      expect(await help.getAttribute('aria-label')).toBe(lang === 'en' ? 'Full text sent: what is it' : '本次发送的完整文本是什么')
      const composer = (await page.locator('[data-test-composer]').boundingBox())!
      expect(composer.width).toBe(600)
      await snapshot('closed')
      expect(await page.locator('[data-node-composer-footer]').getAttribute('data-node-composer-footer-wrapped')).toBe(null)
      const pieces = await page.locator('[data-node-composer-footer] button:visible').evaluateAll(elements => elements.map(el => el.getBoundingClientRect().toJSON()))
      for (const [index, box] of pieces.entries()) {
        expect(box.top).toBeCloseTo(pieces[0].top + (pieces[0].height - box.height) / 2, 0)
        expect(box.left).toBeGreaterThanOrEqual(composer.x)
        expect(box.right).toBeLessThanOrEqual(composer.x + composer.width)
        if (index) expect(box.left).toBeGreaterThanOrEqual(pieces[index - 1].right - 1)
      }
      await help.hover()
      await tip.waitFor()
      expect(await page.getByRole('tooltip').textContent()).toBe(text)
      await snapshot('full-outbound')
      await page.keyboard.press('Escape')
      await tip.waitFor({ state: 'hidden' })
      await voice.click()
      await menu.waitFor()
      expect(await menu.getByRole('option').count()).toBe(6)
      expect(await menu.locator('[data-voice-preview], [data-parameter-notice]').count()).toBe(0)
      // Mantine's enter transition can start at zero opacity even after waitFor('visible').
      await page.waitForTimeout(180)
      await snapshot('six-names')
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      await summary.click()
      const panel = page.locator('[data-agent-parameter-panel]')
      await panel.waitFor()
      expect(await panel.getByRole('slider').count()).toBe(3)
      expect(await panel.getByRole('slider').first().getAttribute('aria-valuenow')).toBe('12')
      expect(await panel.getByRole('checkbox').count()).toBe(2)
      await snapshot('speed-subtitles')
      await page.keyboard.press('Escape')
      expect(await page.locator('[data-test-send-count]').textContent()).toBe('0')
      expect(await voice.innerText()).toBe(chosen)
      await page.close()
    }
  } finally {
    await browser.close()
  }
}, 30_000)
