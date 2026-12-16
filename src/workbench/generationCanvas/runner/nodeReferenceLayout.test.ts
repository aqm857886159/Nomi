import { expect, it } from 'vitest'
import { admitNewEdges, archetypeForMeta } from '../../../../electron/shared/canvas/edgeAdmission'
import { validateModeConstraints } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { connectionCreateVerdictsForTarget } from '../agent/referenceEdgeCapability'
import { isComfyuiDeclaredOnlyMeta, isComfyuiVendorKey } from '../model/comfyuiVendor'
import { resolveCanvasReferenceConnection } from '../model/canvasReferenceConnection'
import { createGenerationNode } from '../model/graphOps'
import { addableReferenceKinds } from '../model/nodeAssetDrop'
import { projectParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { effectiveArchetypeMode } from '../nodes/controls/archetypeMeta'
import { resolveReferenceRowSlots } from '../nodes/controls/referenceRowSlots'
import { removeFromArray } from '../nodes/controls/referenceWrites'
import { addAssetUrlToNode } from '../nodes/nodeAssetWrite'
import { pickCanvasInputFor } from '../quickActions/nodeInputActions'
import { canvasPickNodeState, pickCanvasNode } from '../store/canvasPickMode'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { buildCatalogTaskRequest } from './catalogTaskActions'
import { resolveTaskArchetype } from './catalogTaskResolve'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { canRunGenerationNode } from './generationRunController'
import { nodeReferenceArm } from './nodeReferenceLayout'
import { canFitReferenceEdge, resolveReferencePlacement } from './referenceSlots'

const vendor = 'comfyui-local-studio'
const images = { kind: 'image_ref', label: 'Images', min: 3, max: 3, inputKey: 'referenceImages', asArray: true }
const videos = { kind: 'video_ref', label: 'Videos', min: 1, max: 1, inputKey: 'referenceVideoUrls', asArray: true }
const mode = {
  id: 'i2v', intent: 'single', vendorTerm: 'Workflow', hint: '', promptRequired: false,
  transportTaskKind: 'image_to_video', params: [], slots: [images, videos],
}
const contract = { version: 1, kind: 'video', defaultModeId: mode.id, transportTaskKind: mode.transportTaskKind, modes: [mode] }
const catalog = { customCapabilityContract: contract, parameters: [] }
const target = () => ({
  ...createGenerationNode({ id: 'target', kind: 'video' }),
  meta: projectParameterReferenceSlots({ modelVendor: vendor, modelKey: 'workflow', customCapabilityContract: contract }, catalog),
})
function media(id: string, kind: 'image' | 'video') {
  const url = `https://media.test/${id}.${kind === 'image' ? 'png' : 'mp4'}`
  return { ...createGenerationNode({ id, kind }), result: { id, type: kind, url, createdAt: 1 } }
}

it('uses the most complete partial mode without making an incomplete request sendable', () => {
  const node = target()
  const mixed = { ...mode, id: 'mixed', slots: [images, { ...videos, min: 2, max: 2 }] }
  node.meta = {
    ...node.meta, modelVendor: 'custom-relay', referenceImageUrls: ['https://media.test/red.png'],
    referenceVideoUrls: ['https://media.test/movie.mp4'],
    customCapabilityContract: { ...contract, modes: [
      { ...mode, slots: [images] }, { ...mode, id: 'upscale' }, mixed,
    ] },
  }
  const archetype = resolveTaskArchetype(node.meta)!
  expect(effectiveArchetypeMode(archetype, node, { nodes: [node], edges: [] }))
    .toMatchObject({ mode: { id: 'mixed' }, status: 'needsInput', taken: 2 })
})

it('fills a three-image workflow without a video slot, keeping old snapshots parked until re-picked', () => {
  const node = target()
  const urls = ['red', 'green', 'blue'].map(id => media(id, 'image').result.url)
  node.meta = {
    ...node.meta, customCapabilityContract: { ...contract, modes: [{ ...mode, slots: [images] }] },
    referenceImages: urls,
  }
  const store = useGenerationCanvasStore.getState
  store().restoreSnapshot({ nodes: [node], edges: [], groups: [] })
  const current = () => store().nodes[0]!
  const access = { latestNode: current, updateNode: store().updateNode }
  expect(resolveReferencePlacement(current(), store().nodes, []).parked).toEqual(urls)
  for (const url of urls) {
    expect(addableReferenceKinds(current(), store())).toEqual(['image'])
    expect(addAssetUrlToNode(node.id, 'image', url, access, store()).status).toBe('added')
  }
  expect(addableReferenceKinds(current(), store())).toEqual([])
  const references = resolveGenerationReferences(current(), store())
  expect(buildCatalogTaskRequest(current(), { references }).request.extras?.archetypeInput).toEqual({ referenceImages: urls })
})

it('counts two same-URL edges once but reserves separate pending inputs', () => {
  const dest = target()
  const red = media('red', 'image')
  const copy = { ...red, id: 'copy' }
  const blue = media('blue', 'image')
  const movie = media('movie', 'video')
  const sources = [red, copy, blue, movie]
  const edges = sources.map(source => ({ id: source.id, source: source.id, target: dest.id }))
  const nodes = [...sources, dest]
  expect(resolveReferencePlacement(dest, nodes, edges).slots.map(slot => slot.fills.length)).toEqual([2, 1])
  expect(resolveGenerationReferences(dest, { nodes, edges }).archetypeMode).toMatchObject({ status: 'needsInput', taken: 3 })
  expect(addableReferenceKinds(dest, { nodes, edges })).toEqual(['image'])
  const pending = nodes.map(node => node.id === copy.id ? { ...node, result: undefined } : node)
  expect(addableReferenceKinds(dest, { nodes: pending, edges })).toEqual([])
})

it('requires every declared item before running or validating a visible request', () => {
  const node = target()
  const workflow = resolveTaskArchetype(node.meta)!.modes[0]
  const referenceVideoUrls = [media('movie', 'video').result.url]
  const urls = ['red', 'green', 'blue'].map(id => media(id, 'image').result.url)
  for (let count = 0; count <= urls.length; count++) {
    const referenceImages = urls.slice(0, count)
    const dest = { ...node, meta: { ...node.meta, referenceImageUrls: referenceImages, referenceVideoUrls } }
    expect(canRunGenerationNode(dest, { nodes: [dest], edges: [] })).toBe(count === 3)
    expect(validateModeConstraints(workflow, { referenceImages, referenceVideoUrls }))
      .toEqual(count === 3 ? null : { kind: 'slotMissing', slot: 'image_ref' })
  }
})

it('fills a promoted Comfy workflow incrementally through uploads and canvas picks, then sends the displayed order', () => {
  const dest = target()
  const red = media('red', 'image')
  const green = media('green', 'image')
  const blue = media('blue', 'image')
  const movie = media('movie', 'video')
  const extraImage = media('extra', 'image')
  const extraVideo = media('extra-video', 'video')
  const store = useGenerationCanvasStore.getState
  const latestNode = (id: string) => store().nodes.find(node => node.id === id)
  const current = () => latestNode(dest.id)!
  const access = { latestNode, updateNode: store().updateNode }
  const row = () => resolveReferenceRowSlots({
    node: current(), graph: store(), model: { meta: catalog, vendor }, isVideoLike: true,
    imageCatalogConfig: null, frameLabels: { first: 'First', last: 'Last' },
  })
  const add = (source: ReturnType<typeof media>) =>
    addAssetUrlToNode(dest.id, source.result.type, source.result.url, access, store()).status
  const checkCapacity = (source: ReturnType<typeof media>, expected: boolean) => {
    const { nodes, edges } = store()
    expect(addableReferenceKinds(current(), store()).includes(source.result.type)).toBe(expected)
    expect(canFitReferenceEdge(source, current(), nodes, edges, 'reference')).toBe(expected)
    expect(resolveCanvasReferenceConnection(source, current(), nodes, edges).ok).toBe(expected)
  }
  const pick = (source: ReturnType<typeof media>) => {
    checkCapacity(source, true)
    pickCanvasInputFor(dest.id)
    expect(canvasPickNodeState(source.id)).toBe(true)
    expect(pickCanvasNode(source.id)).toBe(true)
    expect(store().edges).toContainEqual(expect.objectContaining({ source: source.id, target: dest.id, mode: 'reference' }))
  }
  const remove = (metaKey: string, index: number) => removeFromArray({
    ...access, node: current(), archMode: row().mode, getImageUrlSlots: () => row().imageUrlSlots,
    getLatestMeta: () => current().meta ?? {}, storeConnectNodes: store().connectNodes,
    storeDisconnectEdge: store().disconnectEdge, updateMeta: patch => access.updateNode(dest.id, { meta: patch }),
    closeSlot: () => {}, feedback: key => { throw new Error(key) },
  }, metaKey, index)
  const placement = () => resolveReferencePlacement(current(), store().nodes, store().edges)
  const shown = () => placement().slots[0].fills.map(fill => fill.url)
  const reset = () => store().restoreSnapshot({ nodes: [dest, red, green, blue, movie, extraImage, extraVideo], edges: [], groups: [] })
  reset()
  expect(nodeReferenceArm(current().meta).kind).toBe('archetype')
  expect(row().mode?.slots.map(slot => slot.kind)).toEqual(['image_ref', 'video_ref'])
  expect(row().arraySlots).toMatchObject([
    { metaKey: 'referenceImageUrls', accept: 'image', min: 3, max: 3 },
    { metaKey: 'referenceVideoUrls', accept: 'video', min: 1, max: 1 },
  ])
  expect(row().imageUrlSlots).toEqual([])
  expect(addableReferenceKinds(current(), store())).toEqual(['image', 'video'])
  for (const [index, source] of [red, green, blue, movie].entries()) {
    checkCapacity(source, true)
    expect(add(source)).toBe('added')
    expect(resolveGenerationReferences(current(), store()).archetypeMode)
      .toMatchObject({ status: index === 3 ? 'ok' : 'needsInput', taken: index + 1 })
    expect(canRunGenerationNode(current(), store())).toBe(index === 3)
    if (index === 2) checkCapacity(extraImage, false)
  }
  expect(addableReferenceKinds(current(), store())).toEqual([])
  for (const extra of [extraImage, extraVideo]) {
    checkCapacity(extra, false)
    expect(add(extra)).toBe('full')
  }

  reset()
  pick(red)
  pick(green)
  pick(movie)
  checkCapacity(blue, true)
  expect(add(blue)).toBe('added')
  expect(shown()).toEqual([red.result.url, green.result.url, blue.result.url])
  checkCapacity(extraImage, false)
  checkCapacity(extraVideo, false)
  remove('referenceImageUrls', 1)
  expect(store().edges.map(edge => edge.source)).toEqual([red.id, movie.id])
  expect(add(red)).toBe('added')
  expect(shown()).toEqual([red.result.url, blue.result.url])
  expect(resolveGenerationReferences(current(), store()).archetypeMode).toMatchObject({ status: 'needsInput', taken: 3 })
  checkCapacity(green, true)
  remove('referenceImageUrls', 0)
  expect(shown()).toEqual([blue.result.url])
  expect(current().meta?.referenceImageUrls).toEqual([blue.result.url])
  pick(red)
  pick(green)
  remove('referenceVideoUrls', 0)
  checkCapacity(movie, true)
  expect(add(movie)).toBe('added')
  expect(addableReferenceKinds(current(), store())).toEqual([])
  const referenceImages = [red.result.url, green.result.url, blue.result.url]
  expect(shown()).toEqual(referenceImages)
  const references = resolveGenerationReferences(current(), store())
  expect(references.archetypeMode).toMatchObject({ status: 'ok', taken: 4 })
  expect(buildCatalogTaskRequest(current(), { references }).request.extras?.archetypeInput)
    .toEqual({ referenceImages, referenceVideoUrls: [movie.result.url] })
})

it('keeps a single Comfy parameter even when the model name and stale profile identify a built-in', () => {
  const source = media('red', 'image')
  const catalogMeta = { parameters: [{ key: 'portrait', label: 'Portrait', type: 'image-url', mediaKind: 'image' }] }
  const meta = projectParameterReferenceSlots({
    videoModel: 'seedance-2', videoModelVendor: vendor, archetype: { id: 'seedance-2' },
    referenceImageUrls: ['https://media.test/unused.png'],
  }, catalogMeta)
  const dest = { ...target(), meta }
  const nodes = [source, dest]
  expect(archetypeForMeta(meta)).toBeNull()
  expect(isComfyuiDeclaredOnlyMeta(meta)).toBe(true)
  expect(nodeReferenceArm(meta)).toEqual({ kind: 'declared-only' })
  expect(resolveTaskArchetype(meta)).toBeNull()
  for (const model of [{ vendor, meta: catalogMeta }, null]) {
    const row = resolveReferenceRowSlots({
      node: dest, graph: { nodes, edges: [] }, isVideoLike: true, model, imageCatalogConfig: null,
      frameLabels: { first: 'First', last: 'Last' },
    })
    expect(row).toMatchObject({ frameFallback: false, arraySlots: [], imageUrlSlots: [{ key: 'portrait' }] })
  }
  expect(resolveCanvasReferenceConnection(source, dest, nodes, [])).toMatchObject({ ok: true, targetParamKey: 'portrait' })
  const edges = [{ id: 'edge', source: source.id, target: dest.id, targetParamKey: 'portrait' }]
  expect(resolveReferencePlacement(dest, nodes, edges)).toMatchObject({ slots: [], unused: meta.referenceImageUrls })
  const references = resolveGenerationReferences(dest, { nodes, edges })
  expect(references.parameterReferenceUrls).toEqual({ portrait: source.result.url })
  expect(references.referenceImages).toEqual([])
  const { request } = buildCatalogTaskRequest(dest, { references })
  expect(request.extras?.portrait).toBe(source.result.url)
  expect(request.extras?.archetypeInput).toBeUndefined()
})

it('respects explicit catalog vendor overrides and only trusts valid capability contracts', () => {
  expect(isComfyuiVendorKey(' comfyui-local ')).toBe(true)
  expect(isComfyuiVendorKey(' comfyui-local-studio ')).toBe(true)
  expect(isComfyuiVendorKey('comfyui-locality')).toBe(false)
  expect(isComfyuiDeclaredOnlyMeta({ vendor }, null)).toBe(false)
  expect(isComfyuiDeclaredOnlyMeta({ customCapabilityContract: { version: 999 } }, vendor)).toBe(true)
  expect(isComfyuiDeclaredOnlyMeta(catalog, vendor)).toBe(false)
})

it('keeps an explicitly declared audio input on an image workflow through menu, direct connection and paste', () => {
  const audio = createGenerationNode({ id: 'sound', kind: 'audio' })
  const image = media('red', 'image')
  const dest = {
    ...createGenerationNode({ id: 'output', kind: 'image' }),
    meta: projectParameterReferenceSlots({ modelKey: 'waveform', modelVendor: vendor }, {
      parameters: [{ key: 'track', label: 'Track', type: 'image-url', mediaKind: 'audio' }],
    }),
  }
  const nodes = [audio, image, dest]
  expect(resolveCanvasReferenceConnection(audio, dest, nodes, [])).toMatchObject({ ok: true, targetParamKey: 'track' })
  expect(resolveCanvasReferenceConnection(image, dest, nodes, []).ok).toBe(false)
  const next = [audio, image].map(source => ({ id: source.id, source: source.id, target: dest.id, targetParamKey: 'track' }))
  expect(admitNewEdges({ nodes, known: new Set(), next }).edges).toEqual([next[0]])
  expect(connectionCreateVerdictsForTarget(dest, ['audio', 'image']).map(item => item.ok)).toEqual([true, false])
})
