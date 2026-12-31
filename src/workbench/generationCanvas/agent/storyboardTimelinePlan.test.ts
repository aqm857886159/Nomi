import { describe, expect, it } from 'vitest'
import { planActiveStoryboardTimeline, planStoryboardTimeline } from './storyboardTimelinePlan'
import type {
  GenerationCanvasEdge,
  GenerationCanvasNode,
  GenerationNodeKind,
  GenerationNodeResult,
} from '../model/generationCanvasTypes'

function node(
  id: string,
  kind: GenerationNodeKind,
  shotIndex: number | undefined,
  result?: Partial<GenerationNodeResult>,
  y = 0,
): GenerationCanvasNode {
  return {
    id,
    kind,
    title: id,
    position: { x: 0, y },
    categoryId: 'shots',
    ...(typeof shotIndex === 'number' ? { shotIndex } : {}),
    ...(result
      ? { result: { id: `${id}-r`, type: 'video', url: `file://${id}.mp4`, ...result } as GenerationNodeResult }
      : {}),
  }
}

function edge(source: string, target: string, mode?: GenerationCanvasEdge['mode']): GenerationCanvasEdge {
  return { id: `${source}-${target}`, source, target, ...(mode ? { mode } : {}) }
}

function fromDesign(nodeValue: GenerationCanvasNode, storyboardDesignId: string): GenerationCanvasNode {
  return { ...nodeValue, meta: { ...nodeValue.meta, storyboardDesignId } }
}

