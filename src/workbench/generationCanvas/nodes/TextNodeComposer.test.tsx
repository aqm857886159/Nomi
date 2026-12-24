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

vi.mock('../../../design/menu', () => ({
  WorkbenchMenu: () => null,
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
import { runTextPreset, writeFromPress } from './textProcessRun'
import { hasSelectableCanvasScope } from '../runner/generationScopeFacts'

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
    container = document.createElement('div')
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    resetCatalogStoreForTests()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function renderTextComposer(node: GenerationCanvasNode = textNode) {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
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

  it('renders connect button ONLY on confirmed empty (catalog_empty / kind_empty), never on api_unreachable', async () => {
    mocks.listModels.mockRejectedValueOnce(new Error('bridge failed'))
    await renderTextComposer()
    expect(container.querySelector('[data-composer-connect="true"]')).toBeNull()
    const failedSend = container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')
    expect(failedSend).not.toBeNull()
    expect(failedSend?.disabled).toBe(true)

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
  })

  it.each([
    ['nothing asked', { prompt: ' ' }, false],
    ['a written request', { prompt: 'make it longer' }, true],
    ['continue chosen', { prompt: '', meta: { textGenMode: 'append' } }, true],
    ['the expand preset used before', { prompt: '', meta: { textGenPreset: 'expand' } }, true],
    ['a preset this version does not know', { prompt: '', meta: { textGenPreset: 'from-a-later-version' } }, false],
  ] as const)('the send button and 「generate the group」 give one answer: %s', async (_label, more, asked) => {
    mocks.listModels.mockResolvedValue([textRow('gpt-4.1')])
    mocks.getHealth.mockResolvedValue(runnableTextHealth())
    const node = { ...textNode, ...more } as GenerationCanvasNode
    await renderTextComposer(node)
    expect(container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')?.disabled).toBe(!asked)
    expect(hasSelectableCanvasScope('group', [node.id], [node], { runs: {} })).toBe(asked)
  })

  it('sending again after a preset, with nothing else written, runs that preset again', async () => {
    mocks.listModels.mockResolvedValue([textRow('gpt-4.1')])
    mocks.getHealth.mockResolvedValue(runnableTextHealth())
    await renderTextComposer({ ...textNode, prompt: '', meta: { textGenPreset: 'expand' } })
    await act(async () => container.querySelector<HTMLButtonElement>('button[data-text-composer="send"]')!.click())
    expect(vi.mocked(runTextPreset).mock.calls.map((args) => JSON.stringify(args))).toEqual([expect.stringContaining('expand')])
    expect(writeFromPress).not.toHaveBeenCalled()
  })
})
