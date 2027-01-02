// @vitest-environment jsdom
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { ModelSettingsHome } from './ModelSettingsHome'
import { projectOnboardingConnections } from './onboardingDrawerConnections'
import type { ChipModel } from './ModelChipGroups'
import type { OnboardingVendorMeta } from './useOnboardingDrawerCatalog'

const noop = () => {}
function project(models: ChipModel[], hasApiKey = true) {
  const vendorMeta = new Map<string, OnboardingVendorMeta>()
  for (const key of ['apimart', 'kie', 'relay']) {
    vendorMeta.set(key, {
      name: key, enabled: true, baseUrl: '', hasApiKey, credentialMaterialSaved: true,
      builtinPreset: key !== 'relay', authType: 'bearer', customCallOnly: false,
    })
  }
  const openPage = vi.fn()
  const result = projectOnboardingConnections({
    vendorMeta, openPage, models, dreaminaStatus: null,
    localNames: { dreamina: 'Account', codex: 'Local', antigravity: 'CLI' },
  })
  const html = renderToStaticMarkup(<MantineProvider env="test">
    <ModelSettingsHome groups={result.groups} featured={result.featured} connections={result.homeConnections}
      onOpenModel={noop} loaded bridgeMissing={false} loadError={null} readOnly={null}
      taskCount={0} adapterRuns={[]} onAddress={noop} onUsage={noop} onWays={noop}
      onChanged={noop} onReload={noop} />
  </MantineProvider>)
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const platform = result.moreBuiltinPlatforms.find(entry => entry.vendorKey === 'kie')!
  return { doc, platform, openPage }
}

function projectFeatured(connected: readonly ('apimart' | 'metaso')[]) {
  const vendorMeta = new Map<string, OnboardingVendorMeta>(['apimart', 'metaso', 'fal'].map(key => {
    const on = (connected as readonly string[]).includes(key)
    return [key, { name: key === 'metaso' ? '秘塔 AI' : key, enabled: on, baseUrl: '', hasApiKey: on,
      credentialMaterialSaved: on, builtinPreset: true, authType: 'bearer', customCallOnly: false }]
  }))
  const result = projectOnboardingConnections({
    vendorMeta, openPage: vi.fn(), dreaminaStatus: null,
    // 真目录里秘塔也有一条 text：提示词增强专用（promptRefineOnly），不能和人对话。
    models: connected.flatMap((vendorKey): ChipModel[] => {
      const base = { vendorKey, labelZh: 'Demo', enabled: true, availability: { usable: true as const } }
      return vendorKey === 'metaso'
        ? [{ ...base, modelKey: 'video', kind: 'video' as const }, { ...base, modelKey: 'refine', kind: 'text' as const, meta: { promptRefineOnly: true } }]
        : [{ ...base, modelKey: 'demo', kind: 'text' as const }]
    }),
    localNames: { dreamina: 'Account', codex: 'Local', antigravity: 'CLI' },
  })
  const html = renderToStaticMarkup(<MantineProvider env="test">
    <ModelSettingsHome groups={result.groups} featured={result.featured} connections={result.homeConnections}
      onOpenModel={noop} loaded bridgeMissing={false} loadError={null} readOnly={null}
      taskCount={0} adapterRuns={[]} onAddress={noop} onUsage={noop} onWays={noop}
      onChanged={noop} onReload={noop} />
  </MantineProvider>)
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const order = [...doc.querySelectorAll('[data-model-account],[data-model-home-available]')]
    .map(el => el.getAttribute('data-model-account') ?? el.getAttribute('data-model-home-available'))
  return { doc, order, result }
}

describe('featured platforms on the settings home', () => {
  it.each([[[]], [['apimart']], [['metaso']], [['apimart', 'metaso']]] as const)(
    'keeps APIMart first and Metaso directly below it (connected: %s)', connected => {
      const { order, result, doc } = projectFeatured(connected)
      expect(order).toEqual(['apimart', 'metaso'])
      expect([...doc.querySelectorAll('[data-model-account]')].map(el => el.getAttribute('data-model-account'))).toEqual([...connected])
      expect(result.moreBuiltinPlatforms.map(entry => entry.vendorKey)).toEqual(['fal'])
      expect(result.groups.legacyBuiltin).toEqual([])
      // 两家都没接时标题下不写字：两行各自写着「还没连」，不替创作者认定要接哪一家。
      if (!connected.length) expect(doc.querySelector('header p')).toBeNull()
    })

  it('tells a Metaso-only creator that the assistant still needs a text model', () => {
    const { doc } = projectFeatured(['metaso'])
    expect(doc.querySelector('header p')?.textContent).toContain(i18n.t('settings.modelsHome.accountConnected', { name: '秘塔 AI' }))
    expect(doc.querySelector('[data-model-account="metaso"] [data-model-account-no-text]')?.textContent)
      .toBe(i18n.t('settings.modelsHome.noTextModel'))
    expect(doc.querySelector('header p')?.textContent).toContain(i18n.t('settings.modelsHome.counts', { image: 0, video: 1, audio: 0, text: 0 }))
    const both = projectFeatured(['apimart', 'metaso']).doc
    expect(both.querySelector('[data-model-account-no-text]')).toBeNull()
    expect(both.querySelector('header p')?.textContent).toContain(i18n.t('settings.modelsHome.accountsConnected', { total: 2 }))
  })
})

describe('settings connection facts', () => {
  it('does not advertise a saved account as usable without models, but keeps management reachable', () => {
    const { doc, platform, openPage } = project([])
    expect(doc.querySelector('header p')?.textContent ?? '').not.toContain(i18n.t('settings.modelsHome.accountConnected', { name: 'apimart' }))
    expect(doc.querySelector('[data-model-account] [data-model-status="empty"]')).toBeTruthy()
    expect(doc.querySelector('[data-model-home-connection="relay"] [data-model-status-tone="neutral"]')).toBeTruthy()
    expect(platform.connected).toBe(false)
    platform.onOpen()
    expect(openPage).toHaveBeenCalledWith({ type: 'connection', vendorKey: 'kie' })
    const ready = project(['apimart', 'kie'].map(vendorKey => ({
      vendorKey, modelKey: 'demo', labelZh: 'Demo', kind: 'text', enabled: true, availability: { usable: true },
    })))
    expect(ready.platform.connected).toBe(true)
    expect(ready.doc.querySelector('header p')?.textContent).toContain(i18n.t('settings.modelsHome.accountConnected', { name: 'apimart' }))
  })

  it('keeps missing credentials ahead of empty model counts on a stored platform', () => {
    const { doc } = project([], false)
    expect(doc.querySelector('[data-model-home-connection="kie"] [data-model-status="notConnected"]')).toBeTruthy()
  })
})
