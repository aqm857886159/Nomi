// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import i18n from '../../i18n'
import { QuotedUiNames } from './QuotedUiNames'
import { projectOnboardingConnections } from './onboardingDrawerConnections'
import type { OnboardingVendorMeta } from './useOnboardingDrawerCatalog'
import { projectModelSettingsCatalog } from './modelSettingsCatalogProjection'
import { ModelUsagePage } from './ModelSettingsWorkspacePages'
import { ModelAccountCard } from './ModelAccountCard'
import { getKnownVendor } from '../../config/knownVendors'
import { usageTotal } from './useModelUsage'
import { formatCreditValue, publicEstimateUsd } from '../../workbench/generationCanvas/spend/sendCostFormat'
import { MoreBuiltinPlatformsPage } from './ModelSettingsSecondaryPages'
import { ModelSettingsHome } from './ModelSettingsHome'

import board from '../../../tests/fixtures/boards/model-surfaces-settings-home.json'
import old from '../../../tests/fixtures/old-user-data/catalogs/v0.24.1-wizard/model-catalog.json'

const m1EnBoardHtml = fs.readFileSync(path.join(process.cwd(), 'docs/design/boards/2026-11-07-model-surfaces/source/M1-en.dc.html'), 'utf8')

const noop = () => {}
const meta = (name: string, saved: boolean, enabled: boolean, builtinPreset = true): OnboardingVendorMeta =>
  ({ name, enabled, hasApiKey: saved, credentialMaterialSaved: saved, builtinPreset, authType: 'bearer', baseUrl: '', customCallOnly: false })

function project(vendorMeta: Map<string, OnboardingVendorMeta>, local = false) {
  const models = projectModelSettingsCatalog(old.models).models
  if (local) models.push({ vendorKey: 'local-text', modelKey: 'qwen', labelZh: 'Qwen', kind: 'text', enabled: true })
  return projectOnboardingConnections({ vendorMeta, models,
    dreaminaStatus: local ? { installed: true, loggedIn: true, totalCredit: null, vipLevel: '', notMaestroVip: false } : null,
    localNames: { dreamina: 'Dreamina', codex: 'Codex', antigravity: 'Antigravity' }, openPage: noop })
}
function homeView(p: ReturnType<typeof project>, onOpenModel = noop) {
  return <MantineProvider env="test"><ModelSettingsHome groups={p.groups} featured={p.featured}
    onOpenModel={onOpenModel} connections={p.homeConnections} loaded bridgeMissing={false} loadError={null} readOnly={null} taskCount={0} adapterRuns={[]}
    onAddress={noop} onUsage={noop} onWays={noop} onChanged={noop} onReload={noop} /></MantineProvider>
}

const home = (p: ReturnType<typeof project>) => renderToStaticMarkup(homeView(p))

