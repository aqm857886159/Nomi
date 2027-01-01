import { beforeEach, expect, it, vi } from 'vitest'
import { applyCanvasToolCall } from './applyCanvasToolCall'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { StoryboardPlan } from './storyboardPlan'
import { insertShotAt } from './storyboardPlanEdits'
import { publishRecommendationRows, recommendationRowsForOptions } from '../../../../tests/parity/generationRecommendations.testkit'

const lookup = vi.hoisted(() => ({ pause: vi.fn() }))
vi.mock('./availableModels', async original => {
  const actual = await original<typeof import('./availableModels')>()
  return { ...actual, listAvailableModelsForAgent: async () => {
    lookup.pause()
    return actual.buildAgentModelEntries([{ value: 'imagen-4', modelKey: 'imagen-4', vendor: 'google', label: 'Imagen 4', kind: 'image' }])
  } }
})
const plan: StoryboardPlan = {
  title: 'Isolated draft',
  anchors: [{ id: 'reference', kind: 'character', carrier: 'visual', name: 'Fixture', description: 'Fixture reference', referenceUrl: 'https://example.com/fixture.png', referenceKind: 'image' }],
  shots: [{ index: 1, shotKind: 'image', prompt: 'A room', durationSec: 0, anchorIds: ['reference'] }],
}
// 默认用哪个型号由宿主的推荐快照给；真软件里它随目录一起到，这里照真排序发一份。
beforeEach(() => {
  publishRecommendationRows(recommendationRowsForOptions([{ value: 'imagen-4', modelKey: 'imagen-4', vendor: 'google', label: 'Imagen 4', kind: 'image' }]))
  lookup.pause.mockReset()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useWorkbenchStore.getState().hydrateWorkbenchDocuments(['one', 'two'].map(id => ({ id, version: 1, title: id, contentJson: { type: 'doc', content: [] }, updatedAt: 1 })), 'one')
  useWorkbenchStore.getState().hydrateStoryboardDesigns({})
})

it('keeps an implicit document target captured before model lookup', async () => {
  lookup.pause.mockImplementation(() => useWorkbenchStore.getState().setActiveDocumentId('two'))
  await applyCanvasToolCall('propose_storyboard_plan', plan)
  expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId.one).toHaveLength(1)
  expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId.two ?? []).toHaveLength(0)
  expect(useWorkbenchStore.getState().activeDocumentId).toBe('two')
})

it('rejects an old result after the same target plan was edited', async () => {
  const design = useWorkbenchStore.getState().setStoryboardPlan({ ...plan, anchors: [] }, 'one')!
  lookup.pause.mockImplementation(() => useWorkbenchStore.getState().setStoryboardPlan({ ...design.plan, title: 'New user draft' }, 'one', design.id))
  await expect(applyCanvasToolCall('propose_storyboard_plan', plan, undefined, undefined, 'one', design.id)).rejects.toMatchObject({ code: 'capability_target_stale' })
  expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId.one[0].plan.title).toBe('New user draft')
})

it('rejects a replaced project even if its document IDs match', async () => {
  lookup.pause.mockImplementation(() => useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }))
  await expect(applyCanvasToolCall('propose_storyboard_plan', plan, undefined, undefined, 'one')).rejects.toMatchObject({ code: 'capability_target_stale' })
  expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId.one ?? []).toHaveLength(0)
})

// 助手改一镜要先查模型目录，这一会儿他还在改：改完落在最新那份上，也还是他说的那一镜。
const two: StoryboardPlan = { title: '雨夜', anchors: [], shots: [
  { index: 1, shotId: 'a', shotKind: 'image', prompt: '第一镜', durationSec: 0, anchorIds: [] },
  { index: 2, shotId: 'b', shotKind: 'image', prompt: '第二镜', durationSec: 0, anchorIds: [] },
] }
const patchSecond = { operation: 'patch_shots', select: { kind: 'indexes', indexes: [2] }, patch: { modelKey: 'imagen-4', modelVendor: 'google' } }

it('keeps what the creator changed while an edit waited for the model list, and edits the shot that was named', async () => {
  const design = useWorkbenchStore.getState().setStoryboardPlan(two, 'one')!
  lookup.pause.mockImplementationOnce(() => useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'one', designId: design.id }, latest => ({ ...insertShotAt(latest, 0), title: '改过的名字' })))
  await applyCanvasToolCall('nomi_canvas_plan', patchSecond, undefined, undefined, 'one', design.id)
  const saved = useWorkbenchStore.getState().storyboardDesignsByDocumentId.one[0].plan
  expect(saved.title).toBe('改过的名字')
  expect(saved.shots.map(shot => [shot.prompt, shot.modelKey ?? null])).toEqual([['', null], ['第一镜', null], ['第二镜', 'imagen-4']])
})

it('says the shot is gone instead of editing its neighbour', async () => {
  const design = useWorkbenchStore.getState().setStoryboardPlan(two, 'one')!
  lookup.pause.mockImplementationOnce(() => useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'one', designId: design.id }, latest => ({ ...latest, shots: latest.shots.filter((_, index) => index !== 1) })))
  await expect(applyCanvasToolCall('nomi_canvas_plan', patchSecond, undefined, undefined, 'one', design.id)).rejects.toMatchObject({ code: 'capability_target_stale' })
  expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId.one[0].plan.shots.map(shot => shot.prompt)).toEqual(['第一镜'])
})
