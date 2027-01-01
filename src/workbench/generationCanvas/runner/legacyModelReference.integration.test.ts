// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { renderTemplateValue } from '../../../../electron/ai/requestPipeline'
import { FAL_OFFICIAL_MODELS, FAL_VENDOR_SEED } from '../../../../electron/catalog/falOfficial'
import { applyParamMap } from '../../../../electron/catalog/paramTranslate'
import { initialModelMeta } from '../../../../electron/catalog/seedModelMeta'
import { prepareHeadlessTaskParams, taskTemplateParams } from '../../../../electron/catalog/taskParams'
import { applyRequestTransformSync } from '../../../../electron/tasks/requestTransforms'
import { consentCanvasShots } from '../../api/taskApi'
import type { ModelCatalogModelDto } from '../../api/modelCatalogApi'
import { GenerationListSectionHeader } from '../../generation/list/GenerationListSectionHeader'
import { createProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasSnapshot, NodeGroup } from '../model/generationCanvasTypes'
import { useSpendConfirmStore } from '../spend/spendConfirm'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { runGenerationNodesByPlan } from './generationRunWaves'

vi.mock('../../api/taskApi', async (original) => ({
  ...await original<typeof import('../../api/taskApi')>(),
  canvasOpenRuns: vi.fn(async () => []),
  consentCanvasShots: vi.fn(async (input: Parameters<typeof consentCanvasShots>[0]) => input.shots.map((shot) => shot.runRecordId)),
  withdrawCanvasShots: vi.fn(),
}))
vi.mock('./generationRunWaves', () => ({
  runGenerationNodesByPlan: vi.fn(async () => ({ totalCount: 0, skipped: [], successes: [], failures: [] })),
}))

it('keeps the character reference out of the last frame when generating a reopened Kling group from the list', async () => {
  const model = FAL_OFFICIAL_MODELS.find((row) => row.modelKey === 'fal-ai/kling-video/v3/pro')!
  const vendor = FAL_VENDOR_SEED.key
  const catalogRow: ModelCatalogModelDto = {
    modelKey: model.modelKey, labelZh: model.labelZh, kind: model.kind, vendorKey: vendor,
    meta: initialModelMeta(model, vendor, false), enabled: true, published: true,
    publishedModes: model.mappings.map(({ taskKind }) => taskKind),
    availability: { usable: true }, createdAt: '', updatedAt: '',
  }
  const listModels = vi.fn(async () => [catalogRow])
  vi.stubGlobal('nomiDesktop', { modelCatalog: {
    listVendors: async () => [{ ...FAL_VENDOR_SEED, enabled: true, hasApiKey: true }],
    listModels,
  } })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const confirm = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(true)
  const project = createProjectSessionTestHarness()
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await project.open('legacy-kling-project')
    const firstUrl = 'https://fixture.invalid/first.png'
    const characterUrl = 'https://fixture.invalid/character.png'
    const lastUrl = 'https://fixture.invalid/last.png'
    const source = (id: string, url: string) => ({
      ...createGenerationNode({ id, kind: 'image' }), categoryId: 'shots',
      status: 'success' as const, result: { id: `r-${id}`, type: 'image' as const, url, createdAt: 1 },
    })
    const meta = { modelKey: model.modelKey, modelVendor: vendor, vendor }
    const fullMeta = { ...meta, modelAlias: model.modelKey, archetype: { id: model.archetypeId, modeId: 'i2v', modeChosenBy: 'human' } }
    const group: NodeGroup = { id: 'shots', name: 'Shots', categoryId: 'shots', nodeIds: ['legacy', 'complete', 'explicit-last'], createdAt: 1, updatedAt: 1 }
    const shot = (id: string, modelMeta = meta) => ({ ...createGenerationNode({ id, kind: 'video', prompt: 'Slow push in' }), categoryId: 'shots', groupId: group.id, meta: modelMeta })
    const snapshot: GenerationCanvasSnapshot = {
      nodes: [source('first', firstUrl), source('character', characterUrl), source('last', lastUrl), shot('legacy'), shot('complete', fullMeta), shot('explicit-last')],
      edges: group.nodeIds.flatMap((target) => [
        { id: `opening-${target}`, source: 'first', target, mode: 'first_frame', order: 0 },
        { id: `cast-${target}`, source: 'character', target, mode: 'character_ref', order: 1 },
        ...(target === 'explicit-last' ? [{ id: 'closing', source: 'last', target, mode: 'last_frame' as const, order: 2 }] : []),
      ] as const),
      groups: [group], selectedNodeIds: [],
    }
    useGenerationCanvasStore.getState().restoreSnapshot(snapshot)
    const saved = structuredClone(useGenerationCanvasStore.getState().readDocumentSnapshot())

    await act(async () => root.render(createElement(GenerationListSectionHeader, {
      section: { key: 'group:shots', kind: 'group', groupId: group.id, title: group.name, storyboard: null, cards: [], anchors: [], unreferencedAssetIds: [] },
      collapsed: true, onToggle: () => undefined, onOpenAnchor: () => undefined,
    })))
    const generate = host.querySelector<HTMLButtonElement>('button[data-section-generate]')!
    expect(generate.disabled).toBe(false)
    await act(async () => {
      generate.click()
      await vi.waitFor(() => expect(runGenerationNodesByPlan).toHaveBeenCalledOnce())
    })

    expect(confirm).toHaveBeenCalledOnce()
    expect(listModels).toHaveBeenCalledWith({ vendorKey: vendor })
    const current = useGenerationCanvasStore.getState()
    expect(current.selectedNodeIds).toEqual([])
    expect(saved.nodes.find((node) => node.id === 'legacy')?.meta).toEqual(meta)
    expect(current.readDocumentSnapshot()).toEqual(saved)
    const shots = vi.mocked(consentCanvasShots).mock.calls[0][0].shots
    expect(shots.map(({ nodeId }) => nodeId).sort()).toEqual([...group.nodeIds].sort())
    const wireBodies = new Map(shots.map(({ nodeId, vendor: actualVendor, approved }) => {
      expect(actualVendor).toBe(vendor)
      const request = approved.requests[0]
      expect(request.kind).toBe('image_to_video')
      const { create: operation } = model.mappings.find(({ taskKind }) => taskKind === request.kind)!
      const selection = { vendorKey: vendor, modelKey: model.modelKey, modelMeta: catalogRow.meta }
      const { extras } = prepareHeadlessTaskParams(request.extras, { ...selection, taskKind: request.kind }, operation.defaultParams, operation.body)
      const params = taskTemplateParams({ ...request, extras }, { ...selection, operation })
      const body = renderTemplateValue(operation.body, { request: { ...request, params: applyParamMap(operation.paramMap, params, request.kind) } })
      const wire = applyRequestTransformSync(operation.request_transform, body, { baseUrl: FAL_VENDOR_SEED.baseUrl })
      return [nodeId, wire]
    }))
    const legacyWire = wireBodies.get('legacy')
    expect(legacyWire).toMatchObject({ start_image_url: firstUrl })
    expect(legacyWire).not.toHaveProperty('end_image_url')
    expect(wireBodies.get('complete')).toEqual(legacyWire)
    expect(wireBodies.get('explicit-last')).toMatchObject({ start_image_url: firstUrl, end_image_url: lastUrl })
  } finally {
    await act(async () => root.unmount())
    host.remove()
    project.dispose()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
