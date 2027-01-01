import { beforeEach, expect, it } from 'vitest'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { buildCatalogTaskRequest } from '../../../generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../../generationCanvas/runner/generationReferenceResolver'
import { priceRequest } from '../../../generationCanvas/spend/useNodePricePreview'
import { encodeMention } from '../../../assets/promptMentions'
import type { StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { removeFromArray } from '../../../generationCanvas/nodes/controls/referenceWrites'
import { projectShotOntoNodeByPlanMode } from './storyboardProjection'
import { afterReferenceWave } from './storyboardRowDrafts'
import { waitForStoryboardReferences } from './storyboardAutoReference'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { mentionUrlsInOrder } from '../../../assets/promptMentions'

const canvas = useGenerationCanvasStore.getState
const workbench = useWorkbenchStore.getState
const plan = () => workbench().storyboardDesignsByDocumentId.doc[0].plan
const node = (id: string) => canvas().nodes.find(value => value.id === id)!
const model = { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart' }
const prompt = '小满撑伞走过雨巷'
const image = { id: 'portrait', type: 'image' as const, url: 'nomi-local://asset/p/assets/generated/full.png', thumbnailUrl: 'nomi-local://asset/p/assets/generated/.preview/small.png', createdAt: 1 }
const anchor = { id: 'card', kind: 'image' as const, title: '小满', position: { x: 0, y: 0 }, meta: { storyboardDesignId: 'design', anchorId: 'actor' } }
const video = { id: 'video', kind: 'video' as const, title: '雨巷', prompt, position: { x: 0, y: 250 },
  meta: { ...model, storyboardDesignId: 'design', shotId: 'shot-1', archetype: { id: 'seedance-2-apimart', modeId: 't2v' } } }

beforeEach(() => {
  const source: StoryboardPlan = {
    title: '雨巷', anchors: [{ id: 'actor', name: '小满', kind: 'character', carrier: 'visual', description: '红伞' }],
    shots: [1, 2, 3, 4].map(index => ({ ...(index === 4 ? {} : model), index, shotId: `shot-${index}`, shotKind: 'video', durationSec: 5, prompt, anchorIds: ['actor'],
      ...(index === 3 ? { autoReferenced: ['actor'] } : {}) })),
  }
  workbench().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: source.title, contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], 'doc')
  workbench().hydrateStoryboardDesigns({ doc: [{ id: 'design', documentId: 'doc', title: source.title, plan: source, committed: true, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
  canvas().restoreSnapshot({ nodes: [anchor, video,
    { ...video, id: 'done', meta: { ...video.meta, shotId: 'shot-2' }, result: { id: 'film', type: 'video', url: 'https://fixture.invalid/done.mp4', createdAt: 1 } },
    { ...video, id: 'removed', meta: { ...video.meta, shotId: 'shot-3' } },
    { ...video, id: 'free', meta: model },
  ], edges: [], groups: [] })
})

it('不打开分镜表，定妆图落下时单张卡的参考、报价与出站请求已一致，其他卡不动', async () => {
  const untouched = ['done', 'removed', 'free'].map(node)
  canvas().addNodeResult('card', image)
  // 第四镜还要查默认模型，不能让它拖住画布上已经选好模型的这一镜。
  await Promise.resolve()
  expect(node('video').meta?.referenceImageUrls).toEqual([image.url])
  expect(plan().shots[0].referenceBindings?.image_ref).toEqual([{ url: image.url, anchorId: 'actor', name: '小满' }])
  expect(node('video').prompt).toBe(`小满${encodeMention(image.url)}撑伞走过雨巷`)
  expect(canvas().edges).toHaveLength(0)
  const quote = priceRequest(node('video'), canvas())!.request
  const { request } = buildCatalogTaskRequest(node('video'), { references: resolveGenerationReferences(node('video'), canvas()) })
  expect(request.prompt).toContain('@image1')
  expect(request.extras?.referenceImages).toEqual([image.url])
  expect(quote.extras).toEqual(request.extras)
  for (const prior of untouched) expect(node(prior.id)).toBe(prior)
})

it('打开已有定妆图的旧项目和询价都沿用原来的绑定，不替用户改稿或多报一张图', async () => {
  const before = plan()
  const revision = workbench().persistRevision
  canvas().restoreSnapshot({ nodes: [{ ...anchor, result: image }, video], edges: [], groups: [] })
  const original = node('video')
  const quote = await afterReferenceWave({ plan: before, designId: 'design', documentId: 'doc' })
  expect(quote.plan).toBe(before)
  expect(plan()).toBe(before)
  expect(node('video')).toBe(original)
  expect(workbench().persistRevision).toBe(revision)
})

it('画布上叉掉参考，另一轮出图和分镜写回都不把它接回去', async () => {
  canvas().addNodeResult('card', image)
  await Promise.resolve()
  canvas().addNodeResult('card', { ...image, id: 'second', url: 'nomi-local://asset/p/assets/generated/second.png' })
  expect(node('video').meta?.referenceImageUrls).toEqual([image.url])
  removeFromArray({
    node: node('video'), latestNode: node, getLatestMeta: () => node('video').meta!,
    updateNode: canvas().updateNode, storeDisconnectEdge: canvas().disconnectEdge, archMode: null,
  }, 'referenceImageUrls', 0)
  expect(node('video').meta?.referenceImageUrls).toEqual([])
  canvas().addNodeResult('card', { ...image, id: 'another', url: 'nomi-local://asset/p/assets/generated/new.png' })
  await Promise.resolve()
  const patch = projectShotOntoNodeByPlanMode(plan(), plan().shots[0], node('video'), canvas().nodes)
  expect(patch.meta?.referenceImageUrls).toEqual([])
  expect(patch.prompt ?? node('video').prompt).toBe(prompt)
})

it('同一画布提交内两个定妆图就绪，晚交付的默认模型和重复结果不重复落槽，也不改排队镜头', async () => {
  const secondImage = { ...image, id: 'second-portrait', url: 'nomi-local://asset/p/assets/generated/second.png' }
  workbench().editStoryboardPlan({ documentId: 'doc', designId: 'design' }, current => ({
    ...current,
    anchors: [...current.anchors, { id: 'second', name: '小雨', kind: 'character', carrier: 'visual', description: '蓝伞' }],
    shots: current.shots.map(shot => ({ ...shot, prompt: '小满和小雨走过雨巷', anchorIds: ['actor', 'second'] })),
  }))
  const second = { ...anchor, id: 'card2', title: '小雨', meta: { ...anchor.meta, anchorId: 'second' } }
  canvas().restoreSnapshot({ nodes: [...canvas().nodes, second,
    { ...video, id: 'queued', prompt: '小满和小雨走过雨巷', meta: { ...video.meta, shotId: 'shot-4' } },
  ], edges: [], groups: [] })
  const queueBefore = useGenerationQueueStore.getState().entries
  const queuedBefore = node('queued')
  useGenerationQueueStore.setState({ entries: [...queueBefore, { id: 'q', batchId: 'batch', nodeId: 'queued', waveIndex: 0, state: 'queued', enqueuedAt: 1 }] })
  try {
    canvas().addNodeResult('card2', secondImage)
    canvas().addNodeResult('card', image)
    await Promise.resolve()
    await waitForStoryboardReferences('design')
    expect(plan().shots[0].referenceBindings?.image_ref?.map(ref => ref.url)).toEqual([image.url, secondImage.url])
    expect(node('video').meta?.referenceImageUrls).toEqual([image.url, secondImage.url])
    expect(mentionUrlsInOrder(node('video').prompt ?? '')).toEqual([image.url, secondImage.url])
    expect(node('queued')).toBe(queuedBefore)
    expect(plan().shots[3].referenceBindings).toBeUndefined()
    const currentPlan = plan()
    const beforeNode = node('video')
    canvas().addNodeResult('card', { ...image, id: 'replayed-portrait' })
    canvas().addNodeResult('card2', { ...secondImage, id: 'replayed-second' })
    await Promise.resolve()
    await waitForStoryboardReferences('design')
    expect(plan()).toBe(currentPlan)
    expect(node('video')).toBe(beforeNode)
    expect(canvas().edges).toHaveLength(0)
  } finally {
    useGenerationQueueStore.setState({ entries: queueBefore })
  }
})
