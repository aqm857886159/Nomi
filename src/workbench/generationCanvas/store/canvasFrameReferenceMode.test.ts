import { describe, expect, it } from 'vitest'
import { throughDisk } from './testSupport/canvasEventDisk'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { buildModeMenu } from '../nodes/controls/modeMenuModel'
import { archetypeModeChoices } from '../nodes/controls/channelModeReach'
import { frameReferenceMode } from '../nodes/controls/frameReferenceMode'
import { firstFrameTaggedSlot, resolveReferenceSlots } from '../runner/referenceSlots'
import { createMentionSearch, createMentionSelect } from '../nodes/useNodeMentionSource'
import { encodeMention } from '../../assets/promptMentions'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import { collectModeInputs } from '../nodes/controls/archetypeMeta'
import { taskTemplateParams } from '../../../../electron/catalog/taskParams'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import { compileProfileOperationSync, profileBodySnapshot } from '../../../../electron/catalog/profileHttpRequest'
import { renderFinalPriceRequest, selectPriceRequest } from '../../../../electron/ai/onboarding/vendorPriceRequest'
import i18n from '../../../i18n'
import { effectiveArchetypeMode } from '../nodes/controls/archetypeMeta'
import { currentReferenceMedia } from '../nodes/mentionCandidates'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'

