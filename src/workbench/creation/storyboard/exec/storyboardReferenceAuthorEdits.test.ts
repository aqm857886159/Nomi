import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { addAssetUrlToNode } from '../../../generationCanvas/nodes/nodeAssetWrite'
import { removeFromArray, reorderArray, restoreParkedReference } from '../../../generationCanvas/nodes/controls/referenceWrites'
import { readParkedReferences, readReferenceList } from '../../../../../electron/shared/canvas/canvasReferenceList'
import { mentionUrlsInOrder } from '../../../assets/promptMentions'
import { priceRequest } from '../../../generationCanvas/spend/useNodePricePreview'
import { buildCatalogTaskRequest } from '../../../generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../../generationCanvas/runner/generationReferenceResolver'
import type { StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { prepareStoryboardPlanMaterialization } from '../../../generationCanvas/agent/storyboardPlan'
import { applyCanvasToolCall } from '../../../generationCanvas/agent/applyCanvasToolCall'
import { projectPlanShotsOntoCreatedNodes, projectShotOntoNodeByPlanMode } from './storyboardProjection'
import { overriddenShotFields } from '../../../generationCanvas/model/storyboardOverrides'
import { storyboardRowRequests } from './storyboardRowPrices'
import { syncShotNodeWithRow } from './storyboardNodeWriteBack'
import { storyboardBatchDrafts } from './storyboardRowDrafts'
import { awaitedMediaToken } from '../../../../../electron/shared/canvas/approvedRequest'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../../config/modelCatalogCache'
import { effectiveArchetypeMode } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { archetypeForMeta } from '../../../../../electron/shared/canvas/edgeAdmission'

// Only supply an offline catalog; the real canvas create, binding, projection, request and quote functions run.
vi.mock('../../../generationCanvas/agent/availableModels', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../generationCanvas/agent/availableModels')>()
  return { ...actual, listAvailableModelsForAgent: async () => actual.buildAgentModelEntries([
    { value: 'doubao-seedance-2.0', label: 'Seedance 2.0', vendor: 'apimart', kind: 'video' },
  ]) }
})

