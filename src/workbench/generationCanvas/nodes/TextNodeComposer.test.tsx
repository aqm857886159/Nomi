// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const mocks = vi.hoisted(() => ({
  listModels: vi.fn(),
  listVendors: vi.fn(),
  getHealth: vi.fn(),
}))

vi.mock('../../../workbench/api/modelCatalogApi', () => ({
  annotateCatalogModelContextWindows: <T,>(rows: readonly T[]) => [...rows],
  getWorkbenchModelCatalogHealth: mocks.getHealth,
  getWorkbenchModelCatalogSnapshot: vi.fn().mockResolvedValue(null),
  listWorkbenchModelCatalogModels: mocks.listModels,
  listWorkbenchModelCatalogVendors: mocks.listVendors,
  listWorkbenchModelCatalogMappings: vi.fn().mockResolvedValue([]),
}))

vi.mock('./NodeInputReferenceEntry', () => ({
  default: () => null,
}))

vi.mock('./textProcessRun', () => ({
  presetBlockHint: () => '',
  runTextPreset: vi.fn(),
  writeFromPress: vi.fn(),
  useTextPresetBlocks: () => ({}),
}))

vi.mock('./composerAnchor', () => ({
  ComposerAnchor: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement> & { anchorRef?: unknown; visualSize?: unknown; placement?: unknown; inFlow?: unknown }) => {
    const { anchorRef: _a, visualSize: _v, placement: _p, inFlow: _i, ...rest } = props
    return React.createElement('div', rest, children)
  },
}))

import {
  applyPushedCatalogSnapshot,
  notifyModelOptionsRefresh,
  resetCatalogStoreForTests,
} from '../../../config/modelCatalogCache'
import TextNodeComposer from './TextNodeComposer'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { hasSelectableCanvasScope } from '../runner/generationScopeFacts'
import { useSettingsDialogController } from '../../settings/useSettingsDialogController'
import { NOMI_OPEN_APIMART_CONNECT_EVENT } from '../../../ui/onboarding/apimartConnectRoute'
import { consumePendingCustomCallIntent, setPendingCustomCallIntent } from '../../../ui/onboarding/customCallIntent'
import type { ModelCatalogSnapshotDto } from '../../api/modelCatalogApi'

const textRow = (modelKey: string) => ({
  modelKey,
  vendorKey: 'openai',
  labelZh: modelKey,
  kind: 'text' as const,
  enabled: true,
  published: true,
  publishedModes: ['chat' as const],
  availability: { usable: true as const },
  createdAt: 't',
  updatedAt: 't',
})

const runnableTextHealth = () => ({
  ok: true,
  counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
  byKind: [{ kind: 'text' as const, enabledModels: 1, executableModels: 1 }],
  issues: [],
})

function SettingsRouteProbe() {
  const controller = useSettingsDialogController()
  return <div data-settings-route={controller.opened ? controller.initialTab : 'closed'} />
}