const store = () => useGenerationCanvasStore.getState()
const target = () => store().nodes.find(node => node.id === 'shot')!
const frame = (id: string): GenerationCanvasNode => ({
  id, kind: 'image', title: id, prompt: '', position: { x: 0, y: 0 },
  result: { id, type: 'image', url: `nomi-local://${id}.png`, createdAt: 1 },
})
function open(frames: readonly GenerationCanvasEdge[], modeId = 'firstlast') {
  const shot: GenerationCanvasNode = { id: 'shot', kind: 'video', title: 'Shot', prompt: '', position: { x: 0, y: 0 },
    meta: { modelKey: 'bytedance/seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId } } }
  store().restoreSnapshot({ nodes: [shot, frame('a'), frame('b'), frame('c')], edges: frames, groups: [] })
}
const edges: GenerationCanvasEdge[] = [
  { id: 'end', source: 'b', target: 'shot', mode: 'last_frame', order: 2 },
  { id: 'start', source: 'a', target: 'shot', mode: 'first_frame', order: 5 },
]
const legacyReferences: GenerationCanvasEdge[] = [
  { id: 'second', source: 'b', target: 'shot', mode: 'character_ref', order: 5 },
  { id: 'first', source: 'a', target: 'shot', mode: 'character_ref', order: 2 },
]
function choose(modeId: string) {
  const node = target()
  return store().selectVideoGenerationMode(node.id, archetypeForNode(node)!, modeId, null)
}
function mode() {
  return effectiveArchetypeMode(archetypeForNode(target())!, target(), store()).mode.id
}
function modeRow(id: string) {
  const node = target()
  const archetype = archetypeForNode(node)!
  return buildModeMenu({ nodeKind: 'video', archetype, visible: archetypeModeChoices(archetype),
    ...collectModeInputs(node, store()), resolvedModeId: mode(), transition: option => frameReferenceMode(node, archetype, option, store()) })
    ?.rows.find(row => row.id === id)
}
describe('explicit reference to first and last frame mode switch', () => {
  it('assigns two legacy image wires to frames in visible order after the user selects the mode', () => {
    open(legacyReferences, 'omni')
    store().updateNode('shot', { prompt: 'Animate the shot.' })
    const a = 'nomi-local://a.png', b = 'nomi-local://b.png'
    const base = store().readDocumentSnapshot()
    expect(mode()).toBe('omni')
    expect(currentReferenceMedia(target(), store().nodes, store().edges).map(item => item.url)).toEqual([a, b])
    expect(resolveGenerationReferences(target(), store()).lastFrameUrl).toBeFalsy()
    expect.soft(modeRow('firstlast')?.disabled).toBe(false)
    expect(store().readDocumentSnapshot()).toEqual(base)

    const events: CanvasShadowEvent[] = []
    setCanvasEventSinkForTests(batch => events.push(...batch))
    try {
      expect(choose('firstlast')).toBe(true)
    } finally {
      setCanvasEventSinkForTests(null)
    }
    const assertFrames = () => {
      expect(mode()).toBe('firstlast')
      expect(store().edges.map(edge => [edge.source, edge.mode])).toEqual([['b', 'last_frame'], ['a', 'first_frame']])
      expect(resolveGenerationReferences(target(), store())).toMatchObject({ firstFrameUrl: a, lastFrameUrl: b })
    }
    assertFrames()
    const { vendor, request } = buildCatalogTaskRequest(target(), { references: resolveGenerationReferences(target(), store()) })
    const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, 'seed').state
    // 这个渠道没有入仓价目，直接核发送时编译的模板，不经报价快照。
    const selection = selectPriceRequest({ vendorKey: vendor, request }, catalog)
    expect(selection?.filled).toBe(true)
    const body = profileBodySnapshot(compileProfileOperationSync(selection!).body)
    expect(body).toMatchObject({ input: { first_frame_url: a, last_frame_url: b } })
    expect(body).not.toHaveProperty('input.reference_image_urls')
    store().undo()
    expect(store().readDocumentSnapshot()).toEqual(base)
    store().redo()
    assertFrames()
    const saved = JSON.parse(JSON.stringify(store().readDocumentSnapshot()))
    store().restoreSnapshot(saved)
    assertFrames()
    store().restoreSnapshot(base)
    store().applyEventTail(throughDisk(events))
    assertFrames()
  })

  it.each([
    { prompt: 'Use ' + encodeMention('nomi-local://b.png') },
    { source: { kind: 'character' } },
    { source: { kind: 'scene' } },
    { source: { meta: { anchorKind: 'prop' } } },
    { source: { meta: { referenceSheet: true } } },
  ] satisfies { prompt?: string; source?: Partial<GenerationCanvasNode> }[])('keeps protected references in place (%j)', ({ prompt, source }) => {
    open(legacyReferences, 'omni')
    if (prompt) store().updateNode('shot', { prompt })
    if (source) store().updateNode('b', source)
    const base = store().readDocumentSnapshot()
    expect(modeRow('firstlast')?.disabled).toBe(true)
    expect(choose('firstlast')).toBe(false)
    expect(store().readDocumentSnapshot()).toEqual(base)
  })
})

describe('explicit frame to reference mode switch', () => {
  it('keeps a mentioned source video once when switching from edit to extend, but never turns an image mention into a frame', () => {
    const clip = 'nomi-local://asset/project/source.mp4'
    const photo = 'nomi-local://asset/project/end.png'
    const prompt = 'Continue ' + encodeMention(clip)
    const shot: GenerationCanvasNode = {
      id: 'shot', kind: 'video', title: 'Shot', prompt, position: { x: 0, y: 0 },
      meta: {
        modelKey: 'kling-v4', modelVendor: 'apimart', vendor: 'apimart', referenceVideoUrls: [clip],
        archetype: { id: 'kling-v4', modeId: 'edit', modeChosenBy: 'human' },
      },
    }
    store().restoreSnapshot({ nodes: [shot], edges: [], groups: [] })
    const node = target()
    const archetype = archetypeForNode(node)!
    expect(mode()).toBe('edit')
    const menu = buildModeMenu({ nodeKind: 'video', archetype, visible: archetypeModeChoices(archetype),
      ...collectModeInputs(node, store()), resolvedModeId: mode(), transition: option => frameReferenceMode(node, archetype, option, store()) })
    expect(menu?.rows.find(row => row.id === 'i2v')?.disabled).toBe(true)
    expect(menu?.rows.find(row => row.id === 'extend')?.disabled).toBe(false)
    expect(choose('extend')).toBe(true)
    expect(mode()).toBe('extend')
    expect(target().prompt).toBe(prompt)
    const { vendor, request } = buildCatalogTaskRequest(target(), { references: resolveGenerationReferences(target(), store()) })
    const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, 'seed').state
    const final = renderFinalPriceRequest({ vendorKey: vendor, request }, catalog)
    expect(final).toMatchObject({ body: { prompt: 'Continue @video1', omni_reference_task_type: 'extend', video_urls: [clip] } })
    expect(final).not.toHaveProperty('body.image_urls')
    expect(final).not.toHaveProperty('body.last_frame_image')

    expect(choose('edit')).toBe(true)
    store().updateNode('shot', { prompt: prompt + ' ' + encodeMention(photo), meta: { ...target().meta, referenceImageUrls: [photo] } })
    const original = store().readDocumentSnapshot()
    expect(choose('extend')).toBe(false)
    expect(store().readDocumentSnapshot()).toEqual(original)
  })

  it('Muse keeps a numbered mention in the reference list when switching to first_last', () => {
    const a = 'nomi-local://a.png', b = 'nomi-local://b.png', c = 'nomi-local://c.png'
    const modelKey = 'muse-video-ext'
    const shot: GenerationCanvasNode = {
      id: 'shot', kind: 'video', title: 'Shot', position: { x: 0, y: 0 }, prompt: 'Follow ' + encodeMention(a),
      meta: {
        modelKey, modelVendor: 'apimart', vendor: 'apimart', referenceImageUrls: [a, b, c],
        archetype: { id: modelKey, modeId: 'reference', modeChosenBy: 'human' },
      },
    }
    store().restoreSnapshot({ nodes: [shot], edges: [], groups: [] })
    const request = () => buildCatalogTaskRequest(target(), { references: resolveGenerationReferences(target(), store()) }).request
    expect(mode()).toBe('reference')
    expect(request().prompt).toBe('Follow @image1')
    expect(modeRow('first_last')?.disabled).toBe(false)
    expect(choose('first_last')).toBe(true)
    expect(mode()).toBe('first_last')
    const withFirstImageMention = request()
    expect(withFirstImageMention.prompt).toBe('Follow @image1')
    expect(taskTemplateParams(withFirstImageMention)).toMatchObject({ first_frame_image: b, last_frame_image: c, image_urls: [a] })

    expect(choose('reference')).toBe(true)
    store().updateNode('shot', { prompt: 'Follow ' + encodeMention(c) })
    expect(request().prompt).toBe('Follow @image3')
    expect(choose('first_last')).toBe(true)
    expect(mode()).toBe('first_last')
    const after = request()
    expect(after.prompt).toBe('Follow @image1')
    expect(taskTemplateParams(after)).toMatchObject({ first_frame_image: a, last_frame_image: b, image_urls: [c] })
  })

  it('menu → convert → undo/redo → mention → serialize → reopen, with last frame connected first', () => {
    open(edges)
    expect(mode()).toBe('firstlast')
    const node = target()
    const archetype = archetypeForNode(node)!
    const menu = buildModeMenu({ nodeKind: 'video', archetype, visible: archetypeModeChoices(archetype),
      ...collectModeInputs(node, store()), resolvedModeId: mode(), transition: option => frameReferenceMode(node, archetype, option, store()) })
    expect(menu?.rows.find(row => row.id === 'omni')?.disabled).toBe(false)
    const base = JSON.parse(JSON.stringify(store().readDocumentSnapshot()))
    const events: CanvasShadowEvent[] = []
    setCanvasEventSinkForTests(batch => events.push(...batch))
    try {
      expect(choose('omni')).toBe(true)
    } finally {
      setCanvasEventSinkForTests(null)
    }
    const a = 'nomi-local://a.png', b = 'nomi-local://b.png'
    const assertConverted = () => {
      expect(mode()).toBe('omni')
      const slots = resolveReferenceSlots(target(), store().nodes, store().edges)
      expect(firstFrameTaggedSlot(slots)).toBeNull()
      expect(currentReferenceMedia(target(), store().nodes, store().edges).map(item => item.url)).toEqual([a, b])
      expect(store().edges.map(edge => [edge.source, edge.mode])).toEqual([['b', 'reference'], ['a', 'reference']])
    }
    assertConverted()
    store().undo()
    expect(mode()).toBe('firstlast')
    expect(store().edges).toEqual(base.edges)
    store().redo()
    assertConverted()

    const access = { latestNode: () => target(), updateNode: store().updateNode, connectNodes: store().connectNodes }
    const t = i18n.t.bind(i18n)
    const candidates = createMentionSearch({ node: target(), access, libraryAssets: [], t })('')
    const second = candidates.find(item => item.url === b && item.group === 'current')!
    const select = createMentionSelect({ nodeId: node.id, access, t, libraryAssets: [], reportFeedback: () => {}, issueProject: () => undefined })
    expect(select(second)).toBe(2)
    expect(store().edges).toHaveLength(2)
    store().updateNode(node.id, { prompt: 'Use ' + encodeMention(second.url) })
    const assertRequest = () => {
      const references = resolveGenerationReferences(target(), store())
      const { request } = buildCatalogTaskRequest(target(), { references })
      const params = taskTemplateParams(request)
      expect(request.prompt).toContain('@image2')
      expect(Object.values(params)).toContainEqual([a, b])
    }
    assertRequest()
    // A frame-only mode cannot serialize a reference mention. Cancelling the menu keeps the edit.
    expect(choose('firstlast')).toBe(false)
    assertConverted()
    const saved = JSON.parse(JSON.stringify(store().readDocumentSnapshot()))
    store().restoreSnapshot(saved)
    assertConverted()
    assertRequest()
    store().restoreSnapshot(base)
    store().applyEventTail(throughDisk(events))
    assertConverted()
  })

  it('preserves upload and wire ordering when mixed input slots are representable', () => {
    for (const [wireRole, canConvert] of [['first_frame', true], ['last_frame', false]] as const) {
      open([{ id: 'wire', target: 'shot', source: 'b', mode: wireRole }])
      store().updateNode('shot', { meta: { ...target().meta, referenceImageUrls: ['nomi-local://upload.png'] } })
      const original = store().readDocumentSnapshot()
      expect(choose('omni')).toBe(canConvert)
      if (canConvert) expect(currentReferenceMedia(target(), store().nodes, store().edges).map(item => item.url)).toEqual(['nomi-local://b.png', 'nomi-local://upload.png'])
      else expect(store().readDocumentSnapshot()).toEqual(original)
    }
  })

  it('keeps duplicate roles and relay video frames intact if conversion would change what gets sent', () => {
    open(edges.map(edge => ({ ...edge, source: 'a' })))
    const before = store().readDocumentSnapshot()
    expect(choose('omni')).toBe(false)
    expect(store().readDocumentSnapshot()).toEqual(before)
    open(edges)
    store().updateNode('a', { kind: 'video', result: { id: 'clip', type: 'video', url: 'nomi-local://clip.mp4', createdAt: 1 } })
    expect(choose('omni')).toBe(false)
    expect(store().edges.map(edge => edge.mode)).toEqual(['last_frame', 'first_frame'])
  })
})