describe('ModelSurfaces connection ownership', () => {
  it('only offers APIMart for fresh credentials, including machines with disabled local CLI presets', () => {
    const p = project(new Map(['apimart', 'kie', 'codex-local', 'antigravity-cli', 'higgsfield'].map(k => [k, meta(k, false, false)])))
    expect(p.groups).toEqual({ featured: [], local: [], custom: [], legacyBuiltin: [] })
    expect(home(p)).toContain('data-model-home-available="apimart"')
    expect(home(p)).not.toContain('data-model-account=')
  })
  it('projects the shipped connection, disabled saved keys and previously configured CLIs without rewriting credentials', () => {
    const before = JSON.stringify(old.apiKeysByVendor)
    const vendors = new Map<string, OnboardingVendorMeta>(old.vendors.map((v: { key: string; name: string; enabled: boolean }) =>
      [v.key, meta(v.name, Object.hasOwn(old.apiKeysByVendor, v.key), v.enabled, false)]))
    for (const key of ['codex-local', 'antigravity-cli']) vendors.set(key, { ...meta(key, false, true), authType: 'none' })
    vendors.set('kie', meta('KIE', true, false))
    vendors.set('apimart', meta('APIMart', true, true))
    const p = project(vendors)
    expect(p.groups.local.map(c => c.vendorKey).sort()).toEqual(['antigravity-cli', 'codex-local'])
    expect(p.groups.custom.map(c => c.vendorKey)).toEqual(['local-39017'])
    expect(p.groups.legacyBuiltin.map(c => c.vendorKey)).toEqual(['kie'])
    expect(p.groups.featured.map(c => c.vendorKey)).toEqual(['apimart'])
    expect(home(p)).toContain('data-model-account="apimart"')
    const usage = renderToStaticMarkup(<MantineProvider><ModelUsagePage vendor="apimart" name="APIMart" onBack={noop} /></MantineProvider>)
    expect(usage).toContain('data-model-settings-page="usage"')
    expect(usage).toContain('APIMart')
    expect(home(p)).toContain('data-legacy-notice')
    // Option S-A v2: persistent compact search bar whenever >= 1 connection exists.
    expect(home(p)).toContain('type="search"')
    expect(JSON.stringify(old.apiKeysByVendor)).toBe(before)
  })
  it.each(['zh-CN', 'en'])('keeps local runtimes and creator connections visible without legacy warnings (%s)', async lang => {
    await i18n.changeLanguage(lang)
    const p = project(new Map([
      ['comfyui-local', meta('ComfyUI', false, true)],
      ['local-text', meta('Ollama', false, true)],
      ['codex-local', meta('Codex', false, true)],
      ['antigravity-cli', meta('Antigravity', false, true)],
      ['relay', meta('New relay', true, true, false)],
      ['keyless', { ...meta('Keyless relay', false, true, false), authType: 'none' }],
      ['kie--candidate-1234', meta('AI relay', true, true, false)],
    ]), true)
    const doc = new DOMParser().parseFromString(home(p), 'text/html')
    for (const [group, keys] of [
      ['local', ['comfyui-local', 'codex-local', 'antigravity-cli', 'local-text', 'dreamina-member']],
      ['custom', ['relay', 'keyless', 'kie--candidate-1234']],
    ] as const) {
      const section = doc.querySelector(`[data-settings-section="${group}"]`)
      expect(section?.querySelector('h3')?.textContent).toBe(i18n.t(`settings.modelsHome.${group}`))
      for (const key of keys) expect(section?.querySelector(`[data-model-home-connection="${key}"]`)).toBeTruthy()
    }
    expect(doc.querySelector('[data-maintenance-tone]')).toBeNull()
    expect(doc.body.textContent).not.toContain(i18n.t('settings.modelsHome.maintenance'))
    expect(doc.body.textContent).not.toContain(i18n.t('settings.modelsHome.legacy'))
    expect(doc.querySelector('[data-legacy-notice]')).toBeNull()
  })

  it.each(['zh-CN', 'en'])('shows the same limited maintenance on both pages (%s)', async lang => {
    await i18n.changeLanguage(lang)
    const p = projectOnboardingConnections({
      vendorMeta: new Map([
        ['kie', meta('KIE', true, true)], ['fal', meta('Fal', true, false)],
        ['relay', meta('Relay', true, true, false)],
      ]),
      models: [{ vendorKey: 'kie', modelKey: 'demo', labelZh: 'Demo', kind: 'image', enabled: true, availability: { usable: true } }],
      dreaminaStatus: null, localNames: { dreamina: 'Account', codex: 'Local', antigravity: 'CLI' }, openPage: noop,
    })
    const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
    const main = parse(home(p))
    const more = parse(renderToStaticMarkup(<MantineProvider env="test">
      <MoreBuiltinPlatformsPage platforms={p.moreBuiltinPlatforms} onBack={noop} />
    </MantineProvider>))
    expect(main.querySelector('header p')?.textContent).toContain(i18n.t('settings.modelsHome.legacyCount', { count: 2 }))
    expect(main.body.textContent).toContain(i18n.t('settings.modelsHome.legacy'))
    for (const [key, label, tone] of [['kie', 'kie', 'neutral'], ['fal', 'maintenance', 'warning']] as const) {
      expect(main.querySelector(`[data-model-home-connection="${key}"] [data-maintenance-tone="${tone}"]`)?.textContent).toBe(i18n.t(`settings.modelsHome.${label}`))
    }
    expect(more.querySelector('[data-builtin-platform="kie"] [data-maintenance-tone="neutral"]')?.textContent).toBe(i18n.t('settings.modelsHome.kie'))
    expect(more.querySelector('[data-builtin-platform="kie"]')?.textContent).toContain(i18n.t('settings.modelsHome.connected'))
    expect(more.body.textContent).not.toMatch(/保持兼容维护|remain maintained/)
  })

  it.each(['zh-CN', 'en'])('says the unmaintained sentence once, as the title of that group (%s)', async lang => {
    await i18n.changeLanguage(lang)
    const platforms = project(new Map(['fal', 'kie', 'runway', 'agnes'].map(k => [k, meta(k, false, false)]))).moreBuiltinPlatforms
    const stale = platforms.filter(p => p.maintenance === 'unmaintained').map(p => p.vendorKey)
    expect(stale.length).toBeGreaterThan(1)
    const doc = new DOMParser().parseFromString(renderToStaticMarkup(<MantineProvider env="test">
      <MoreBuiltinPlatformsPage platforms={platforms} onBack={noop} />
    </MantineProvider>), 'text/html')
    const sentence = i18n.t('settings.modelsHome.maintenance')
    expect(doc.body.textContent!.split(sentence)).toHaveLength(2)
    const group = doc.querySelector('[data-settings-section="unmaintained"]')
    expect(group?.querySelector('h3')?.textContent).toBe(sentence)
    expect([...group!.querySelectorAll('[data-builtin-platform]')].map(row => row.getAttribute('data-builtin-platform'))).toEqual(stale)
    expect(doc.querySelectorAll('[data-builtin-platform]')).toHaveLength(platforms.length)
  })

  it('finds translated model labels, expands all matches and opens the selected model identity', async () => {
    const before = i18n.language
    const container = document.createElement('div')
    const root = createRoot(container)
    const open = vi.fn()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    try {
      await i18n.changeLanguage('en')
      const p = project(new Map([['relay', meta('Relay', true, true, false)]]))
      const connection = p.homeConnections.find(c => c.vendorKey === 'relay')!
      connection.models = Array.from({ length: 15 }, (_, i) => ({
        kind: 'image', vendorKey: 'relay', modelKey: 'item-' + i, labelZh: 'Codex 生图', enabled: true,
      }))
      await act(async () => root.render(homeView(p, open)))
      const input = container.querySelector('input[type="search"]')!
      const search = (value: string) => act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const buttons = () => Array.from(container.querySelectorAll('button'))
      const matches = () => buttons().filter(b => b.textContent?.includes(i18n.t('onboardingProviders.codexImage.name')))
      await search('IMAGE GENERATION')
      expect(matches()).toHaveLength(12)
      expect(container.querySelector('[data-model-home-connection="relay"]')).toBeTruthy()
      const expand = buttons().find(b => b.textContent === 'Show 3 more')
      expect(expand).toBeTruthy()
      await act(async () => expand!.click())
      expect(matches()).toHaveLength(15)
      await act(async () => matches()[14].click())
      expect(open).toHaveBeenCalledWith(connection.models[14])
      await search('生图')
      expect(matches()).toHaveLength(12)
      await search('item-14')
      expect(matches()).toHaveLength(1)
    } finally {
      await act(async () => root.unmount())
      vi.unstubAllGlobals()
      await i18n.changeLanguage(before)
    }
  })

  it('renders the connected English home with the approved entry and account details', async () => {
    const previousLanguage = i18n.language
    const container = document.createElement('div')
    const root = createRoot(container)
    const storageRead = vi.spyOn(Storage.prototype, 'getItem')
    const storageWrite = vi.spyOn(Storage.prototype, 'setItem')
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.stubGlobal('nomiDesktop', { onboarding: {
      modelAccount: () => ({ keySuffix: 'f3a9', accountCredits: 52.3, unlimited: true }),
      modelUsage: () => ({ 7: [{ modelKey: 'image', runs: 41, credits: 19.6 }] }),
    } })
    try {
      await i18n.changeLanguage('en')
      const projection = project(new Map([['apimart', meta('APIMart', true, true)]]))
      const kinds = ['image', 'video', 'audio', 'text'] as const
      projection.groups.featured[0].models = kinds.flatMap((kind, i) => Array.from({ length: [24, 28, 9, 24][i] }, (_, j) => ({
        kind, vendorKey: 'apimart', modelKey: kind + j, labelZh: kind, enabled: true, availability: { usable: true as const },
      })))
      await act(async () => root.render(homeView(projection)))
      const element = (selector: string) => {
        const item = container.querySelector(selector)
        expect(item, selector).toBeTruthy()
        return item!
      }
      const account = '[data-model-account]'
      const assisted = '[data-model-home-assisted-onboarding]'
      const ways = '[data-model-home-action="other-ways"]'
      const approvedDoc = new DOMParser().parseFromString(m1EnBoardHtml, 'text/html')
      const approvedAssistedTitle = approvedDoc.querySelector('.card.row.g12 .bs.w6')?.textContent
      expect(approvedAssistedTitle).toBeTruthy()
      expect(element('header p').textContent).toBe(board.englishSubtitle)
      expect(element(assisted + ' [data-model-entry-title]').textContent).toBe(approvedAssistedTitle)
      // Option S-A v2 Tier C: ordinary rows have zero decorative left icon box.
      expect(container.querySelector(ways + ' [data-model-entry-icon]')).toBeNull()
      expect(element(account).classList).toContain('rounded-nomi')
      expect(Array.from(element('[data-model-key-storage]').classList)).toEqual(expect.arrayContaining(['font-mono', 'text-nomi-ink-60']))
      expect(element('[data-model-key-storage]').textContent).toContain('f3a9 · ')
      expect(element(account + ' header strong').classList).toContain('font-semibold')
      const badge = element(account + ' header strong + span')
      expect(badge.textContent).toBe('Connected')
      expect(badge.classList).toContain('h-5')
      expect(element('header').classList).toContain('min-h-14')
      expect(element(account + ' header button').classList).toContain('!size-7')
      expect(element(assisted).classList).toContain('py-2.5')
      expect(element(ways).classList).toContain('!py-3')
      const balanceRow = element(account + ' [data-model-account-balance-row]')
      expect(Array.from(balanceRow.classList)).toEqual(expect.arrayContaining(['grid', 'px-3', 'py-3']))
      const summaryGrid = element(account + ' [data-model-account-summary-grid]')
      expect(Array.from(summaryGrid.classList)).toEqual(expect.arrayContaining(['border-t', 'px-3', 'py-3']))
      expect(element(account).querySelectorAll('strong')).toHaveLength(4)
      for (const value of summaryGrid.querySelectorAll('strong')) expect(value.classList).toContain('tabular-nums')
      expect(element(account + ' a').classList).toContain('font-medium')
      expect(element(account + ' a svg').getAttribute('width')).toBe('13')
      expect(element(account + ' [data-model-account-summary-grid] button').classList).toContain('font-medium')
      expect(element(account + ' [data-model-account-summary-grid] button svg').getAttribute('width')).toBe('13')
      const usage = element(account + ' [data-model-account-summary-grid] button').closest('div')!
      expect(usage.textContent?.trim()).toBe('41 runsUsage & prices')
      expect(usage.classList).toContain('gap-2')
      expect(container.querySelector('[data-first-seen]')).toBeNull()
      expect(storageRead).not.toHaveBeenCalledWith('nomi:assisted-onboarding-seen:v1')
      expect(storageWrite.mock.calls.map(([key]) => key)).not.toContain('nomi:assisted-onboarding-seen:v1')
    } finally {
      await act(async () => root.unmount())
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      await i18n.changeLanguage(previousLanguage)
    }
  })
  it.each(['zh-CN', 'en'])('keeps each quoted control name inside one inline nowrap span (%s)', async lang => {
    await i18n.changeLanguage(lang)
    const quotedKeys = lang === 'zh-CN'
      ? (['settings.ai.defaultModels.hint', 'settings.modelsHome.kie'] as const)
      : (['settings.modelsHome.kie'] as const)
    for (const key of quotedKeys) {
      const sentence: string = i18n.t(key)
      const name = sentence.match(/「[^」]+」|“[^”]+”/u)?.[0]
      expect(name).toBeTruthy()
      expect(renderToStaticMarkup(<QuotedUiNames text={sentence} />)).toContain('<span class="whitespace-nowrap">' + name + '</span>')
      expect(sentence).not.toMatch(/[\u200B-\u200D\u2060\uFEFF]/)
    }
    expect(i18n.t('settings.ai.defaultModels.hint')).not.toMatch(/[\u200B-\u200D\u2060\uFEFF]/)
  })

  it('shows billed failures and pending receipts without wiping known totals in both zh-CN and en', async () => {
    const previousLanguage = i18n.language
    const container = document.createElement('div')
    const root = createRoot(container)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const rows = [
      { modelKey: 'gpt-image-2', runs: 4, credits: 4.5, unknownRuns: 1, failedChargedRuns: 1 },
      { modelKey: 'whisper-1', runs: 1, credits: null, unknownRuns: 1 },
    ]
    expect(usageTotal(rows)).toEqual({ runs: 5, credits: 4.5, unknownRuns: 2, failedChargedRuns: 1 })
    vi.stubGlobal('nomiDesktop', { onboarding: {
      modelUsage: () => ({ today: rows, 7: rows, 30: rows }),
      modelUnitPrices: () => [{ modelKey: 'gpt-image-2', label: 'GPT Image 2', kind: 'image', preview: null }],
    } })
    try {
      await i18n.changeLanguage('zh-CN')
      await act(async () => { root.render(<MantineProvider><ModelUsagePage vendor="apimart" name="APIMart" onBack={() => {}} /></MantineProvider>); await Promise.resolve() })
      expect(container.textContent).toContain('4.5 积分')
      expect(container.textContent).toContain('含 1 笔扣了钱、没出来')
      expect(container.textContent).toContain('另有 1 笔供应商没回扣费')
      expect(container.textContent).toContain('另有 2 笔供应商没回扣费')
      expect(container.textContent).toContain(i18n.t('settings.modelsHome.pending'))
      expect(container.textContent).toContain(i18n.t('settings.modelsHome.receipt'))

      await i18n.changeLanguage('en')
      await act(async () => { root.render(<MantineProvider><ModelUsagePage vendor="apimart" name="APIMart" onBack={() => {}} /></MantineProvider>); await Promise.resolve() })
      expect(container.textContent).toContain('4.5 credits')
      expect(container.textContent).toContain('incl. 1 charged, no output')
      expect(container.textContent).toContain('plus 1 with charge not reported')
      expect(container.textContent).toContain('plus 2 with charge not reported')
      expect(container.textContent).toContain(i18n.t('settings.modelsHome.pending'))
      expect(container.textContent).toContain(i18n.t('settings.modelsHome.receipt'))
      expect(container.textContent).toContain(i18n.t('settings.modelsHome.rateHint'))

      // 公开单价表只有 APIMart 有；别家的用量页不能挂一句「APIMart 公开价」。
      vi.stubGlobal('nomiDesktop', { onboarding: { modelUsage: () => ({ today: [], 7: [], 30: [] }), modelUnitPrices: () => [] } })
      await act(async () => { root.render(<MantineProvider><ModelUsagePage key="metaso" vendor="metaso" name="秘塔 AI" onBack={() => {}} /></MantineProvider>); await Promise.resolve() })
      expect(container.textContent).toContain(i18n.t('settings.modelsHome.noRates'))
      expect(container.textContent).not.toMatch(/APIMart/i)
    } finally {
      await act(async () => root.unmount())
      vi.unstubAllGlobals()
      await i18n.changeLanguage(previousLanguage)
    }
  })

  it('renders chat estimate row asynchronously with calculating placeholder, credits/USD/unpriced/at-least/empty states, while keeping home card actual-only', async () => {
    const previousLanguage = i18n.language
    const container = document.createElement('div')
    const root = createRoot(container)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const genRows = [{ modelKey: 'gpt-image-2', runs: 2, credits: 3.3 }]
    let resolveChat: ((value: Record<string, unknown> | null) => void) | undefined
    let currentPeriods: Record<string, unknown> = { today: genRows, 7: genRows, 30: genRows }
    let chatPromise: Promise<Record<string, unknown> | null> = new Promise(resolve => { resolveChat = resolve })
    vi.stubGlobal('nomiDesktop', { onboarding: {
      modelAccount: () => ({ keySuffix: 'f3a9', accountCredits: 52.3, unlimited: true }),
      modelUsage: () => currentPeriods,
      modelChatUsage: () => chatPromise,
      modelUnitPrices: () => [{ modelKey: 'gpt-image-2', label: 'GPT Image 2', kind: 'image', preview: null }],
    } })
    try {
      for (const lang of ['zh-CN', 'en'] as const) {
        await i18n.changeLanguage(lang)
        // 1. Two-stage load: generation rows appear immediately while chat row holds its slot with "calculating"
        chatPromise = new Promise(resolve => { resolveChat = resolve })
        await act(async () => { root.render(<MantineProvider><ModelUsagePage key={`c-${lang}`} vendor="apimart" name="APIMart" onBack={noop} /></MantineProvider>); await Promise.resolve() })
        expect(container.textContent).toContain(i18n.t('settings.modelsHome.credits', { amount: formatCreditValue(3.3, lang) }))
        expect(container.querySelector('[data-usage-chat]')!.textContent).toContain(i18n.t('settings.modelsHome.chatCalculating'))

        // Resolve with priced credits + 1 unknown message
        await act(async () => {
          resolveChat!({ 7: { messages: 37, estimatedUsd: 1.48, estimatedCredits: 14.8, unit: 'credits', unknownMessages: 1 } })
          await Promise.resolve()
        })
        const chatRow = container.querySelector('[data-usage-chat]')
        expect(chatRow).toBeTruthy()
        const knownCredits = i18n.t('settings.modelsHome.chatAboutCredits', { amount: formatCreditValue(14.8, lang) })
        expect(chatRow!.textContent).toContain(i18n.t('settings.modelsHome.chatRow'))
        expect(chatRow!.textContent).toContain(i18n.t('settings.modelsHome.chatWithUnknown', { amount: knownCredits, count: 1 }))
        expect(chatRow!.textContent).toContain(i18n.t('settings.modelsHome.chatMessages', { count: 37 }))
        expect(container.textContent).toContain(i18n.t('settings.modelsHome.receipt'))

        // 2. Incomplete read shows "at least N credits" (never silently dropped)
        chatPromise = Promise.resolve({ 7: { messages: 5, estimatedUsd: 1.505, estimatedCredits: 15.05, unit: 'credits', incomplete: true } })
        await act(async () => { root.render(<MantineProvider><ModelUsagePage key={`inc-${lang}`} vendor="apimart" name="APIMart" onBack={noop} /></MantineProvider>); await Promise.resolve() })
        expect(container.querySelector('[data-usage-chat]')!.textContent).toContain(
          i18n.t('settings.modelsHome.chatAtLeastCredits', { amount: formatCreditValue(15.05, lang) }),
        )

        // 3. All-unpriced chat shows price unknown (never 0)
        currentPeriods = { today: [], 7: [], 30: [] }
        chatPromise = Promise.resolve({ 7: { messages: 2, estimatedUsd: null, estimatedCredits: null, unit: 'credits', unknownMessages: 2 } })
        await act(async () => { root.render(<MantineProvider><ModelUsagePage key={`u-${lang}`} vendor="apimart" name="APIMart" onBack={noop} /></MantineProvider>); await Promise.resolve() })
        expect(container.querySelector('[data-usage-chat]')!.textContent).toContain(i18n.t('settings.modelsHome.chatPriceUnknown'))

        // 4. Vendor without snapshot exchange rate prints USD via publicEstimateUsd
        chatPromise = Promise.resolve({ 7: { messages: 4, estimatedUsd: 1.505, estimatedCredits: null, unit: 'usd' } })
        await act(async () => { root.render(<MantineProvider><ModelUsagePage key={`d-${lang}`} vendor="openai" name="OpenAI" onBack={noop} /></MantineProvider>); await Promise.resolve() })
        expect(container.querySelector('[data-usage-chat]')!.textContent).toContain(
          i18n.t('settings.modelsHome.chatAboutAmount', { amount: publicEstimateUsd({ unit: 'usd', usd: 1.505 }, lang) }),
        )

        // 5. Zero chat messages hides the chat row completely
        currentPeriods = { today: genRows, 7: genRows, 30: genRows }
        chatPromise = Promise.resolve({})
        await act(async () => { root.render(<MantineProvider><ModelUsagePage key={`e-${lang}`} vendor="apimart" name="APIMart" onBack={noop} /></MantineProvider>); await Promise.resolve() })
        expect(container.querySelector('[data-usage-chat]')).toBeNull()
      }

      // Settings home account card weekly total stays actual generation only
      await i18n.changeLanguage('zh-CN')
      chatPromise = Promise.resolve({ 7: { messages: 37, estimatedUsd: 1.48, estimatedCredits: 14.8, unit: 'credits' } })
      await act(async () => {
        root.render(<MantineProvider><ModelAccountCard vendor="apimart" platform={getKnownVendor('apimart')!.home!} name="APIMart" status={{ state: 'ready', tone: 'success', labelKey: 'onboardingProviders.modelStatus.ready' }}
          onReplaceKey={noop} onAddress={noop} onManage={noop} onDisconnect={noop} onUsage={noop} readOnly={false} /></MantineProvider>)
        await Promise.resolve()
      })
      expect(container.textContent).toContain(i18n.t('settings.modelsHome.credits', { amount: formatCreditValue(3.3, 'zh-CN') }))
      expect(container.textContent).not.toContain(formatCreditValue(14.8, 'zh-CN'))
      expect(container.textContent).not.toContain(formatCreditValue(18.1, 'zh-CN'))
    } finally {
      await act(async () => root.unmount())
      vi.unstubAllGlobals()
      await i18n.changeLanguage(previousLanguage)
    }
  })
})
