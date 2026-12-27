import { describe, expect, it } from 'vitest'
import { arrangeStoryboardToTimeline, partitionUnitsByTimelinePresence, storyboardCaptionText } from './sendStoryboardToTimeline'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { workbenchStoreLifetime } from '../../workbenchStoreLifetime'
import { resetAdoptionRegistry } from '../../adoption/adoptionProposalRegistry'

it('uses the target aspect even when another board was edited last', async () => {
  workbenchStoreLifetime.releaseProject?.()
  resetAdoptionRegistry()
  const store = useWorkbenchStore.getState
  const source = { title: 'Target', aspectRatio: '16:9', anchors: [],
    shots: [{ index: 1, durationSec: 3, anchorIds: [], prompt: 'First' }] }
  const target = store().addStoryboardDesign({ initiator: 'user', source })!
  store().addStoryboardDesign({ initiator: 'user', source: { ...source, title: 'Other', aspectRatio: '9:16' } })
  expect(store().timeline.aspects).toEqual(['9:16'])
  useGenerationCanvasStore.setState({ edges: [], nodes: [{
    id: 'first', kind: 'image', shotIndex: 1, title: 'First', position: { x: 0, y: 0 },
    meta: { storyboardDesignId: target.id },
    result: { id: 'still', type: 'image', url: 'opening.png', createdAt: 1 },
  }] })
  const result = await arrangeStoryboardToTimeline({ storyboardDesignId: target.id })
  expect(result.placed).toBe(1)
  expect(store().timeline).toMatchObject({ aspects: ['16:9'], aspectAuthority: 'storyboard' })
  // 排镜头和换画幅是同一步：按一次 ⌘Z 一起退。
  store().undoTimeline()
  expect(store().timeline.tracks[0].clips).toHaveLength(0)
  expect(store().timeline.aspects).toEqual(['9:16'])
})

describe('片子跟着分镜换画幅', () => {
  const plan = (title: string, aspectRatio: string) => ({ title, aspectRatio, anchors: [],
    shots: [{ index: 1, durationSec: 3, anchorIds: [], prompt: 'First' }] })
  const twoBoards = () => {
    workbenchStoreLifetime.releaseProject?.()
    const store = useWorkbenchStore.getState
    const wide = store().addStoryboardDesign({ initiator: 'user', source: plan('横的', '16:9') })!
    store().addStoryboardDesign({ initiator: 'user', source: plan('竖的', '9:16') })
    expect(store().timeline.aspects).toEqual(['9:16'])
    return { store, wide }
  }

  it('在横的那份里改标题、加一镜，竖的片子不动，也不多一步撤销', () => {
    const { store, wide } = twoBoards()
    const before = store().timeline
    const renamed = { ...wide.plan, title: '横的，改了名' }
    store().setStoryboardPlan(renamed, undefined, wide.id)
    store().setStoryboardPlan({ ...renamed, shots: [...renamed.shots, { index: 2, durationSec: 3, anchorIds: [], prompt: 'Second' }] }, undefined, wide.id)
    expect(store().timeline).toBe(before)
    // 没多一步：退一次就退到竖的那份建起来之前。
    store().undoTimeline()
    expect(store().timeline.aspects).toEqual(['16:9'])
  })

  it('这份分镜自己换了画幅，片子跟着换；撤回以后回来改字，不会又被换过去', () => {
    const { store, wide } = twoBoards()
    const square = { ...wide.plan, aspectRatio: '1:1' }
    store().setStoryboardPlan(square, undefined, wide.id)
    expect(store().timeline.aspects).toEqual(['1:1'])
    store().undoTimeline()
    expect(store().timeline.aspects).toEqual(['9:16'])
    store().setStoryboardPlan({ ...square, title: '再改个字' }, undefined, wide.id)
    expect(store().timeline.aspects).toEqual(['9:16'])
  })
})

