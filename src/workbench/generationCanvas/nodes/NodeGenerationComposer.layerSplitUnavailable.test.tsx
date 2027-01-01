// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LAYER_SPLIT_MODE_ID } from '../../../../electron/shared/modelArchetypes/modeForInputs'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import type { ModelOption } from '../../../config/models'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { composerWindow } from './composerBridgeTestUtils'
import NodeGenerationComposer from './NodeGenerationComposer'

const startGeneration = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('./composerRun', () => ({ startGenerationFromComposer: startGeneration }))
vi.mock('../../common/useNomiRichTextEditor', () => ({ useNomiTiptapEditor: () => null }))
vi.mock('./NodeEffectRecommendations', () => ({ NodeEffectRecommendations: () => null }))

let stage: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('nomiDesktop', composerWindow({}).nomiDesktop)
  resetCatalogStoreForTests()
  startGeneration.mockClear()
  stage = document.body.appendChild(document.createElement('div'))
  root = createRoot(stage)
})

afterEach(async () => {
  await act(async () => root.unmount())
  stage.remove()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  resetCatalogStoreForTests()
  await i18n.changeLanguage('zh-CN')
  vi.unstubAllGlobals()
})

it.each([
  ['zh-CN', 'runway', 'seedream5_pro', 'runway-image', false],
  ['en', 'fal', 'bytedance/seedream/v5/pro', 'seedream-5-pro', false],
  ['en', 'fal', 'bytedance/seedream/v5/pro', 'seedream-5-pro', true],
] as const)('%s · %s: a saved Split layers card keeps its image and reports the unsupported connection (%s, saved profile: %s, pending reference: %s)', async (locale, vendor, modelKey, savedArchetypeId, hasPendingReference) => {
  await i18n.changeLanguage(locale)
  const referenceUrl = 'nomi-local://asset/project/source.png'
  const node = {
    id: 'split-source',
    kind: 'image',
    title: 'Split layers',
    position: { x: 0, y: 0 },
    prompt: '',
    meta: {
      modelVendor: vendor,
      modelKey,
      archetype: { id: savedArchetypeId, modeId: LAYER_SPLIT_MODE_ID, modeChosenBy: 'human' },
      referenceImageUrls: [referenceUrl],
    },
  } as GenerationCanvasNode
  const pendingNode = {
    id: 'pending-reference', kind: 'image', title: 'Reference in progress',
    position: { x: -240, y: 0 }, prompt: 'A poster',
  } as GenerationCanvasNode
  useGenerationCanvasStore.getState().restoreSnapshot({
    nodes: hasPendingReference ? [pendingNode, node] : [node],
    edges: hasPendingReference ? [{ id: 'pending-edge', source: pendingNode.id, target: node.id, mode: 'reference' }] : [],
    groups: [],
    selectedNodeIds: [node.id],
  })
  const options: ModelOption[] = [{
    value: modelKey, modelKey, vendor, label: 'Seedream 5.0 Pro', kind: 'image',
    meta: { archetypeId: 'seedream-5-pro' },
  }, {
    value: 'seedream-5-5', modelKey: 'seedream-5-5', vendor: 'apimart', label: 'Seedream 5.5', kind: 'image',
    meta: { archetypeId: 'seedream-5-5' },
  }]
  seedModelCatalogForTests({
    ok: true,
    counts: { vendors: 2, enabledVendors: 2, models: 2, enabledModels: 2, mappings: 0, enabledMappings: 0, enabledApiKeys: 2 },
    byKind: [],
    issues: [],
  }, [
    { kind: 'image', requiredMode: 'text_to_image', options },
    { kind: 'imageEdit', requiredMode: 'image_edit', options },
  ])

  await act(async () => root.render(
    <MantineProvider env="test">
      <NodeGenerationComposer node={node} visualSize={{ width: 340, height: 192 }} host="inline" onFeedback={vi.fn()} />
    </MantineProvider>,
  ))

  const generate = stage.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')
  const saved = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id)
  expect(saved?.meta).toMatchObject({ referenceImageUrls: [referenceUrl], archetype: { modeId: LAYER_SPLIT_MODE_ID } })
  expect(stage.querySelector('[data-reference-unused] [data-asset-tile="image"]')).not.toBeNull()
  expect(generate?.disabled).toBe(true)
  await act(async () => generate?.click())
  expect(startGeneration).not.toHaveBeenCalled()
  const disabledReason = i18n.t('generationCommon.composer.layerSplitUnavailableHint')
  expect(disabledReason).not.toBe(i18n.t('generationCommon.composer.layerSplitUnavailable'))
  const generateWrapper = generate?.parentElement
  const modelPicker = stage.querySelector<HTMLButtonElement>('[data-bar-segment="model-params"] button')
  expect(generateWrapper?.getAttribute('title')).toBe(disabledReason)
  expect(modelPicker?.getAttribute('title')).toBe(disabledReason)
  await act(async () => generateWrapper?.click())
  expect(document.activeElement).toBe(modelPicker)
  expect(startGeneration).not.toHaveBeenCalled()
})
