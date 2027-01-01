// @ 的落槽规则（resolveMentionReference）：@ 只有「参考」一种意思，永远不建首帧 / 尾帧边。
// 模式 id 从内置档案里现找（有首帧、无参考视频的「图生视频」类 / 有参考视频的「全能参考」类），不写死字符串。
import { describe, expect, it } from 'vitest'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { resolveMentionReference } from './canvasReferenceConnection'
import { effectiveArchetypeModeWithInputs } from '../nodes/controls/archetypeMeta'
import { EDGE_MODE_SLOTS } from '../../../../electron/shared/canvas/edgeAdmission'
import type { GenerationCanvasEdge, GenerationCanvasNode } from './generationCanvasTypes'

function videoNode(id: string, modeId = ''): GenerationCanvasNode {
  return {
    id, kind: 'video', title: id, prompt: '', position: { x: 0, y: 0 }, size: { width: 100, height: 100 },
    meta: { archetype: { id: 'seedance-2', modeId } },
  } as GenerationCanvasNode
}
function sourceWithResult(id: string, kind: 'video' | 'image'): GenerationCanvasNode {
  return {
    id, kind, title: id, prompt: '', position: { x: 0, y: 0 }, size: { width: 100, height: 100 },
    result: { id: `r-${id}`, type: kind, url: `nomi-local://asset/p/${id}.${kind === 'video' ? 'mp4' : 'png'}`, createdAt: 0 },
  } as GenerationCanvasNode
}
const archetype = archetypeForNode(videoNode('probe'))!
const frameOnlyMode = archetype.modes.find((mode) =>
  mode.slots.some((slot) => slot.kind === 'first_frame') && !mode.slots.some((slot) => slot.kind === 'video_ref'))!
const videoRefMode = archetype.modes.find((mode) => mode.slots.some((slot) => slot.kind === 'video_ref'))!

describe('resolveMentionReference', () => {
  it('the archetype under test has both a frame-only mode and a video-reference mode', () => {
    expect(frameOnlyMode).toBeTruthy()
    expect(videoRefMode).toBeTruthy()
  })

  it('@ a video with a frame-only preference builds a reference edge (never a frame edge); the mode it sends as takes the video', () => {
    const target = videoNode('t', frameOnlyMode.id)
    const route = resolveMentionReference(target, [target], [], 'video')
    expect(route).toEqual({ ok: true, edgeMode: 'reference' })
    // 连线不写方式：放了这段视频之后按什么发由 owner 现算，现算出的方式收得下参考视频。
    const sent = effectiveArchetypeModeWithInputs(archetype, target, { nodes: [target], edges: [] }, [{ slots: EDGE_MODE_SLOTS.reference, asset: 'video' }])
    expect(sent.mode.slots.some((slot) => slot.kind === 'video_ref')).toBe(true)
  })

  it('does not switch modes when the node already has first / last frame inputs', () => {
    const target = videoNode('t', frameOnlyMode.id)
    const frame = sourceWithResult('f', 'image')
    const edges = [{ id: 'e1', source: 'f', target: 't', mode: 'first_frame' }] as GenerationCanvasEdge[]
    expect(resolveMentionReference(target, [target, frame], edges, 'video')).toEqual({ ok: false, reason: 'blocked_by_frame_edges' })
  })

  it.each(['video', 'audio'] as const)('@ %s in reference mode gets a plain reference edge', (mediaKind) => {
    const target = videoNode('t', videoRefMode.id)
    const route = resolveMentionReference(target, [target], [], mediaKind)
    expect(route).toEqual({ ok: true, edgeMode: 'reference' })
  })

  it('reports the limit instead of adding when the reference slot is full', () => {
    const target = videoNode('t', videoRefMode.id)
    const max = videoRefMode.slots.find((slot) => slot.kind === 'video_ref')?.max
    if (max === undefined) return
    const sources = Array.from({ length: max }, (_, index) => sourceWithResult(`v${index}`, 'video'))
    const edges = sources.map((source, index) => ({ id: `e${index}`, source: source.id, target: 't', mode: 'reference' })) as GenerationCanvasEdge[]
    expect(resolveMentionReference(target, [target, ...sources], edges, 'video')).toEqual({ ok: false, reason: 'full', max })
  })

  it('a node without a model archetype records an explicit image reference', () => {
    const target = { ...videoNode('t'), meta: {} } as GenerationCanvasNode
    expect(resolveMentionReference(target, [target], [], 'image')).toEqual({ ok: true, edgeMode: 'character_ref' })
  })

  it('an image model with an unnumbered reference slot also records an explicit image reference', () => {
    const target: GenerationCanvasNode = { ...videoNode('t'), kind: 'image', meta: { archetype: { id: 'nano-banana', modeId: 'edit' } } }
    expect(resolveMentionReference(target, [target], [], 'image')).toEqual({ ok: true, edgeMode: 'character_ref' })
  })
})