const canvas = useGenerationCanvasStore.getState
const workbench = useWorkbenchStore.getState
const plan = () => workbench().storyboardDesignsByDocumentId.doc[0].plan
const node = (id: string) => canvas().nodes.find(value => value.id === id)!
const model = { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart' }
const prompt = '小满和小雨走过雨巷'
const media = (id: string) => ({ id, type: 'image' as const, url: `nomi-local://asset/p/assets/generated/${id}.png`, createdAt: 1 })
const first = media('first'), second = media('second'), hand = media('hand-placed')
const anchor = { id: 'a', kind: 'image' as const, title: '小满', position: { x: 0, y: 0 }, meta: { storyboardDesignId: 'design', anchorId: 'actor' } }
const anchor2 = { ...anchor, id: 'b', title: '小雨', meta: { ...anchor.meta, anchorId: 'other' } }
const video = { id: 'video', kind: 'video' as const, title: '雨巷', prompt, position: { x: 0, y: 250 },
  meta: { ...model, storyboardDesignId: 'design', shotId: 'shot-1', archetype: { id: 'seedance-2-apimart', modeId: 't2v' } } }
const access = () => ({ latestNode: node, updateNode: canvas().updateNode, canWrite: () => true })
const actualMode = () => effectiveArchetypeMode(archetypeForMeta(node('video').meta)!, node('video'), canvas()).mode
const rowContext = () => ({ plan: plan(), designId: 'design', documentId: 'doc', initiator: 'user' as const })
const rowQuote = async () => (await storyboardRowRequests(rowContext(), { shots: [{ shot: plan().shots[0], mode: actualMode() }], cards: [] })).get('shot:shot-1')?.[0]?.request
const referenceContext = () => ({
  node: node('video'), latestNode: node, getLatestMeta: () => node('video').meta!,
  updateNode: canvas().updateNode, storeDisconnectEdge: canvas().disconnectEdge, archMode: null,
  getImageUrlSlots: () => [], updateMeta: () => { throw Error('Unexpected secondary metadata write') },
  storeConnectNodes: () => { throw Error('Unexpected connection') }, closeSlot: () => undefined,
  feedback: () => { throw Error('Image should fit when explicitly restored') },
})
const source: StoryboardPlan = {
  title: '雨巷', anchors: [{ id: 'actor', name: '小满', kind: 'character', carrier: 'visual', description: '红伞' }, { id: 'other', name: '小雨', kind: 'character', carrier: 'visual', description: '蓝伞' }],
  shots: [{ ...model, index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, prompt, anchorIds: ['actor','other'] }],
}
beforeEach(() => {
  vi.stubGlobal('fetch', async () => { throw new Error('No external network in author edit tests') })
  workbench().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: source.title, contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], 'doc')
  workbench().hydrateStoryboardDesigns({ doc: [{ id: 'design', documentId: 'doc', title: source.title, plan: source, committed: true, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
  canvas().restoreSnapshot({ nodes: [anchor, anchor2, video], edges: [], groups: [] })
})
afterEach(() => { resetCatalogStoreForTests(); vi.unstubAllGlobals() })

it('canvas replacement remains when another reference card completes, and the new card binds too', async () => {
  canvas().addNodeResult('a', first)
  await Promise.resolve()
  expect(readReferenceList(node('video').meta)).toEqual([first.url])
  removeFromArray({ node: node('video'), latestNode: node, getLatestMeta: () => node('video').meta!, updateNode: canvas().updateNode, storeDisconnectEdge: canvas().disconnectEdge, archMode: null }, 'referenceImageUrls', 0)
  expect(readReferenceList(node('video').meta)).toEqual([])
  expect(addAssetUrlToNode('video', 'image', hand.url, access(), canvas()).status).toBe('added')
  expect(readReferenceList(node('video').meta)).toEqual([hand.url])
  canvas().addNodeResult('b', second)
  await Promise.resolve()
  const refs = readReferenceList(node('video').meta)
  const request = buildCatalogTaskRequest(node('video'), { references: resolveGenerationReferences(node('video'), canvas()) }).request
  const quote = priceRequest(node('video'), canvas())!.request
  expect(refs).toEqual([hand.url, second.url])
  expect(request.extras?.referenceImages).toEqual(refs)
  expect(quote.extras).toEqual(request.extras)
  expect(mentionUrlsInOrder(node('video').prompt ?? '')).toEqual([second.url])
  expect(plan().shots[0].referenceBindings?.image_ref?.map(ref => ref.url)).toEqual(refs)
  const before = plan()
  canvas().addNodeResult('b', { ...second, id: 'repeat' })
  await Promise.resolve()
  expect(plan()).toBe(before)
  const snapshot = structuredClone({ nodes: canvas().nodes, edges: canvas().edges, groups: canvas().groups })
  const durable = structuredClone(before)
  workbench().hydrateStoryboardDesigns({ doc: [{ ...workbench().storyboardDesignsByDocumentId.doc[0], plan: durable }] })
  const revision = workbench().persistRevision
  canvas().restoreSnapshot({ nodes: snapshot.nodes, edges: snapshot.edges, groups: snapshot.groups })
  await Promise.resolve()
  expect(readReferenceList(node('video').meta)).toEqual(refs)
  expect(workbench().persistRevision).toBe(revision)
})

it('new storyboard shot created after an existing portrait still carries the reference', async () => {
  canvas().addNodeResult('a', first)
  await Promise.resolve()
  const added = { ...source.shots[0], shotId: 'shot-2', index: 2, prompt: '小满抬头看雨', anchorIds: ['actor'] }
  workbench().editStoryboardPlan({ documentId: 'doc', designId: 'design' }, current => ({ ...current, shots: [...current.shots, added] }))
  const materialized = prepareStoryboardPlanMaterialization(plan(), { storyboardDesignId: 'design' }, canvas().nodes)
  const shot = materialized.plan.shots[1]
  expect(shot.referenceBindings?.image_ref?.map(ref => ref.url)).toEqual([first.url])
  expect(mentionUrlsInOrder(shot.prompt)).toEqual([first.url])
  expect(materialized.args.nodes.find(n => n.clientId === 'shot-2')?.prompt).toContain('小满')
  expect(plan().shots[1].referenceBindings?.image_ref?.map(ref => ref.url)).toEqual([first.url])
  // Materialize the actual newly created row through the user's normal canvas operation.
  const args = { ...materialized.args, nodes: materialized.args.nodes.filter(n => n.clientId === 'shot-2'), edges: [] }
  const applied = await applyCanvasToolCall('create_canvas_nodes', args) as { clientIdToNodeId?: Record<string, string> }
  const id = applied.clientIdToNodeId?.['shot-2']
  expect(id).toBeTruthy()
  projectPlanShotsOntoCreatedNodes({ ...materialized.plan, shots: [shot] }, clientId => applied.clientIdToNodeId?.[clientId] ?? clientId, canvas())
  const target = node(id!)
  expect(readReferenceList(target.meta)).toEqual([first.url])
  const request = buildCatalogTaskRequest(target, { references: resolveGenerationReferences(target, canvas()) }).request
  expect(request.extras?.referenceImages).toEqual([first.url])
  expect(request.prompt).toContain('@image1')
  expect(priceRequest(target, canvas())!.request.extras).toEqual(request.extras)
})

it('actual canvas prompt and auto-reference grid still agree after author edit before results', async () => {
  canvas().updateNodePrompt('video', '只有空雨巷，无人出镜')
  canvas().addNodeResult('a', first)
  await Promise.resolve()
  const actual = node('video')
  const request = buildCatalogTaskRequest(actual, { references: resolveGenerationReferences(actual, canvas()) }).request
  const quote = priceRequest(actual, canvas())!.request
  expect(actual.prompt).toBe('只有空雨巷，无人出镜')
  expect(readReferenceList(actual.meta)).toEqual([])
  expect(mentionUrlsInOrder(actual.prompt ?? '')).toEqual([])
  expect(request.extras?.referenceImages ?? []).toEqual([])
  expect(quote.extras).toEqual(request.extras)
  expect(plan().shots[0].prompt).toBe(prompt)
  expect(plan().shots[0].referenceBindings?.image_ref ?? []).toEqual([])
})

it('an explicit canvas prompt override naming a ready character is augmented without adopting the override into the plan', async () => {
  canvas().updateNodePrompt('video','小雨在走廊等人')
  canvas().addNodeResult('b', second)
  await Promise.resolve()
  const actual = node('video')
  expect(actual.prompt?.startsWith('小雨@[asset:')).toBe(true)
  expect(actual.prompt?.endsWith('在走廊等人')).toBe(true)
  expect(mentionUrlsInOrder(actual.prompt ?? '')).toEqual([second.url])
  expect(overriddenShotFields(actual)).toContain('prompt')
  expect(plan().shots[0].prompt.endsWith('走过雨巷')).toBe(true)
  const request = buildCatalogTaskRequest(actual, { references: resolveGenerationReferences(actual, canvas()) }).request
  expect(request.extras?.referenceImages).toEqual([second.url])
  expect(request.prompt).toContain('在走廊等人')
  expect(priceRequest(actual, canvas())!.request.extras).toEqual(request.extras)
})

it('new user-created rows can use an existing portrait, without patching an older hydrated row or reviving a copied dismissed slot', () => {
  canvas().restoreSnapshot({ nodes: [{ ...anchor, result: first }, anchor2, video], edges: [], groups: [] })
  const untouched = plan().shots[0]
  const make = (shotId: string, index: number, removed = false) => ({ ...source.shots[0], shotId, index, prompt: '小满抬头看雨', anchorIds: ['actor'], ...(removed ? { autoReferenced: ['actor'], referenceBindings: { image_ref: [] } } : {}) })
  workbench().editStoryboardPlan({ documentId:'doc', designId:'design' }, current => ({ ...current, shots:[...current.shots, make('shot-2',2),make('shot-3',3,true)] }))
  expect(plan().shots[0]).toBe(untouched)
  expect(readReferenceList(node('video').meta)).toEqual([])
  expect(plan().shots[1].referenceBindings?.image_ref?.map(ref => ref.url)).toEqual([first.url])
  expect(plan().shots[2].referenceBindings?.image_ref).toEqual([])
})

it('keeps a parked upload parked when a different character reference finishes', async () => {
  canvas().restoreSnapshot({ nodes: [anchor, anchor2, { ...video, meta: { ...video.meta,
    referenceImageUrls: [hand.url], referenceParkedUrls: [hand.url],
  } }], edges: [], groups: [] })
  const outgoing = () => buildCatalogTaskRequest(node('video'), { references: resolveGenerationReferences(node('video'), canvas()) }).request
  expect(readParkedReferences(node('video').meta)).toEqual([hand.url])
  expect(outgoing().extras?.referenceImages ?? []).toEqual([])
  const quoteBefore = priceRequest(node('video'), canvas())!.request
  expect(quoteBefore.extras?.referenceImages ?? []).toEqual([])
  canvas().addNodeResult('b', second)
  await Promise.resolve()
  expect(readReferenceList(node('video').meta)).toEqual([hand.url, second.url])
  expect(outgoing().extras?.referenceImages).toEqual([second.url])
  expect(readParkedReferences(node('video').meta)).toEqual([hand.url])
  expect(priceRequest(node('video'), canvas())!.request.extras).toEqual(outgoing().extras)
  expect(plan().shots[0].referenceBindings?.image_ref?.map(ref => ref.url)).toEqual([second.url])
  // The ordinary row-to-node projection used again at send time still preserves parking.
  canvas().updateNode('video', projectShotOntoNodeByPlanMode(plan(), plan().shots[0], node('video'), canvas().nodes), { origin: 'storyboard-projection', history: false })
  expect(readReferenceList(node('video').meta)).toEqual([hand.url, second.url])
  expect(outgoing().extras?.referenceImages).toEqual([second.url])
  // Only the explicit "restore" operation makes that previously parked upload active.
  restoreParkedReference(referenceContext(), hand.url)
  expect(readParkedReferences(node('video').meta)).toEqual([])
  expect(outgoing().extras?.referenceImages).toEqual([hand.url, second.url])
  expect(priceRequest(node('video'), canvas())!.request.extras).toEqual(outgoing().extras)
  // All dispatch entrances reproject the existing row. A user's explicit restore must survive that as well.
  canvas().updateNode('video', projectShotOntoNodeByPlanMode(plan(), plan().shots[0], node('video'), canvas().nodes), { origin: 'storyboard-projection', history: false })
  expect(outgoing().extras?.referenceImages).toEqual([hand.url, second.url])
  expect(priceRequest(node('video'), canvas())!.request.extras).toEqual(outgoing().extras)
  expect((await rowQuote())?.extras).toEqual(outgoing().extras)
  await syncShotNodeWithRow(rowContext(), plan().shots[0], node('video'), 'shot', actualMode())
  expect(outgoing().extras?.referenceImages).toEqual([hand.url, second.url])
})

it('manual reference reorder and deletion survive unrelated row edits and dispatch; an explicit row reference edit still projects', async () => {
  const target = { documentId: 'doc', designId: 'design' }
  const editRow = (changes: Partial<StoryboardPlan['shots'][number]>) => workbench().editStoryboardPlan(target, current => ({
    ...current, shots: [{ ...current.shots[0], ...changes }],
  }))
  editRow({ referenceBindings: { image_ref: [{ url: first.url }, { url: second.url }, { url: hand.url }] } })
  expect(readReferenceList(node('video').meta)).toEqual([first.url, second.url, hand.url])
  reorderArray(referenceContext(), 'referenceImageUrls', 2, 0)
  removeFromArray(referenceContext(), 'referenceImageUrls', 1)
  const refs = [hand.url, second.url]
  expect(readReferenceList(node('video').meta)).toEqual(refs)
  editRow({ durationSec: 8 })
  expect(readReferenceList(node('video').meta)).toEqual(refs)
  const durable = structuredClone(plan())
  const saved = structuredClone({ nodes: canvas().nodes, edges: canvas().edges, groups: canvas().groups })
  workbench().hydrateStoryboardDesigns({ doc: [{ ...workbench().storyboardDesignsByDocumentId.doc[0], plan: durable }] })
  canvas().restoreSnapshot(saved)
  await syncShotNodeWithRow(rowContext(), plan().shots[0], node('video'), 'shot', actualMode())
  const outgoing = () => buildCatalogTaskRequest(node('video'), { references: resolveGenerationReferences(node('video'), canvas()) }).request
  expect(outgoing().extras?.referenceImages).toEqual(refs)
  expect((await rowQuote())?.extras).toEqual(outgoing().extras)
  editRow({ referenceBindings: { image_ref: [{ url: first.url }] } })
  expect(outgoing().extras?.referenceImages).toEqual([first.url])
  expect((await rowQuote())?.extras).toEqual(outgoing().extras)
})

it('legacy uploaded thumbnails still upgrade to their source images when the row is dispatched', async () => {
  const thumbnailUrl = 'nomi-local://asset/p/assets/generated/.preview/first.png'
  workbench().editStoryboardPlan({ documentId: 'doc', designId: 'design' }, current => ({
    ...current, shots: [{ ...current.shots[0], referenceBindings: { image_ref: [{ url: thumbnailUrl }] } }],
  }))
  canvas().restoreSnapshot({ nodes: [{ ...anchor, result: { ...first, thumbnailUrl } }, anchor2, node('video')], edges: [], groups: [] })
  expect(readReferenceList(node('video').meta)).toEqual([thumbnailUrl])
  await syncShotNodeWithRow(rowContext(), plan().shots[0], node('video'), 'shot', actualMode())
  expect(readReferenceList(node('video').meta)).toEqual([first.url])
  const outgoing = buildCatalogTaskRequest(node('video'), { references: resolveGenerationReferences(node('video'), canvas()) }).request
  expect(outgoing.extras?.referenceImages).toEqual([first.url])
  expect((await rowQuote())?.extras).toEqual(outgoing.extras)
})

it('batch pricing adds pending portraits to the actual edited image list without writing pending URLs into the card', async () => {
  seedModelCatalogForTests({
    ok: true, counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 0 }, byKind: [], issues: [],
  }, [
    { kind: 'video', requiredMode: 'any-published', options: [{ value: 'doubao-seedance-2.0', label: 'Seedance 2.0', vendor: 'apimart', kind: 'video', meta: { archetypeId: 'seedance-2-apimart' } }] },
    { kind: 'image', requiredMode: 'any-published', options: [] },
  ])
  canvas().addNodeResult('b', second)
  await Promise.resolve()
  expect(addAssetUrlToNode('video', 'image', hand.url, access(), canvas()).status).toBe('added')
  reorderArray(referenceContext(), 'referenceImageUrls', 1, 0)
  expect(readReferenceList(node('video').meta)).toEqual([hand.url, second.url])
  const context = rowContext()
  const preview = await storyboardBatchDrafts(context, { anchors: [], rows: [{ shot: context.plan.shots[0] }] })
  const quote = preview.get('shot:shot-1')?.at(-1)?.price.request?.request
  expect(quote?.extras?.referenceImages).toEqual([hand.url, awaitedMediaToken('a', 'image'), second.url])
  expect(readReferenceList(node('video').meta)).toEqual([hand.url, second.url])
  canvas().addNodeResult('a', first)
  await Promise.resolve()
  await syncShotNodeWithRow(rowContext(), plan().shots[0], node('video'), 'shot', actualMode())
  const outgoing = buildCatalogTaskRequest(node('video'), { references: resolveGenerationReferences(node('video'), canvas()) }).request
  expect(outgoing.extras?.referenceImages).toEqual([hand.url, first.url, second.url])
  expect((await rowQuote())?.extras).toEqual(outgoing.extras)
})
