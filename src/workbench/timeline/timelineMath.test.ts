import { describe, it, expect } from 'vitest'
import type { TimelineClip, TimelineState, TimelineTrack } from './timelineTypes'
import {
  computeTimelineDuration,
  resolveActiveClipsAtFrame,
  findAppendFrame,
  timelineHasVisualClips,
} from './timelineMath'
import { createDefaultTimeline } from './kernel/timelineSavedForm'

// 构造一个合法 TimelineClip（喂给纯数学函数；这些函数收 trusted state）
function clip(
  id: string,
  start: number,
  end: number,
  type: TimelineClip['type'] = 'image',
): TimelineClip {
  return {
    id, type, sourceNodeId: `node-${id}`, label: id,
    startFrame: start, endFrame: end, frameCount: end - start,
    offsetStartFrame: 0, offsetEndFrame: 0,
  }
}

function track(kind: 'image' | 'video', clips: TimelineClip[]): TimelineTrack {
  return kind === 'image'
    ? { id: 'imageTrack', type: 'visual', label: '图片轨', clips }
    : { id: 'videoTrack', type: 'visual', label: '媒体轨', clips }
}

function timelineState(imageClips: TimelineClip[], videoClips: TimelineClip[] = []): TimelineState {
  return {
    version: 1, fps: 30, scale: 1, playheadFrame: 0,
    tracks: [track('image', imageClips), track('video', videoClips)],
    textClips: [],
  }
}

describe('timelineHasVisualClips — 空态「拼成初稿」门控', () => {
  const audioTrack = (clips: TimelineClip[]): TimelineTrack => ({
    id: 'audioTrack', type: 'audio', label: '音频轨', clips,
  })
  const withTracks = (tracks: TimelineTrack[]): TimelineState => ({
    version: 1, fps: 30, scale: 1, playheadFrame: 0, tracks, textClips: [],
  })

  it('空时间轴 = 无画面片段', () => {
    expect(timelineHasVisualClips(createDefaultTimeline())).toBe(false)
    expect(timelineHasVisualClips(timelineState([], []))).toBe(false)
  })

  it('只有配乐（音频轨）不算有画面 —— 空态 CTA 仍应出现', () => {
    const state = withTracks([
      track('image', []),
      track('video', []),
      audioTrack([clip('a1', 0, 90, 'audio')]),
    ])
    expect(timelineHasVisualClips(state)).toBe(false)
  })

  it('图片轨或视频轨有片段 = 有画面 —— 空态 CTA 隐去', () => {
    expect(timelineHasVisualClips(timelineState([clip('i1', 0, 30)], []))).toBe(true)
    expect(timelineHasVisualClips(timelineState([], [clip('v1', 0, 30, 'video')]))).toBe(true)
  })
})

describe('computeTimelineDuration', () => {
  it('取所有轨道 clip 的最大 endFrame', () => {
    const t = timelineState([clip('i', 0, 90)], [clip('v', 0, 40, 'video')])
    expect(computeTimelineDuration(t)).toBe(90)
  })

  it('空时间轴时长为 0', () => {
    expect(computeTimelineDuration(createDefaultTimeline())).toBe(0)
  })

  it('末尾文字 clip（标题卡/字幕）撑出时长，取轨道与文字的最大 endFrame', () => {
    // 媒体轨最长 60，但片尾标题卡到 120 → 总时长应 120（而非 60）。
    const base = timelineState([clip('i', 0, 60)])
    const withTailTitle: TimelineState = {
      ...base,
      textClips: [{ id: 'tail', text: '完', style: 'title', startFrame: 90, endFrame: 120 }],
    }
    expect(computeTimelineDuration(withTailTitle)).toBe(120)
  })

  it('文字 clip 比媒体短时，时长仍取媒体轨最大值', () => {
    const base = timelineState([clip('i', 0, 150)])
    const withShortCaption: TimelineState = {
      ...base,
      textClips: [{ id: 'cap', text: 'hi', style: 'caption', startFrame: 0, endFrame: 30 }],
    }
    expect(computeTimelineDuration(withShortCaption)).toBe(150)
  })
})

describe('resolveActiveClipsAtFrame', () => {
  it('半开区间 [start, end)：命中 start 与 end-1，不命中 end', () => {
    const t = timelineState([clip('a', 0, 90)])
    expect(resolveActiveClipsAtFrame(t, 0).map((c) => c.id)).toEqual(['a'])
    expect(resolveActiveClipsAtFrame(t, 89).map((c) => c.id)).toEqual(['a'])
    expect(resolveActiveClipsAtFrame(t, 90)).toEqual([])
  })
})

describe('findAppendFrame', () => {
  it('空轨返回 0，否则返回最大 endFrame', () => {
    expect(findAppendFrame(track('image', []))).toBe(0)
    expect(findAppendFrame(track('image', [clip('a', 0, 30), clip('b', 40, 70)]))).toBe(70)
  })
})
