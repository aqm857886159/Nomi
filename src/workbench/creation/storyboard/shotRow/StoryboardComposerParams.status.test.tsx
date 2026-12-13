// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import type { ModelOption } from '../../../../config/models'
import i18n from '../../../../i18n'

const mocks = vi.hoisted(() => ({
  listModels: vi.fn(),
  listVendors: vi.fn(),
  getHealth: vi.fn(),
}))

vi.mock('../../../../workbench/api/modelCatalogApi', () => ({
  getWorkbenchModelCatalogHealth: mocks.getHealth,
  listWorkbenchModelCatalogModels: mocks.listModels,
  listWorkbenchModelCatalogVendors: mocks.listVendors,
  listWorkbenchModelCatalogMappings: vi.fn().mockResolvedValue([]),
}))

vi.mock('../../../generationCanvas/agent/availableModels', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../generationCanvas/agent/availableModels')>()),
  resolveStoryboardImageDefault: vi.fn(async () => ({})),
  resolveStoryboardVideoDefault: vi.fn(async () => ({})),
}))

import { notifyModelOptionsRefresh } from '../../../../config/modelCatalogCache'
import StoryboardComposerParams from './StoryboardComposerParams'

const GPT_IMAGE = {
  value: 'gpt-image-2',
  label: 'GPT Image 2',
  vendor: 'apimart',
  modelKey: 'gpt-image-2',
  kind: 'image',
} as ModelOption

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('StoryboardComposerParams catalog status wiring', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    })
    vi.clearAllMocks()
    notifyModelOptionsRefresh()
    mocks.listVendors.mockResolvedValue([{ key: 'apimart', name: 'APIMart', enabled: true, authType: 'bearer' }])
    container = document.createElement('div')
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function renderParams(
    modelOptions: readonly ModelOption[],
    target: { modelKey?: string; modelVendor?: string; params: Record<string, unknown> } = { params: {} },
  ) {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <StoryboardComposerParams
            target={target}
            kind="image"
            modelOptions={modelOptions}
            onModelChange={vi.fn()}
            onModeChange={vi.fn()}
            onChange={vi.fn()}
            footer={{
              send: {
                label: i18n.t('storyboardEditor.frame.generate'),
                ariaLabel: i18n.t('storyboardEditor.frame.generate'),
                onClick: vi.fn(),
              },
            }}
          />
        </MantineProvider>,
      )
    })
    await flushMicrotasks()
  }

  it('renders loading skeleton and disabled send button (no data-composer-connect) while empty catalog is loading', async () => {
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth.mockResolvedValue({
      ok: true,
      counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
      byKind: [{ kind: 'image' as const, enabledModels: 1, executableModels: 1 }],
      issues: [],
    })

    await renderParams([])

    expect(container.querySelector('[data-model-chip-loading="true"]')).not.toBeNull()
    expect(container.querySelector('[data-composer-connect]')).toBeNull()
    const send = container.querySelector<HTMLButtonElement>('button[data-bar-segment="generate"]')
    expect(send).not.toBeNull()
    expect(send?.disabled).toBe(true)
  })

  it('forwards catalogState.statusMessage on api_unreachable instead of overwriting with noImageModel and never renders connect button', async () => {
    mocks.listModels.mockRejectedValueOnce(new Error('bridge exploded'))
    mocks.getHealth.mockResolvedValue({
      ok: true,
      readOnly: null,
      counts: { vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
      byKind: [],
      issues: [],
    })

    await renderParams([])

    const errorNote = container.querySelector('[data-model-catalog-error="true"]')
    expect(errorNote).not.toBeNull()
    expect(errorNote?.textContent).toContain('bridge exploded')
    expect(errorNote?.textContent).not.toBe(i18n.t('storyboardEditor.anchor.noImageModel'))
    expect(container.querySelector('[data-composer-connect="true"]')).toBeNull()
    const send = container.querySelector<HTMLButtonElement>('button[data-bar-segment="generate"]')
    expect(send).not.toBeNull()
    expect(send?.disabled).toBe(true)
  })

  it('renders connect button without loading skeleton when empty catalog is incomplete', async () => {
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth.mockResolvedValue({
      ok: false,
      counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
      byKind: [{ kind: 'image' as const, enabledModels: 1, executableModels: 0 }],
      issues: [{ code: 'vendor_api_key_missing', severity: 'error', message: 'API key missing: apimart', kind: 'image' }],
    })

    await renderParams([])

    expect(container.querySelector('[data-composer-connect="true"]')).not.toBeNull()
    expect(container.querySelector('[data-model-chip-loading]')).toBeNull()
    expect(container.textContent).toContain(i18n.t('onboardingProviders.entries.modelChipEmpty'))
  })

  it('keeps populated Design Lab rows clean without spurious catalog errors when desktop catalog is unreachable', async () => {
    mocks.listModels.mockRejectedValueOnce(new Error('desktop bridge unavailable'))
    mocks.getHealth.mockRejectedValueOnce(new Error('desktop bridge unavailable'))

    await renderParams([GPT_IMAGE], { modelKey: 'gpt-image-2', modelVendor: 'apimart', params: {} })

    expect(container.textContent).toContain('GPT Image 2')
    expect(container.querySelector('[data-model-catalog-error]')).toBeNull()
    expect(container.querySelector('[data-composer-connect]')).toBeNull()
    expect(container.querySelector('[data-model-chip-loading]')).toBeNull()
    const send = container.querySelector<HTMLButtonElement>('button[data-bar-segment="generate"]')
    expect(send).not.toBeNull()
    expect(send?.disabled).toBe(false)
  })
})