it('reports ok:false and leaves composition aspect untouched when batch adoption does not apply', async () => {
  workbenchStoreLifetime.releaseProject?.()
  resetAdoptionRegistry()
  const store = useWorkbenchStore.getState
  const source = { title: 'Target', aspectRatio: '16:9', anchors: [],
    shots: [{ index: 1, durationSec: 3, anchorIds: [], prompt: 'First' }] }
  const target = store().addStoryboardDesign({ initiator: 'user', source })!
  useGenerationCanvasStore.setState({ edges: [], nodes: [{
    id: 'first', kind: 'image', shotIndex: 1, title: 'First', position: { x: 0, y: 0 },
    meta: { storyboardDesignId: target.id },
    result: { id: 'still', type: 'image', url: 'opening.png', createdAt: 1 },
  }] })
  expect((await arrangeStoryboardToTimeline({ storyboardDesignId: target.id })).ok).toBe(true)
  store().undoTimeline()
  store().setCompositionAspect('9:16', 'storyboard')
  useGenerationCanvasStore.setState({ edges: [], nodes: [{
    id: 'first', kind: 'image', shotIndex: 1, title: 'First', position: { x: 0, y: 0 },
    meta: { storyboardDesignId: target.id },
    result: { id: 'still', type: 'image', url: 'opening-v2.png', createdAt: 2 },
  }] })
  const rejected = await arrangeStoryboardToTimeline({ storyboardDesignId: target.id })
  expect(rejected).toMatchObject({ ok: false, total: 1, placed: 0, sent: [], outcome: { status: 'needs_attention', reason: 'artifact_version_changed' } })
  expect(store().timeline.aspects).toEqual(['9:16'])
})

it('refuses shots that belong to two storyboards before touching the timeline', async () => {
  const shot = (id: string, storyboardDesignId: string) => ({ id, kind: 'video' as const, shotIndex: 1, title: id, position: { x: 0, y: 0 }, meta: { storyboardDesignId } })
  useGenerationCanvasStore.setState({ edges: [], nodes: [shot('a1', 'design-a'), shot('b1', 'design-b')] })
  const before = useWorkbenchStore.getState().timeline
  expect(await arrangeStoryboardToTimeline({ nodeIds: ['a1', 'b1'] })).toMatchObject({ ok: false, scopeError: 'mixed_storyboard_scope' })
  expect(useWorkbenchStore.getState().timeline).toBe(before)
})

// 「按顺序排好」的幂等地基（issue #5）：重复触发不应把已在时间轴上的节点再复制一份到末尾。
describe('partitionUnitsByTimelinePresence — append 幂等去重', () => {
  it('已在时间轴上的单位被跳过（reason=already_on_timeline），其余保留', () => {
    const units = [{ nodeId: 'a' }, { nodeId: 'b' }, { nodeId: 'c' }]
    const present = new Set(['b'])
    const { kept, skipped } = partitionUnitsByTimelinePresence(units, present)
    expect(kept.map((u) => u.nodeId)).toEqual(['a', 'c'])
    expect(skipped).toEqual([{ nodeId: 'b', reason: 'already_on_timeline' }])
  })

  it('全部已在轨 → 全部跳过、保留为空（重复触发不再追加任何 clip）', () => {
    const units = [{ nodeId: 'a' }, { nodeId: 'b' }]
    const { kept, skipped } = partitionUnitsByTimelinePresence(units, new Set(['a', 'b']))
    expect(kept).toEqual([])
    expect(skipped.map((s) => s.nodeId)).toEqual(['a', 'b'])
  })

  it('空时间轴（首次 append）→ 全部保留、无跳过', () => {
    const units = [{ nodeId: 'a' }, { nodeId: 'b' }]
    const { kept, skipped } = partitionUnitsByTimelinePresence(units, new Set())
    expect(kept.map((u) => u.nodeId)).toEqual(['a', 'b'])
    expect(skipped).toEqual([])
  })

  it('保留单位时透传完整对象（role/shotIndex 不丢）', () => {
    const units = [
      { nodeId: 'a', role: 'video' as const, shotIndex: 1 },
      { nodeId: 'b', role: 'placeholder' as const, shotIndex: 2 },
    ]
    const { kept } = partitionUnitsByTimelinePresence(units, new Set(['a']))
    expect(kept).toEqual([{ nodeId: 'b', role: 'placeholder', shotIndex: 2 }])
  })
})

describe('storyboardCaptionText — 分镜台词到字幕轨', () => {
  it('subtitle 优先，dialogue 作为缺省回退', () => {
    expect(storyboardCaptionText({ meta: { subtitle: '字幕', dialogue: '对白' } })).toBe('字幕')
    expect(storyboardCaptionText({ meta: { dialogue: '对白' } })).toBe('对白')
    expect(storyboardCaptionText({ meta: { dialogue: '周子昂：陈姨，是我。' } })).toBe('陈姨，是我。')
    expect(storyboardCaptionText({ meta: { subtitle: '  ', dialogue: '  ' } })).toBeUndefined()
  })
})
