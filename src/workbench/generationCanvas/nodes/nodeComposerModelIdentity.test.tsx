// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import { PAUSED_MODEL_SENTENCE, PAUSED_WORD } from '../../../../electron/shared/contracts/pausedFeatures'
import { RETIRED_MODELS } from '../../../../electron/shared/modelRetirement'
import i18n from '../../../i18n'
import { buildNomiTheme } from '../../../theme/nomiTheme'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import InlineParameterBar from './InlineParameterBar'
import NodeParameterControls from './NodeParameterControls'
import { seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import type { ModelCatalogModelDto } from '../../api/modelCatalogApi'

import { beforeAll } from 'vitest'
const row = (vendorKey: string, modelKey: string, labelZh: string, kind: 'image' | 'video' = 'image'): ModelCatalogModelDto => ({
  vendorKey, modelKey, labelZh, kind, enabled: false, published: false, publishedModes: [],
  availability: { usable: false, reason: 'vendor_disabled' }, createdAt: '2026-01-01', updatedAt: '2026-01-01',
})
beforeAll(() => seedModelCatalogForTests({ ok: true, counts: { vendors: 1, enabledVendors: 0, models: 1, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 }, byKind: [], issues: [] }, [], [
  row('relay', 'seedream-4-0', 'Seedream 4.0'),
  { ...row('relay', 'stopped', 'Stopped Paint'), enabled: true, availability: { usable: false, reason: 'model_paused' } },
]))

const sendLabel = i18n.t('generationCommon.composer.generateAsset')

function renderImageFooter(meta: GenerationCanvasNode['meta']) {
  const node: GenerationCanvasNode = { id: 'shot', kind: 'image', title: 'Shot', position: { x: 0, y: 0 }, prompt: 'Still life', meta }
  return renderToStaticMarkup(<MantineProvider theme={buildNomiTheme()}>
    <NodeParameterControls node={node} section="parameters" graph={{ nodes: [node], edges: [] }}
      modelOptionsState={{
        options: [], status: 'kind_empty', statusMessage: '', health: null, loading: false, error: null, healthError: null,
        catalogState: { status: 'confirmed_empty', reason: 'kind_empty', revision: 1 },
      }}
      readMappings={() => undefined} footer={{ send: { ariaLabel: sendLabel, onClick: vi.fn() } }} />
  </MantineProvider>)
}

it('keeps the saved selection chip while switching the footer action to Connect Model when the picker is empty', () => {
  const html = renderImageFooter({ modelVendor: 'relay', modelKey: 'seedream-4-0', modelLabel: 'Seedream 4.0' })
  expect(html).toContain('Seedream 4.0')
  expect(html).toContain('data-board="entry.composer-connect"')
  expect(html).toContain('data-composer-connect="true"')
  expect(html).not.toContain(`aria-label="${sendLabel}"`)
  expect(html).not.toContain('data-board="retired.node-model-chip"')
})

it('keeps the onboarding chip and connection action on an unselected node', () => {
  const html = renderImageFooter({})
  expect(html).toContain(i18n.t('onboardingProviders.entries.modelChipEmpty'))
  expect(html).toContain('data-board="entry.composer-connect"')
  expect(html).not.toContain(`aria-label="${sendLabel}"`)
})

it('never prints the saved image key when a legacy node has no display label and routes footer to Connect Model', () => {
  const html = renderImageFooter({ imageModel: 'legacy-image', imageModelVendor: 'relay' })
  expect(html).toContain(i18n.t('generationCommon.parameters.originalModel'))
  expect(html).not.toContain('legacy-image')
  expect(html).toContain('data-composer-connect="true"')
  expect(html).not.toContain(`aria-label="${sendLabel}"`)
})

it('preserves the retirement label and board anchor while offering Connect Model when no replacement candidates exist', () => {
  const retired = RETIRED_MODELS.find(row => row.kind === 'image' && row.label)!
  const html = renderImageFooter({ modelVendor: retired.vendorKey, modelKey: retired.modelKey })
  expect(html).toContain(retired.label!)
  expect(html).toContain('data-board="retired.node-model-chip"')
  expect(html).toContain('data-composer-connect="true"')
  expect(html).not.toContain(`aria-label="${sendLabel}"`)
})

it('keeps an automatic node on the connection path even if its last model retired', () => {
  const html = renderImageFooter({ modelAuto: true, modelVendor: 'apimart', modelKey: 'gemini-2.5-flash-image-preview' })
  expect(html).toContain('data-composer-connect="true"')
  expect(html).not.toContain(`aria-label="${sendLabel}"`)
})

it('shows Connect Model instead of a clickable send button when the catalog is empty even with a retired saved model chip', async () => {
  const onSend = vi.fn()
  const container = document.createElement('div')
  const root = createRoot(container)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  // 有底栏就量宽挑样子（分镜行最窄一档也一样，composerBarYield.ts ①）：jsdom 没有 ResizeObserver。
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  try {
    await act(async () => root.render(
      <MantineProvider env="test">
        <InlineParameterBar modelOptions={[]} modelCatalogStatus={{ status: 'kind_empty', message: '' }} selectedModelOption={null}
          savedModel={{ vendorKey: 'apimart', modelKey: 'gemini-2.5-flash-image-preview' }} renderedControls={[]} archetype={null}
          meta={{}} onModelChange={vi.fn()} onCatalogControlChange={vi.fn()} onParameterControlChange={vi.fn()}
          wrap footer={{ send: { ariaLabel: sendLabel, onClick: onSend } }} />
      </MantineProvider>,
    ))
    expect(container.querySelector('[data-board="retired.node-model-chip"]')?.textContent).toContain('Nano Banana')
    expect(container.querySelector('[data-composer-connect="true"]')).not.toBeNull()
    expect(container.querySelector(`button[aria-label="${sendLabel}"]`)).toBeNull()
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

const priced = { ariaLabel: sendLabel, onClick: () => undefined, cost: { credits: '12', description: sendLabel } }
const otherUsable = [{ value: 'paint-two', label: 'Paint Two', vendor: 'relay' }]
function footerOf(modelKey: string, send: React.ComponentProps<typeof InlineParameterBar>['footer'] = { send: priced }) {
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(<MantineProvider theme={buildNomiTheme()}>
    <InlineParameterBar modelOptions={otherUsable} modelCatalogStatus={{ status: 'ready', message: '' }} selectedModelOption={null}
      savedModel={{ vendorKey: 'relay', modelKey }} renderedControls={[]} archetype={null}
      meta={{}} onModelChange={vi.fn()} onCatalogControlChange={vi.fn()} onParameterControlChange={vi.fn()} footer={send} />
  </MantineProvider>)
  return container
}

it.each(['zh-CN', 'en'])('says the chosen model is paused next to its name, greys the send button and keeps the price (%s)', async (locale) => {
  await i18n.changeLanguage(locale)
  try {
    const stopped = footerOf('stopped')
    const chip = stopped.querySelector('[data-board="paused.model-chip"]')
    expect(chip?.textContent).toContain('Stopped Paint')
    // 钮上只放得下一个词；整句在点开的菜单和悬停里，走查看。
    const spoken = locale === 'en' ? 'en' : 'zh'
    expect(chip?.textContent).toContain(PAUSED_WORD[spoken])
    expect(chip?.textContent).not.toContain(PAUSED_MODEL_SENTENCE[spoken])
    expect(stopped.querySelector<HTMLButtonElement>(`button[aria-label^="${sendLabel}"]`)?.disabled).toBe(true)
    expect(stopped.textContent).toContain('12')
    // 没被停的那个：钮照常能点，不出现那句话。
    const fine = footerOf('seedream-4-0')
    expect(fine.querySelector('[data-board="paused.model-chip"]')).toBeNull()
    expect(fine.querySelector<HTMLButtonElement>(`button[aria-label^="${sendLabel}"]`)?.disabled).toBe(false)
  } finally {
    await i18n.changeLanguage('zh-CN')
  }
})
