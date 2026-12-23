import { afterEach, describe, it, expect, vi } from 'vitest'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import i18n from '../../../i18n'
import { buildSnapPoints, snapLabel } from './snapPoints'
import { heldSnap, resolveSnap, pixelThresholdToFrames, SNAP_THRESHOLD_PX } from './resolveSnap'

function clip(id: string, start: number, end: number, type: TimelineClip['type'] = 'image'): TimelineClip {
  return {
    id, type, sourceNodeId: `node-${id}`, label: id,
    startFrame: start, endFrame: end, frameCount: end - start,
    offsetStartFrame: 0, offsetEndFrame: 0,
  }
}

function timeline(playheadFrame: number, imageClips: TimelineClip[], videoClips: TimelineClip[] = []): TimelineState {
  return {
    version: 1, fps: 30, scale: 1, playheadFrame,
    tracks: [
      { id: 'imageTrack', type: 'visual', label: '图片轨', clips: imageClips },
      { id: 'videoTrack', type: 'visual', label: '媒体轨', clips: videoClips },
    ],
    textClips: [],
  }
}

describe('buildSnapPoints', () => {
  it('总是包含起点(0)，给了播放头就包含播放头', () => {
    const points = buildSnapPoints(timeline(45, []), { playheadFrame: 45 })
    expect(points.find((p) => p.type === 'origin')?.frame).toBe(0)
    expect(points.find((p) => p.type === 'playhead')?.frame).toBe(45)
  })

  it('不给播放头就不收集：拖播放头自己时用，也不会误用时间轴里存着的旧位置', () => {
    const points = buildSnapPoints(timeline(45, []))
    expect(points.some((p) => p.type === 'playhead')).toBe(false)
  })

  it('收集每个 clip 的头/尾（跨轨），并能排除指定 clip', () => {
    const t = timeline(0, [clip('a', 0, 90)], [clip('b', 30, 150, 'video')])
    const all = buildSnapPoints(t)
    expect(all.filter((p) => p.type === 'clipStart').map((p) => p.frame).sort((x, y) => x - y)).toEqual([0, 30])
    expect(all.filter((p) => p.type === 'clipEnd').map((p) => p.frame).sort((x, y) => x - y)).toEqual([90, 150])

    const excluded = buildSnapPoints(t, { excludeClipIds: new Set(['a']) })
    expect(excluded.some((p) => p.clipId === 'a')).toBe(false)
    expect(excluded.some((p) => p.clipId === 'b')).toBe(true)
  })

  it('不收集整秒栅格点（真实用户反馈：避免搓衣板感）', () => {
    // 30fps、playhead=0、无 clip：除起点/playhead 外不应有一堆整秒点
    const points = buildSnapPoints(timeline(0, []))
    // 仅 origin(0) 与 playhead(0)，没有 30/60/90... 这种整秒点
    expect(points.every((p) => p.type === 'origin' || p.type === 'playhead')).toBe(true)
  })
})

describe('吸附线的字', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('收集吸附点不取字：400 段的片子，鼠标每动一下都要收一遍', () => {
    const translate = vi.spyOn(i18n, 't')
    const long = timeline(0, Array.from({ length: 400 }, (_, index) => clip(`c${index}`, index * 10, index * 10 + 10)))
    expect(buildSnapPoints(long, { playheadFrame: 5 })).toHaveLength(802)
    expect(translate).not.toHaveBeenCalled()
  })

  it('吸上了才取：起点、播放头、哪一段的头或尾', () => {
    const t = i18n.t.bind(i18n)
    const points = buildSnapPoints(timeline(0, [clip('开场', 20, 90), { ...clip('x', 100, 130), label: '' }]), { playheadFrame: 45 })
    const unnamed = t('timelineEditor.snap.clip')
    expect(points.map(snapLabel)).toEqual([
      t('timelineEditor.snap.start'), t('timelineEditor.snap.playhead'),
      t('timelineEditor.snap.clipStart', { clip: '开场' }), t('timelineEditor.snap.clipEnd', { clip: '开场' }),
      t('timelineEditor.snap.clipStart', { clip: unnamed }), t('timelineEditor.snap.clipEnd', { clip: unnamed }),
    ])
    expect(snapLabel(points[2])).toContain('开场')
  })
})

describe('pixelThresholdToFrames', () => {
  it('按 scale(像素/帧) 换算，至少 1 帧', () => {
    expect(pixelThresholdToFrames(1)).toBe(SNAP_THRESHOLD_PX)       // 1px/帧 → 8 帧
    expect(pixelThresholdToFrames(4)).toBe(2)                       // 4px/帧 → 8/4=2 帧
    expect(pixelThresholdToFrames(0.35)).toBeGreaterThanOrEqual(1)  // 高度缩小也不塌成 0
  })
})

describe('resolveSnap', () => {
  const points = buildSnapPoints(timeline(100, [clip('a', 0, 90)]), { playheadFrame: 100 })

  it('阈值内吸附到最近点，返回带符号 deltaFrame', () => {
    const r = resolveSnap(93, points, 8) // 最近的是 clip a 的尾 90
    expect(r?.frame).toBe(90)
    expect(r?.deltaFrame).toBe(-3)
    expect(r?.point.type).toBe('clipEnd')
  })

  it('超出阈值返回 null（拖远即脱离）', () => {
    expect(resolveSnap(120, points, 8)).toBeNull()
  })

  it('多个候选取最近的', () => {
    // 目标 95：到 90(尾) 距离 5，到 100(playhead) 距离 5 —— 取先命中且更近者
    const r = resolveSnap(96, points, 8)
    expect(r?.frame).toBe(100) // 距离 4 < 到 90 的距离 6
  })
})

describe('heldSnap', () => {
  const pressed = timeline(0, [clip('a', 0, 90), clip('b', 90, 180)])
  const options = { excludeClipIds: new Set(['a']) }
  const snap = resolveSnap(92, buildSnapPoints(pressed, options), 8)

  it('片段的头或尾真停在那一帧才算吸住：换了位、被挡住就不亮线', () => {
    expect(heldSnap(snap, [90, 180], pressed, options)?.frame).toBe(90)
    expect(heldSnap(snap, [0, 90], pressed, options)?.frame).toBe(90)
    expect(heldSnap(snap, [120, 210], pressed, options)).toBeNull()
    expect(heldSnap(null, [90], pressed, options)).toBeNull()
  })

  it('写的是改完以后那一帧上是谁：没换位是后一段的头，换了位是它的尾，它走了就不亮', () => {
    const nameAt = (after: TimelineState) => heldSnap(snap, [90, 180], after, options)?.point
    expect(nameAt(pressed)).toMatchObject({ type: 'clipStart', clipName: 'b' })
    expect(nameAt(timeline(0, [clip('b', 0, 90), clip('a', 90, 180)]))).toMatchObject({ type: 'clipEnd', clipName: 'b' })
    expect(nameAt(timeline(0, [clip('a', 90, 180), clip('b', 180, 270)]))).toBeUndefined()
  })
})