const textNode: GenerationCanvasNode = {
  id: 'text-node-1',
  kind: 'text',
  title: 'Text',
  position: { x: 0, y: 0 },
  prompt: 'Rewrite this cleanly',
  meta: {},
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('TextNodeComposer catalog status actions', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.resetAllMocks()
    resetCatalogStoreForTests()
    mocks.listVendors.mockResolvedValue([{ key: 'openai', name: 'OpenAI', enabled: true, authType: 'bearer' }])
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    container = document.body.appendChild(document.createElement('div'))
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    resetCatalogStoreForTests()
    consumePendingCustomCallIntent()
    container.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function renderTextComposer(node: GenerationCanvasNode = textNode, withSettings = false) {
    await act(async () => {
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
      root.render(
        <MantineProvider env="test">
          {withSettings && <SettingsRouteProbe />}
          <TextNodeComposer
            node={node}
            visualSize={{ width: 360, height: 220 }}
            readOnly={false}
            onFeedback={vi.fn()}
            inFlow
          />
        </MantineProvider>,
      )
    })
    await flushMicrotasks()
  }

  function connectedImageCatalog(connected: boolean): ModelCatalogSnapshotDto {
    return {
      revision: 1,
      vendors: connected ? [{
        key: 'my-relay', name: 'My relay', enabled: true, authType: 'bearer',
        hasApiKey: true, createdAt: 't', updatedAt: 't',
      }] : [],
      models: connected ? [{
        ...textRow('flux-pro'), vendorKey: 'my-relay', kind: 'image', publishedModes: ['text_to_image'],
      }] : [],
      mappings: [],
      health: {
        ok: connected,
        counts: { vendors: Number(connected), enabledVendors: Number(connected), models: Number(connected),
          enabledModels: Number(connected), mappings: Number(connected), enabledMappings: Number(connected), enabledApiKeys: Number(connected) },
        byKind: [{ kind: 'text', enabledModels: 0, executableModels: 0 }],
        issues: [],
      },
    }
  }

  async function clickConnectPath(path: 'button' | 'menu') {
    if (path === 'menu') {
      const menu = container.querySelector<HTMLButtonElement>('[data-text-composer="model-menu"]')
      expect(menu).not.toBeNull()
      await act(async () => { menu!.click() })
      const item = document.querySelector<HTMLElement>('[data-menu-item="connect-model"]')
      expect(item).not.toBeNull()
      await act(async () => { item!.click() })
    } else {
      const button = container.querySelector<HTMLButtonElement>('[data-text-composer="connect"]')
      expect(button).not.toBeNull()
      await act(async () => { button!.click() })
    }
  }

  it.each([
    ['button', false, false],
    ['menu', false, false],
    ['button', true, false],
    ['menu', true, false],
    ['button', false, true],
    ['menu', false, true],
  ] as const)('%s routes the confirmed empty text kind through the settings controller (other model=%s, custom call=%s)', async (path, connected, customCall) => {
    vi.stubGlobal('nomiDesktop', { modelCatalog: {} })
    applyPushedCatalogSnapshot(connectedImageCatalog(connected))
    if (customCall) setPendingCustomCallIntent({ vendorKey: 'my-relay', modelKey: 'custom-text' })
    const connectPage = vi.fn()
    window.addEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, connectPage)
    try {
      await renderTextComposer(textNode, true)
      expect(container.querySelector('[data-settings-route="closed"]')).not.toBeNull()
      await clickConnectPath(path)
      if (connected || customCall) {
        expect(connectPage).not.toHaveBeenCalled()
        expect(container.querySelector('[data-settings-route="models"]')).not.toBeNull()
      } else {
        expect(connectPage).toHaveBeenCalledOnce()
        expect(container.querySelector('[data-settings-route="closed"]')).not.toBeNull()
      }
    } finally {
      window.removeEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, connectPage)
    }
  })

  it('keeps an explicitly paused historical text model on the model settings recovery path', async () => {
    vi.stubGlobal('nomiDesktop', { modelCatalog: {} })
    const catalog = connectedImageCatalog(false)
    applyPushedCatalogSnapshot({
      ...catalog,
      vendors: [{
        key: 'openai', name: 'OpenAI', enabled: true, authType: 'bearer', hasApiKey: true,
        createdAt: 't', updatedAt: 't',
      }],
      models: [{ ...textRow('gpt-4.1'), availability: { usable: false, reason: 'model_paused' } }],
      health: {
        ...catalog.health,
        counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 0, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
      },
    })
    const connectPage = vi.fn()
    window.addEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, connectPage)
    try {
      await renderTextComposer({ ...textNode, meta: { modelVendor: 'openai', modelKey: 'gpt-4.1' } }, true)
      expect(container.querySelector('[data-text-composer="connect"]')).toBeNull()
      expect(container.querySelector<HTMLButtonElement>('[data-text-composer="send"]')?.disabled).toBe(true)
      await clickConnectPath('menu')
      expect(connectPage).not.toHaveBeenCalled()
      expect(container.querySelector('[data-settings-route="models"]')).not.toBeNull()
    } finally {
      window.removeEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, connectPage)
    }
  })

  async function expectNoConnectMenu() {
    const menu = container.querySelector<HTMLButtonElement>('[data-text-composer="model-menu"]')!
    await act(async () => menu.click())
    expect(document.querySelector('[data-menu-item="follow"]')).not.toBeNull()
    expect(document.querySelector('[data-menu-item="connect-model"]')).toBeNull()
    await act(async () => menu.click())
  }

  it('distinguishes identical model names from two channels in the button and menu', async () => {
    mocks.listVendors.mockResolvedValue([
      { key: 'openai', name: 'OpenAI', enabled: true, authType: 'bearer' },
      { key: 'relay', name: 'My relay', enabled: true, authType: 'bearer' },
    ])
    mocks.listModels.mockResolvedValue([textRow('gpt-4.1'), { ...textRow('gpt-4.1'), vendorKey: 'relay' }])
    mocks.getHealth.mockResolvedValue(runnableTextHealth())
    await renderTextComposer({ ...textNode, meta: { modelKey: 'gpt-4.1', modelVendor: 'relay' } })
    const button = container.querySelector<HTMLButtonElement>('[data-text-composer="model-menu"]')!
    expect(button.textContent).toContain('gpt-4.1 · My relay')
    await act(async () => button.click())
    expect(document.querySelector('[data-menu-item="openai::gpt-4.1"]')?.textContent).toContain('gpt-4.1 · OpenAI')
    expect(document.querySelector('[data-menu-item="relay::gpt-4.1"]')?.textContent).toContain('gpt-4.1 · My relay')
  })

  it('renders connect button ONLY on confirmed empty (catalog_empty / kind_empty), never on api_unreachable', async () => {
    mocks.listModels.mockRejectedValueOnce(new Error('bridge failed'))
    await renderTextComposer()
    expect(container.querySelector('[data-composer-connect="true"]')).toBeNull()
    const failedSend = container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')
    expect(failedSend).not.toBeNull()
    expect(failedSend?.disabled).toBe(true)
    await expectNoConnectMenu()

    resetCatalogStoreForTests()
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth.mockResolvedValue({
      ok: false,
      readOnly: null,
      counts: { vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
      byKind: [{ kind: 'text' as const, enabledModels: 0, executableModels: 0 }],
      issues: [{ code: 'catalog_empty', severity: 'error', message: 'Local model catalog is empty' }],
    })
    await renderTextComposer()
    expect(container.querySelector('[data-composer-connect="true"]')).not.toBeNull()

    resetCatalogStoreForTests()
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth.mockResolvedValue({
      ok: false,
      readOnly: null,
      counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 },
      byKind: [{ kind: 'text' as const, enabledModels: 0, executableModels: 0 }],
      issues: [],
    })
    await renderTextComposer()
    expect(container.querySelector('[data-composer-connect="true"]')).not.toBeNull()
  })

  it('keeps disabled send button (no data-composer-connect) while catalog is loading, then enables send when main pushes models', async () => {
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth.mockResolvedValue(runnableTextHealth())

    await renderTextComposer()

    expect(container.querySelector('[data-composer-connect]')).toBeNull()
    const loadingSend = container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')
    expect(loadingSend).not.toBeNull()
    expect(loadingSend?.disabled).toBe(true)
    await expectNoConnectMenu()
    expect(container.querySelector('[data-text-composer="model-menu"]')?.textContent).toContain(
      i18n.t('generationCommon.textProcess.followAgent'),
    )

    await act(async () => {
      applyPushedCatalogSnapshot({
        revision: 1,
        vendors: [{ key: 'openai', name: 'OpenAI', enabled: true, authType: 'bearer' }],
        models: [textRow('gpt-4.1')],
        mappings: [],
        health: runnableTextHealth(),
      })
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-composer-connect]')).toBeNull()
    const readySend = container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')
    expect(readySend).not.toBeNull()
    expect(readySend?.disabled).toBe(false)
  })

  it('renders connect button for fresh-install missing key (kind_empty), but NOT for locked keychain (incomplete)', async () => {
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth.mockResolvedValue({
      ok: false,
      readOnly: null,
      counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 0 },
      byKind: [{ kind: 'text' as const, enabledModels: 1, executableModels: 0 }],
      issues: [{ code: 'vendor_api_key_missing', severity: 'error', message: 'API key missing: openai', kind: 'text' }],
    })

    await renderTextComposer()

    expect(container.querySelector('[data-composer-connect="true"]')).not.toBeNull()
    expect(container.querySelector('[data-text-composer="send"]')).toBeNull()
    expect(container.querySelector('[data-text-composer="model-menu"]')?.textContent).toContain(
      i18n.t('onboardingProviders.entries.modelChipEmpty'),
    )

    // Locked keychain is an integrity failure (incomplete), NOT a missing-models connect state.
    resetCatalogStoreForTests()
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth.mockResolvedValue({
      ok: false,
      readOnly: null,
      counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 0 },
      byKind: [{ kind: 'text' as const, enabledModels: 1, executableModels: 0 }],
      issues: [{ code: 'vendor_api_key_locked', severity: 'error', message: 'keychain locked', kind: 'text' }],
    })

    await renderTextComposer()

    expect(container.querySelector('[data-composer-connect="true"]')).toBeNull()
    const lockedSend = container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')
    expect(lockedSend).not.toBeNull()
    expect(lockedSend?.disabled).toBe(true)
    await expectNoConnectMenu()
  })

  it('keeps send button instead of connect button during stale_kept', async () => {
    mocks.listModels.mockResolvedValueOnce([textRow('gpt-4.1')])
    mocks.getHealth.mockResolvedValue(runnableTextHealth())
    await renderTextComposer()

    expect(container.querySelector('[data-text-composer="send"]')).not.toBeNull()

    mocks.listModels.mockRejectedValueOnce(new Error('refresh exploded'))
    await act(async () => {
      notifyModelOptionsRefresh()
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-composer-connect]')).toBeNull()
    const send = container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')
    expect(send).not.toBeNull()
    expect(send?.disabled).toBe(false)
    await expectNoConnectMenu()
  })

  it.each([
    ['nothing asked', { prompt: ' ' }, false, false],
    ['a written request', { prompt: 'make it longer' }, true, true],
    ['continue chosen', { prompt: '', meta: { textGenMode: 'append' } }, true, true],
    // 扩写写完，那颗按钮已经不亮了：发送也不亮，免得再按一下不知道会做什么。要再来一次就再点扩写。
    ['the expand preset used before', { prompt: '', meta: { textGenPreset: 'expand' } }, false, true],
    ['a preset this version does not know', { prompt: '', meta: { textGenPreset: 'from-a-later-version' } }, false, false],
  ] as const)('what lights the send button, and what 「generate the group」 takes along: %s', async (_label, more, sends, asked) => {
    mocks.listModels.mockResolvedValue([textRow('gpt-4.1')])
    mocks.getHealth.mockResolvedValue(runnableTextHealth())
    const node = { ...textNode, ...more } as GenerationCanvasNode
    await renderTextComposer(node)
    expect(container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')?.disabled).toBe(!sends)
    expect(hasSelectableCanvasScope('group', [node.id], [node], { runs: {} })).toBe(asked)
  })

  it('disables send and presets with modelPaused reason when the explicitly selected text model is paused', async () => {
    const pausedRow = {
      ...textRow('gpt-4.1'),
      availability: { usable: false as const, reason: 'model_paused' as const },
    }
    mocks.listModels.mockResolvedValue([pausedRow])
    mocks.getHealth.mockResolvedValue(runnableTextHealth())
    const node: GenerationCanvasNode = {
      ...textNode,
      meta: { modelVendor: 'openai', modelKey: 'gpt-4.1' },
    }
    await renderTextComposer(node)
    const send = container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')
    expect(send?.disabled).toBe(true)
    expect(send?.title).toBe(i18n.t('common.modelPaused'))
    const preset = container.querySelector<HTMLButtonElement>('button[data-preset="expand"]')
    expect(preset?.disabled).toBe(true)
    expect(preset?.title).toBe(i18n.t('common.modelPaused'))
    expect(container.querySelector('[data-composer-connect="true"]')).toBeNull()
  })
})
