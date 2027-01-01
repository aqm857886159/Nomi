// 撤一下退的永远是他自己的上一步：机器事后写回的东西（上游快照、技术自检、尺寸回写）不占一下，撤多远也不丢。
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useGenerationCanvasStore } from './generationCanvasStore'
import { reconcilePrimaryChange } from './canvasTimelineBridge'
import { initReviewEventBridge } from '../reviewEventBridge'
import { stampUpstreamRefSnapshot } from '../runner/refSnapshotStamp'
import { useWorkbenchStore } from '../../workbenchStore'
import { canvasBeyondPrompt } from '../nodes/canvasBeyondPrompt'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'

const OLD: GenerationNodeResult = { id: 'r-old', type: 'image', url: 'nomi-local://old.png', createdAt: 1, versionNo: 1 }
const NEW: GenerationNodeResult = { id: 'r-new', type: 'image', url: 'nomi-local://new.png', createdAt: 2 }

let broadcastReview: (event: unknown) => void
const timelineWithShot = () => ({ version: 1 as const, fps: 30, scale: 1, playheadFrame: 0, tracks: [
  { id: 'imageTrack', type: 'image' as const, label: '图片轨', clips: [
    { id: 'clip', type: 'image' as const, sourceNodeId: 'shot', label: 'shot', startFrame: 0, endFrame: 90, frameCount: 90, offsetStartFrame: 0, offsetEndFrame: 0, url: OLD.url, thumbnailUrl: OLD.url },
  ] },
] })
const clipUrl = () => useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips)[0]?.url
const store = () => useGenerationCanvasStore.getState()
const shot = () => store().nodes.find((node) => node.id === 'shot')!
const meta = () => (shot().meta ?? {}) as { technicalReview?: { verdict: string }; note?: string; previewHeight?: number }

beforeEach(() => {
  vi.stubGlobal('window', { nomiDesktop: { review: { onEvent: (listener: (event: unknown) => void) => { broadcastReview = listener; return () => {} } } } })
  initReviewEventBridge()
  store().restoreSnapshot({
    nodes: [
      { id: 'ref', kind: 'image', title: 'ref', position: { x: 0, y: 0 }, result: { ...OLD, id: 'r-ref' }, status: 'success' },
      { id: 'shot', kind: 'image', title: 'shot', position: { x: 600, y: 0 }, prompt: '', result: OLD, history: [OLD], resultVersionMax: 1, status: 'success' },
    ],
    edges: [{ id: 'e', source: 'ref', target: 'shot' }], groups: [], selectedNodeIds: [],
  })
  // 这张卡已经上了时间轴：换主图时两边一起记一步。
  useWorkbenchStore.getState().setTimeline(timelineWithShot())
})

/** 和 generationRunController 同一串：开跑打上游快照 → 结果落地 → 换主图记一步 → 主进程自检广播回来。 */
function regenerate(): void {
  const prior = shot()
  stampUpstreamRefSnapshot('shot', store())
  store().addNodeResult('shot', NEW)
  reconcilePrimaryChange('shot', NEW, { generated: prior.result, priorMeta: prior.meta })
  broadcastReview({ nodeId: 'shot', verdict: { suspect: true, checks: [] } })
}

describe('撤一下退的是他自己的上一步', () => {
  it('重新生成：一下时间轴和卡一起回原来那版、再一下重做，版本一张不少，自检结论还在', () => {
    regenerate()
    store().undo()
    expect([shot().result?.id, clipUrl(), store().canUndo]).toEqual(['r-old', OLD.url, false])
    store().redo()
    expect([shot().result?.id, clipUrl()]).toEqual(['r-new', NEW.url])
    expect(meta().technicalReview?.verdict).toBe('suspect')
    expect(shot().history).toHaveLength(2)
  })

  it('他改了一笔之后机器写回（没上时间轴的重新生成也算）：撤掉他那一笔，机器写的还在', () => {
    useWorkbenchStore.getState().setTimeline({ ...timelineWithShot(), tracks: [] })
    store().updateNode('shot', { meta: { note: '他写的' } })
    regenerate()
    store().applyRunOutcome('shot', { kind: 'writeback', patch: { meta: { ...shot().meta, previewHeight: 180 }, size: { width: 333, height: 187 } } })
    store().undo()
    expect([meta().note, meta().technicalReview?.verdict, meta().previewHeight, shot().result?.id, shot().size]).toEqual([undefined, 'suspect', 180, 'r-new', { width: 333, height: 187 }])
    expect(store().canUndo).toBe(false)
  })

  it('框里打过字、在框里撤干净了：下一下直接回版本，字不回来，也没有空按', () => {
    store().updateNode('shot', { prompt: '打的字' })
    regenerate()
    canvasBeyondPrompt.replay(() => store().updateNode('shot', { prompt: '' }))
    expect(shot().result?.id).toBe('r-new')
    canvasBeyondPrompt.undo()
    expect([shot().result?.id, shot().prompt]).toEqual(['r-old', ''])
    canvasBeyondPrompt.undo()
    expect([shot().result?.id, shot().prompt, store().canUndo]).toEqual(['r-old', '', false])
  })
})