describe('planStoryboardTimeline', () => {
  it('orders generated videos by shotIndex regardless of array order', () => {
    const nodes = [
      node('v3', 'video', 3, { type: 'video' }),
      node('v1', 'video', 1, { type: 'video' }),
      node('v2', 'video', 2, { type: 'video' }),
    ]
    const { units, skipped } = planStoryboardTimeline(nodes, [], [])
    expect(units.map((u) => u.nodeId)).toEqual(['v1', 'v2', 'v3'])
    expect(units.every((u) => u.role === 'video')).toBe(true)
    expect(skipped).toEqual([])
  })

  it('falls back to the keyframe image as a placeholder when the video is not generated', () => {
    const nodes = [
      node('kf1', 'image', 1, { type: 'image', url: 'file://kf1.png' }),
      node('v1', 'video', 2, undefined), // not generated
    ]
    const edges = [edge('kf1', 'v1', 'first_frame')]
    const { units, skipped } = planStoryboardTimeline(nodes, edges, [])
    // placeholder takes the video's script slot; keyframe is not double-placed as a still
    expect(units).toEqual([{ nodeId: 'kf1', role: 'placeholder' }])
    expect(skipped).toEqual([])
  })

  it('视频节点自己有一张图、还没有视频：用自己的图占位，不去借上游关键帧', () => {
    const nodes = [
      node('kf1', 'image', undefined, { type: 'image', url: 'file://kf1.png' }),
      node('v1', 'video', 2, { type: 'image', url: 'file://v1.png' }),
    ]
    const { units, skipped } = planStoryboardTimeline(nodes, [edge('kf1', 'v1', 'first_frame')], [])
    expect(units).toEqual([{ nodeId: 'v1', role: 'placeholder' }])
    expect(skipped).toEqual([])
  })

  it('dedups: a keyframe feeding a generated video is not placed independently', () => {
    const nodes = [
      node('kf1', 'image', 1, { type: 'image', url: 'file://kf1.png' }),
      node('v1', 'video', 2, { type: 'video' }),
    ]
    const edges = [edge('kf1', 'v1', 'first_frame')]
    const { units } = planStoryboardTimeline(nodes, edges, [])
    expect(units).toEqual([{ nodeId: 'v1', role: 'video' }])
  })

  it('skips a shot whose video and keyframe are both ungenerated, reporting the video', () => {
    const nodes = [
      node('kf1', 'image', 1, undefined),
      node('v1', 'video', 2, undefined),
    ]
    const edges = [edge('kf1', 'v1', 'first_frame')]
    const { units, skipped } = planStoryboardTimeline(nodes, edges, [])
    expect(units).toEqual([])
    expect(skipped.map((s) => s.nodeId)).toEqual(['v1'])
  })

  it('arranges a pure-image storyboard (no video nodes) by shotIndex', () => {
    const nodes = [
      node('img2', 'image', 2, { type: 'image', url: 'file://2.png' }),
      node('img1', 'image', 1, { type: 'image', url: 'file://1.png' }),
    ]
    const { units } = planStoryboardTimeline(nodes, [], [])
    expect(units.map((u) => u.nodeId)).toEqual(['img1', 'img2'])
    expect(units.every((u) => u.role === 'still')).toBe(true)
  })

  it('honors a scope subset and ignores non-shot nodes', () => {
    const nodes = [
      node('v1', 'video', 1, { type: 'video' }),
      node('v2', 'video', 2, { type: 'video' }),
      { ...node('t1', 'text', undefined), categoryId: 'shots' } as GenerationCanvasNode,
    ]
    const { units } = planStoryboardTimeline(nodes, [], [], { nodeIds: ['v2'] })
    expect(units.map((u) => u.nodeId)).toEqual(['v2'])
  })

  it('fails closed when multiple storyboard designs exist without an exact scope', () => {
    const nodes = [
      fromDesign(node('a-1', 'video', 1, { type: 'video' }), 'design-a'),
      fromDesign(node('b-1', 'video', 1, { type: 'video' }), 'design-b'),
    ]

    expect(planStoryboardTimeline(nodes, [], [])).toEqual({
      units: [],
      skipped: [],
      scopeError: 'ambiguous_storyboard_scope',
    })
  })

  it('uses the active storyboard design and never mixes equal shot numbers from another design', () => {
    const nodes = [
      fromDesign(node('a-2', 'video', 2, { type: 'video' }), 'design-a'),
      fromDesign(node('b-1', 'video', 1, { type: 'video' }), 'design-b'),
      fromDesign(node('a-1', 'video', 1, { type: 'video' }), 'design-a'),
    ]

    const plan = planActiveStoryboardTimeline(nodes, [], [], 'design-a')
    expect(plan.scopeError).toBeUndefined()
    expect(plan.units.map((unit) => unit.nodeId)).toEqual(['a-1', 'a-2'])
  })

  it('rejects an explicit Agent node subset that crosses storyboard designs', () => {
    const nodes = [
      fromDesign(node('a-1', 'video', 1, { type: 'video' }), 'design-a'),
      fromDesign(node('b-1', 'video', 1, { type: 'video' }), 'design-b'),
    ]

    expect(planStoryboardTimeline(nodes, [], [], { nodeIds: ['a-1', 'b-1'] }).scopeError)
      .toBe('mixed_storyboard_scope')
  })

  it('mixes generated videos and placeholders in one ordered sequence', () => {
    const nodes = [
      node('kf1', 'image', 1, { type: 'image', url: 'file://kf1.png' }),
      node('v1', 'video', 2, { type: 'video' }),
      node('kf2', 'image', 3, { type: 'image', url: 'file://kf2.png' }),
      node('v2', 'video', 4, undefined), // not generated -> kf2 placeholder
    ]
    const edges = [edge('kf1', 'v1', 'first_frame'), edge('kf2', 'v2', 'first_frame')]
    const { units } = planStoryboardTimeline(nodes, edges, [])
    expect(units).toEqual([
      { nodeId: 'v1', role: 'video' },
      { nodeId: 'kf2', role: 'placeholder' },
    ])
  })

  it('copy-to-备选: excludes copied shot on custom page so 「分镜」 stays 3 shots (not 4)', () => {
    const nodes = [
      node('s1', 'video', 1, { type: 'video' }),
      node('s2', 'video', 2, { type: 'video' }),
      node('s3', 'video', 3, { type: 'video' }),
      { ...node('s1-alt', 'video', 4, { type: 'video' }), categoryId: 'cat-6', derivedFrom: 's1' },
    ]
    expect(planActiveStoryboardTimeline(nodes, [], [], null, 'shots').units.map((u) => u.nodeId)).toEqual(['s1', 's2', 's3'])
    expect(planStoryboardTimeline(nodes, [], []).units.map((u) => u.nodeId)).toEqual(['s1', 's2', 's3'])
    for (const nonShotPage of ['cast', 'scene', 'prop', 'audio']) {
      expect(planActiveStoryboardTimeline(nodes, [], [], null, nonShotPage).units.map((u) => u.nodeId)).toEqual(['s1', 's2', 's3'])
    }
  })

  it('multi-episode: scopes to the active custom page and returns only 「第二集」 2 shots', () => {
    const nodes = [
      node('ep1-1', 'video', 1, { type: 'video' }),
      node('ep1-2', 'video', 2, { type: 'video' }),
      node('ep1-3', 'video', 3, { type: 'video' }),
      { ...node('ep2-1', 'video', 4, { type: 'video' }), categoryId: 'cat-6' },
      { ...node('ep2-2', 'video', 5, { type: 'video' }), categoryId: 'cat-6' },
    ]
    expect(planActiveStoryboardTimeline(nodes, [], [], null, 'cat-6').units.map((u) => u.nodeId)).toEqual(['ep2-1', 'ep2-2'])
    expect(planStoryboardTimeline(nodes, [], [], { nodeIds: ['ep1-1', 'ep2-1'] }).units.map((u) => u.nodeId)).toEqual(['ep1-1', 'ep2-1'])
  })

  it('single-page legacy project unchanged (shots and omitted categoryId)', () => {
    const { categoryId: _omitted, ...legacyWithoutCategory } = node('s2', 'video', 2, { type: 'video' })
    const nodes: GenerationCanvasNode[] = [
      node('s1', 'video', 1, { type: 'video' }),
      legacyWithoutCategory,
      node('s3', 'image', 3, { type: 'image', url: 'file://s3.png' }),
      { ...node('char-1', 'image', undefined, { type: 'image', url: 'file://char.png' }), categoryId: 'cast' },
    ]
    expect(planStoryboardTimeline(nodes, [], []).units.map((u) => u.nodeId)).toEqual(['s1', 's2', 's3'])
    expect(planActiveStoryboardTimeline(nodes, [], [], null, 'shots').units.map((u) => u.nodeId)).toEqual(['s1', 's2', 's3'])
    expect(planActiveStoryboardTimeline(nodes, [], [], null, 'cast').units.map((u) => u.nodeId)).toEqual(['s1', 's2', 's3'])
  })
})
