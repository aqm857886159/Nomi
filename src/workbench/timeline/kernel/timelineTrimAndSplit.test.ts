import { describe, it, expect } from 'vitest'
import type { TimelineClip } from '../timelineTypes'
import { clipVisibleFrames } from './timelineGeometry'
import { editTimeline } from './timelineKernel'
import { loadTimeline, type KernelTimeline } from './timelineSavedForm'

// 回归背景：布局宽度曾读 clip.frameCount（源总长）。视频/音频裁剪只改 offset 与
// endFrame，frameCount 恒定 → 裁剪在 UI 上纹丝不动，且视觉跨度 ≠ 真实跨度，
// 按视觉位置发起的分割落在真实跨度之外被守卫静默吞掉（真机 2026-08-01 实测）。
// 本文件锁死：可见跨度唯一来源 = endFrame - startFrame。

function videoClip(id: string, start: number, end: number, sourceFrames: number): TimelineClip {
  return {
    id, type: 'video', sourceNodeId: `node-${id}`, label: id,
    startFrame: start, endFrame: end, frameCount: sourceFrames,
    offsetStartFrame: 0, offsetEndFrame: sourceFrames - (end - start),
  }
}

const timeline = (videoClips: TimelineClip[]): KernelTimeline =>
  loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', label: '媒体轨', clips: videoClips }] }).timeline

const videoClipsOf = (state: KernelTimeline): TimelineClip[] =>
  state.tracks.find((track) => track.id === 'videoTrack')?.clips ?? []
const trim = (state: KernelTimeline, clipId: string, edge: 'left' | 'right', deltaFrame: number) =>
  editTimeline(state, [{ kind: 'trim', clipId, edge, deltaFrame }]).timeline
const splitAt = (state: KernelTimeline, clipId: string, atFrame: number) => editTimeline(state, [{ kind: 'split', clipId, atFrame }]).timeline

describe('clipVisibleFrames', () => {
  it('未裁剪时可见帧数 = 源总长', () => {
    const clip = videoClip('a', 0, 240, 240)
    expect(clipVisibleFrames(clip)).toBe(240)
    expect(clipVisibleFrames(clip)).toBe(clip.frameCount)
  })

  it('裁尾后可见帧数跟随 endFrame 收缩，且不再等于 frameCount（曾致 UI 纹丝不动的回归点）', () => {
    const state = timeline([videoClip('a', 0, 240, 240)])
    const trimmed = videoClipsOf(trim(state, 'a', 'right', -90))[0]
    expect(trimmed.frameCount).toBe(240)
    expect(clipVisibleFrames(trimmed)).toBe(150)
    expect(clipVisibleFrames(trimmed)).not.toBe(trimmed.frameCount)
  })

  it('裁头同理：offsetStart 增加、可见帧数收缩', () => {
    const state = timeline([videoClip('a', 0, 240, 240)])
    const trimmed = videoClipsOf(trim(state, 'a', 'left', 60))[0]
    expect(trimmed.offsetStartFrame).toBe(60)
    expect(clipVisibleFrames(trimmed)).toBe(180)
  })
})

describe('直接说裁到多长', () => {
  const base = () => timeline([videoClip('a', 0, 200, 240), videoClip('b', 200, 260, 60)])
  const run = (durationFrames: number, ripple?: boolean) => editTimeline(base(), [{ kind: 'trim', clipId: 'a', durationFrames, ...(ripple ? { ripple } : {}) }])

  it.each([
    [90, false, -110],
    [90, true, -110],
    [230, true, 30],
  ])('%i 帧、后面跟着 %s = 尾巴动 %i 帧', (durationFrames, ripple, deltaFrame) => {
    const result = run(durationFrames, ripple)
    expect(result.diagnostics).toEqual([])
    expect(clipVisibleFrames(videoClipsOf(result.timeline)[0])).toBe(durationFrames)
    expect(result.timeline).toEqual(editTimeline(base(), [{ kind: 'trim', clipId: 'a', edge: 'right', deltaFrame, ripple }]).timeline)
  })

  it('按做到它那一刻的长度算：前面先裁了头，还是裁到说的那么长', () => {
    const result = editTimeline(base(), [{ kind: 'trim', clipId: 'a', edge: 'left', deltaFrame: 40 }, { kind: 'trim', clipId: 'a', durationFrames: 90, ripple: true }])
    expect(videoClipsOf(result.timeline)[0]).toMatchObject({ offsetStartFrame: 40, startFrame: 40, endFrame: 130 })
  })
})

describe('老项目里长的一段垫在下面', () => {
  it('把后一段的头往左拉：停在长的末尾，不是紧前面那段短的末尾', () => {
    const later = { ...videoClip('c', 120, 200, 240), offsetStartFrame: 80, offsetEndFrame: 80 }
    const result = editTimeline(timeline([videoClip('a', 0, 100, 100), videoClip('b', 10, 40, 30), later]), [{ kind: 'trim', clipId: 'c', edge: 'left', deltaFrame: -60 }])
    expect(result.ok).toBe(true)
    expect(videoClipsOf(result.timeline).find((item) => item.id === 'c')).toMatchObject({ startFrame: 100, endFrame: 200 })
  })
})

describe('裁剪后的分割按可见跨度命中', () => {
  it('可见跨度内分割成功，两段可见帧数之和守恒', () => {
    const state = timeline([videoClip('a', 0, 240, 240)])
    const trimmed = trim(state, 'a', 'right', -90) // 可见 0..150
    const split = splitAt(trimmed, 'a', 100)
    const clips = videoClipsOf(split)
    expect(clips).toHaveLength(2)
    expect(clipVisibleFrames(clips[0]) + clipVisibleFrames(clips[1])).toBe(150)
  })

  it('落在已裁掉的"幽灵区"（旧视觉跨度内、真实跨度外）的分割是 no-op —— 修复前用户点得到这里', () => {
    const state = timeline([videoClip('a', 0, 240, 240)])
    const trimmed = trim(state, 'a', 'right', -90) // 真实可见 0..150，旧 UI 仍画到 240
    const split = splitAt(trimmed, 'a', 200)
    expect(videoClipsOf(split)).toHaveLength(1)
  })
})
