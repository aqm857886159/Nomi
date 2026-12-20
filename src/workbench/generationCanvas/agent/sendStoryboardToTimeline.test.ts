import { describe, expect, it } from 'vitest'
import { arrangeStoryboardToTimeline, partitionUnitsByTimelinePresence, sendStoryboardToTimeline, storyboardCaptionText } from './sendStoryboardToTimeline'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { workbenchStoreLifetime } from '../../workbenchStoreLifetime'
import { resetAdoptionRegistry } from '../../adoption/adoptionProposalRegistry'

it.each(['selection', 'design'] as const)('uses the %s target aspect even when another board was edited last', async mode => {
  workbenchStoreLifetime.releaseProject?.()
  resetAdoptionRegistry()
  const store = useWorkbenchStore.getState
  const source = { title: 'Target', aspectRatio: '16:9', anchors: [],
    shots: [{ index: 1, durationSec: 3, anchorIds: [], prompt: 'First' }] }
  const target = store().addStoryboardDesign({ initiator: 'user', source })!
  store().addStoryboardDesign({ initiator: 'user', source: { ...source, title: 'Other', aspectRatio: '9:16' } })
  expect(store().timeline.aspect).toBe('9:16')
  useGenerationCanvasStore.setState({ edges: [], nodes: [{
    id: 'first', kind: 'image', shotIndex: 1, title: 'First', position: { x: 0, y: 0 },
    meta: { storyboardDesignId: target.id },
    result: { id: 'still', type: 'image', url: 'opening.png', createdAt: 1 },
  }] })
  const result = mode === 'selection'
    ? await sendStoryboardToTimeline(['first'])
    : await arrangeStoryboardToTimeline({ storyboardDesignId: target.id })
  expect(result.placed).toBe(1)
  expect(store().timeline).toMatchObject({ aspect: '16:9', aspectAuthority: 'storyboard' })
  store().undoTimeline()
  expect(store().timeline.tracks[0].clips).toHaveLength(0)
  expect(store().timeline.aspect).toBe('16:9')
})

// arrange_storyboard_to_timeline 的 append 幂等地基（issue #5）：
// 重复触发不应把已在时间轴上的节点再复制一份到末尾。clip id 含 startFrame，
// 末尾 startFrame 每次不同 → 不加去重会生成「重复 clip」。这里锁 sourceNodeId 去重的纯逻辑。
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
    expect(storyboardCaptionText({ meta: { subtitle: '  ', dialogue: '  ' } })).toBeUndefined()
  })
})
