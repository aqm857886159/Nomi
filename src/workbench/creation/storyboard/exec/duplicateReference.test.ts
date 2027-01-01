import { afterEach, beforeEach, expect, it } from 'vitest'
import { useWorkbenchStore } from '../../../workbenchStore'
import { collectProjectFileReferences, isProjectFileReferenced } from '../../../assets/assetResultDeletion'
import type { StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { autoReferenceFromCanvas } from './storyboardAutoReference'
import { afterReferenceWave } from './storyboardRowDrafts'
import { deriveAnchorCardRuntimes } from './storyboardRowStatus'

const state = useWorkbenchStore.getState
const canvas = useGenerationCanvasStore.getState
const previous = state()
const previousCanvas = canvas()
const file = { projectId: 'p', relativePath: 'assets/generated/main.png' }
const url = 'nomi-local://asset/p/assets/generated/main.png'
const other = 'nomi-local://asset/p/assets/generated/new.png'
const plan: StoryboardPlan = {
  title: 'Story',
  anchors: [{ id: 'a', name: 'Actor', kind: 'character', carrier: 'visual', description: 'Actor' }],
  shots: [{ index: 1, shotId: 's', shotKind: 'video', anchorIds: ['a'], durationSec: 2, prompt: 'Actor walks',
    modelKey: 'seedance-2-5', modelVendor: 'kie', modeId: 't2v' }],
}
const actor: GenerationCanvasNode = {
  id: 'image', kind: 'image', title: 'Actor', position: { x: 0, y: 0 },
  meta: { anchorId: 'a', storyboardDesignId: 'source' }, status: 'success',
  result: { id: 'main', type: 'image', url, thumbnailUrl: 'nomi-local://asset/p/assets/thumbs/small.png', createdAt: 1 },
  history: [{ id: 'other', type: 'image', url: other, createdAt: 2 }],
}
const duplicate = (id = 'source') => state().duplicateStoryboardDesign(id, 'doc')!
const designs = () => state().storyboardDesignsByDocumentId
const source = () => designs().doc.find(d => d.id === 'source')!
const live = () => isProjectFileReferenced(file, collectProjectFileReferences(canvas().nodes, designs()))

beforeEach(() => {
  canvas().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }, 'p')
  state().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  state().hydrateStoryboardDesigns({})
  state().addStoryboardDesign({ initiator: 'user', documentId: 'doc', source: structuredClone(plan), identity: { id: 'source', title: plan.title } })
})
afterEach(() => {
  useGenerationCanvasStore.setState(previousCanvas, true)
  useWorkbenchStore.setState(previous, true)
})

it('复制取本方案当前原图，副本没有可写节点，不新增 @、改模式或加入参考卡报价', async () => {
  const nodes = [
    { ...actor, id: 'elsewhere', meta: { anchorId: 'a', storyboardDesignId: 'other' }, result: actor.history![0] },
    { ...actor, id: 'variant', regeneratedFrom: actor.id, result: actor.history![0] }, actor,
  ]
  useGenerationCanvasStore.setState({ nodes })
  const before = structuredClone(source())
  const copy = duplicate()
  expect(copy.id).not.toBe('source')
  expect(canvas().nodes).toEqual(nodes)
  expect(source()).toEqual(before)
  expect(copy.plan.anchors[0]).toEqual({ ...before.plan.anchors[0], referenceUrl: url, referenceKind: 'image' })
  expect(copy.plan.shots).toEqual(before.plan.shots)
  const ctx = { projectId: 'p', designId: copy.id, documentId: 'doc', plan: copy.plan, nodes }
  expect(deriveAnchorCardRuntimes(ctx)[0]).toMatchObject({ displayUrl: url, referenceUrl: url, node: null })
  expect(autoReferenceFromCanvas(copy.plan, copy.id, nodes, [])).toEqual(copy.plan)
  expect((await afterReferenceWave(ctx)).cardsFor(copy.plan.shots)).toEqual([])
  state().deleteStoryboardDesign(copy.id, 'doc')
  expect(source()).toEqual(before)
  expect(canvas().nodes).toEqual(nodes)
  expect(live()).toBe(true)
})

it('源切主图、删方案和节点后，副本重开与再次复制仍保住旧版。最后一份移除才释放引用', () => {
  useGenerationCanvasStore.setState({ nodes: [actor] })
  const copy = duplicate()
  useGenerationCanvasStore.setState({ nodes: [{ ...actor, result: actor.history![0], history: [] }] })
  expect(duplicate(copy.id).plan.anchors[0].referenceUrl).toBe(url)
  state().deleteStoryboardDesign('source', 'doc')
  state().deleteStoryboardDesign(copy.id, 'doc')
  useGenerationCanvasStore.setState({ nodes: [] })
  state().hydrateStoryboardDesigns(structuredClone(designs()))
  const last = designs().doc[0]
  const ctx = { plan: last.plan, designId: last.id, projectId: 'p', nodes: [] }
  expect(deriveAnchorCardRuntimes(ctx)[0]).toMatchObject({ displayUrl: url, referenceUrl: url, node: null })
  expect(live()).toBe(true)
  expect(isProjectFileReferenced({ ...file, projectId: 'elsewhere' }, collectProjectFileReferences([], designs()))).toBe(false)
  state().deleteStoryboardDesign(last.id, 'doc')
  expect(live()).toBe(false)
})

it('唯一的旧版同名参考卡可识别，歧义、仅变体和其他项目文件都不冒充原图', () => {
  const legacy = { ...actor, meta: { storyboardDesignId: 'source', referenceSheet: true } }
  for (const nodes of [
    [legacy, { ...legacy, id: 'duplicate' }],
    [{ ...actor, regeneratedFrom: 'missing' }],
    [{ ...actor, result: { ...actor.result!, url: url.replace('/p/', '/elsewhere/') } }],
    [{ ...actor, result: { ...actor.result!, url: 'blob:temp' } }],
  ]) {
    useGenerationCanvasStore.setState({ nodes })
    expect(duplicate()?.plan.anchors[0].referenceUrl).toBeUndefined()
  }
  useGenerationCanvasStore.setState({ nodes: [legacy] })
  expect(duplicate().plan.anchors[0].referenceUrl).toBe(url)
})
