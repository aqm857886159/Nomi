// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkbenchStore } from '../workbenchStore'
import { readDockCollapsed, writeDockCollapsed } from '../generation/dockCollapsePrefs'
import GenerationWorkspace from '../generation/GenerationWorkspace'
import * as mediaSync from '../preview/previewMediaSync'
import { createDefaultTimeline } from './kernel/timelineSavedForm'
import { clampTimelinePlayhead } from './timelineMath'
import type { TimelineClip } from './timelineTypes'
import TimelineMiniPreview, * as miniPreview from './TimelineMiniPreview'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
// 隔离时间轴面板自身的订阅，只测生成页宿主与小窗。
vi.mock('../../ui/chunkBoundary', () => ({ lazyWithChunkBoundary: () => () => null }))
vi.mock('../ai/pointer/NodePointerReturnDock', () => ({ NodePointerReturnDock: () => null }))

// 只观测选择器取值，排除写入动作自己读取旧帧的次数。保留真实订阅与相等比较。
const playbackReads = vi.hoisted(() => vi.fn())
vi.mock('../workbenchStore', async (importOriginal) => {
  const original = await importOriginal<typeof import('../workbenchStore')>()
  const useStore = original.useWorkbenchStore
  type State = ReturnType<typeof useStore.getState>
  function useObservedStore<T>(select: (state: State) => T) {
    return useStore((state) => select(new Proxy(state, {
      get(target, key) {
        if (key === 'timelinePlayheadFrame' || key === 'timelinePlaying' || key === 'timelinePlayheadSeekEpoch') playbackReads(key)
        return Reflect.get(target, key)
      },
    })))
  }
  return { ...original, useWorkbenchStore: Object.assign(useObservedStore, useStore) }
})

function makeTimeline(transition?: 'image' | 'video') {
  const timeline = createDefaultTimeline()
  timeline.fps = 30
  const type = transition ?? 'video'
  const clip: TimelineClip = {
    id: 'first', sourceNodeId: 'first', label: '片段一', type,
    url: type === 'video' ? 'nomi-local://first.mp4' : 'nomi-local://first.png',
    startFrame: 0, endFrame: 300, frameCount: 315, offsetStartFrame: 15, offsetEndFrame: 0,
  }
  const track = timeline.tracks.find((item) => item.id === `${type}Track`)!
  track.clips = [clip]
  if (transition) {
    track.clips.push({
      ...clip, id: 'second', sourceNodeId: 'second', label: '片段二', startFrame: 300, endFrame: 600,
      url: type === 'video' ? 'nomi-local://second.mp4' : 'nomi-local://second.png',
    })
    timeline.transitions = [{ type: 'dissolve', fromClipId: 'first', toClipId: 'second', durationFrames: 12 }]
  }
  return timeline
}

function observeMedia(host: HTMLElement) {
  const proto = HTMLMediaElement.prototype
  const playing = new WeakSet<HTMLMediaElement>()
  const seeking = vi.fn()
  host.addEventListener('seeking', seeking, true)
  const setTime = Object.getOwnPropertyDescriptor(proto, 'currentTime')!.set!
  const writes = vi.spyOn(proto, 'currentTime', 'set').mockImplementation(function (this: HTMLMediaElement, time) {
    setTime.call(this, time)
    // jsdom 不会在写入时间时自动发出寻道事件。
    this.dispatchEvent(new Event('seeking'))
  })
  vi.spyOn(proto, 'readyState', 'get').mockReturnValue(4)
  vi.spyOn(proto, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return !playing.has(this)
  })
  const play = vi.spyOn(proto, 'play').mockImplementation(async function (this: HTMLMediaElement) {
    playing.add(this)
  })
  const pause = vi.spyOn(proto, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    playing.delete(this)
  })
  const load = vi.spyOn(proto, 'load').mockImplementation(() => undefined)
  return { writes, seeking, play, pause, load }
}

describe('生成页时间轴迷你预览', () => {
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let media: ReturnType<typeof observeMedia>
  const renders = vi.fn()
  const render = (element: React.ReactElement) => act(() => {
    root.render(<React.Profiler id="preview" onRender={renders}>{element}</React.Profiler>)
  })
  const seek = (frame: number) => act(() => useWorkbenchStore.getState().setTimelinePlayhead(frame))
  const tick = (frame: number) => act(() => useWorkbenchStore.getState().setTimelinePlayhead(frame, 'playback'))
  const setPlaying = (playing: boolean) => act(() => useWorkbenchStore.getState().setTimelinePlaying(playing))
  const timecode = () => host.querySelector('.tabular-nums')?.textContent

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    media = observeMedia(host)
    writeDockCollapsed('timelineMiniPreview', false)
    useWorkbenchStore.setState({
      timeline: makeTimeline(), timelinePanelCollapsed: false,
      timelinePlayheadFrame: 0, timelinePlayheadSeekEpoch: 0, timelinePlaying: false,
    })
    playbackReads.mockClear()
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    localStorage.clear()
    useWorkbenchStore.setState(useWorkbenchStore.getInitialState())
  })

  it('竖片按成片画幅在小窗内铺满，切换画幅不换播放器', () => {
    const timeline = makeTimeline()
    timeline.aspects = ['9:16']
    timeline.tracks.flatMap(track => track.clips)[0].sourceAspectRatio = 480 / 832
    useWorkbenchStore.setState({ timeline })
    render(<TimelineMiniPreview active />)
    const video = host.querySelector('video')!
    expect(video.classList.contains('object-cover')).toBe(true)
    expect(video.closest<HTMLElement>('[style*="aspect-ratio"]')?.style.aspectRatio).toBe('9 / 16')
    act(() => useWorkbenchStore.getState().setCompositionAspect('16:9'))
    expect(host.querySelector('video')).toBe(video)
    expect(video.classList.contains('object-contain')).toBe(true)
  })

  it('同一行叠着的底图都在，后开的在上，连着转场的图整组按首段排', () => {
    const timeline = makeTimeline('image')
    const row = timeline.tracks[0]!
    row.clips.push({ ...row.clips[0]!, id: 'over', sourceNodeId: 'over', startFrame: 90, endFrame: 340, url: 'nomi-local://over.png' })
    useWorkbenchStore.setState({ timeline, timelinePlayheadFrame: 100 })
    render(<TimelineMiniPreview active />)
    const sources = () => Array.from(host.querySelectorAll('img'), node => node.getAttribute('src'))
    expect(sources()).toEqual(['nomi-local://first.png', 'nomi-local://over.png'])
    seek(306)
    expect(sources()).toEqual(['nomi-local://first.png', 'nomi-local://second.png', 'nomi-local://over.png'])
    seek(315)
    expect(sources()).toEqual(['nomi-local://second.png', 'nomi-local://over.png'])
    seek(340)
    expect(sources()).toEqual(['nomi-local://second.png'])
  })

  it('暂停拖动时按素材入点精确寻道，时码仍显示时间轴位置', () => {
    render(<TimelineMiniPreview active />)
    const video = host.querySelector('video')!
    media.writes.mockClear()
    media.seeking.mockClear()
    seek(45)
    expect(video.currentTime).toBe(2)
    expect(timecode()).toBe('0:01.50')
    seek(12)
    expect(video.currentTime).toBe(0.9)
    expect(timecode()).toBe('0:00.40')
    expect(media.writes.mock.calls).toEqual([[2], [0.9]])
    expect(media.seeking).toHaveBeenCalledTimes(2)
    expect(media.play).not.toHaveBeenCalled()
  })

  function expectContinuousPlaybackAndSeek() {
    render(<TimelineMiniPreview active />)
    const video = host.querySelector('video')!
    setPlaying(true)
    const started = !video.paused
    media.writes.mockClear()
    media.seeking.mockClear()
    for (let frame = 1; frame <= 18; frame++) tick(frame)
    expect(timecode()).toBe('0:00.60')
    expect(media.writes).not.toHaveBeenCalled()
    expect(media.seeking).not.toHaveBeenCalled()
    expect(started, '小窗必须起播').toBe(true)
    expect(media.play).toHaveBeenCalledTimes(1)
    seek(90)
    expect(video.currentTime, '显式跳转必须定位').toBe(3.5)
    expect(media.writes.mock.calls).toEqual([[3.5]])
    expect(video.paused).toBe(false)
    setPlaying(false)
    expect(media.pause).toHaveBeenCalledTimes(1)
    expect(video.paused).toBe(true)
  }

  it('连续播放只起播一次，稳态零寻道，播放中的显式跳转仍然生效', expectContinuousPlaybackAndSeek)

  it('同一判据拒绝什么都不做的实现', () => {
    vi.spyOn(mediaSync, 'syncMediaElementPlayhead').mockReturnValue(undefined)
    expect(expectContinuousPlaybackAndSeek).toThrow('小窗必须起播')
  })

  it('同一判据拒绝能起播却拦下所有寻道的实现', () => {
    vi.spyOn(mediaSync, 'syncMediaElementPlayhead').mockImplementation(({ media, playing, syncPlayback }) => {
      if (media && playing === media.paused) syncPlayback?.(media)
      return undefined
    })
    expect(expectContinuousPlaybackAndSeek).toThrow('显式跳转必须定位')
  })

  it('小窗起播失败不反向停止时间轴', async () => {
    media.play.mockRejectedValueOnce(new Error('播放受限'))
    render(<TimelineMiniPreview active />)
    await act(async () => useWorkbenchStore.getState().setTimelinePlaying(true))
    expect(media.play).toHaveBeenCalledTimes(1)
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(true)
  })

  it.each(['video', 'image'] as const)('%s 转场接收播放态和显式寻道序号', (type) => {
    useWorkbenchStore.setState({ timeline: makeTimeline(type), timelinePlaying: true })
    render(<TimelineMiniPreview active />)
    seek(303)
    const progress = () => host.querySelector('[data-transition-type="dissolve"]')?.getAttribute('data-transition-progress')
    expect(progress()).toBe('0.250')
    expect(useWorkbenchStore.getState().timelinePlayheadSeekEpoch).toBe(1)
    const elements = host.querySelectorAll(type === 'video' ? 'video' : 'img')
    expect(elements).toHaveLength(2)
    if (type === 'video') {
      expect((elements[0] as HTMLVideoElement).paused).toBe(true)
      expect((elements[1] as HTMLVideoElement).paused).toBe(false)
      media.writes.mockClear()
      tick(304)
      tick(305)
      expect(media.writes).not.toHaveBeenCalled()
      seek(309)
      expect(progress()).toBe('0.750')
      expect((elements[1] as HTMLVideoElement).currentTime).toBe(0.8)
      expect(media.load).not.toHaveBeenCalled()
      render(<TimelineMiniPreview active={false} />)
      expect(media.load).toHaveBeenCalledTimes(2)
      for (const element of elements) expect(element.hasAttribute('src')).toBe(false)
    }
  })

  function expectIdleDuringPlayback() {
    expect(host.querySelectorAll('video')).toHaveLength(0)
    playbackReads.mockClear()
    renders.mockClear()
    media.writes.mockClear()
    media.seeking.mockClear()
    for (const frame of [3, 12, 24]) tick(frame)
    const { timeline, timelinePlayheadFrame } = useWorkbenchStore.getState()
    expect(timelinePlayheadFrame).toBe(clampTimelinePlayhead(timeline, 24))
    expect(playbackReads).not.toHaveBeenCalled()
    expect(renders).not.toHaveBeenCalled()
    expect(host.querySelectorAll('video')).toHaveLength(0)
    expect(media.writes).not.toHaveBeenCalled()
    expect(media.seeking).not.toHaveBeenCalled()
  }

  const MINI_PREVIEW_UNMOUNT_MATRIX = ['切走', '收起', '清空'] as const

  it.each(MINI_PREVIEW_UNMOUNT_MATRIX)('%s后卸载跟帧内容并释放播放订阅', (action) => {
    render(<TimelineMiniPreview active />)
    setPlaying(true)
    tick(1)
    expect(playbackReads).toHaveBeenCalledWith('timelinePlayheadFrame')
    expect(host.querySelector('video')).toBeTruthy()
    if (action === '收起') {
      act(() => host.querySelector<HTMLButtonElement>('.workbench-timeline-minipreview button')!.click())
      expect(host.querySelector('.workbench-timeline-minipreview__pill')).toBeTruthy()
      expect(readDockCollapsed('timelineMiniPreview')).toBe(true)
    } else if (action === '切走') {
      render(<TimelineMiniPreview active={false} />)
    } else {
      act(() => useWorkbenchStore.setState({ timeline: createDefaultTimeline() }))
    }
    expectIdleDuringPlayback()
  })

  it('生成页切走时连小窗外壳也不挂载，切回按已展开偏好定位到最新帧', () => {
    const preview = vi.spyOn(miniPreview, 'default')
    writeDockCollapsed('timelineMiniPreview', true)
    const show = (active: boolean) => render(<GenerationWorkspace canvas={null} active={active} />)
    show(false)
    expect(preview).not.toHaveBeenCalled()
    show(true)
    expect(preview).toHaveBeenCalled()
    act(() => host.querySelector<HTMLButtonElement>('.workbench-timeline-minipreview__pill')!.click())
    expect(readDockCollapsed('timelineMiniPreview')).toBe(false)
    setPlaying(true)
    const before = host.querySelector('video')!
    expect(before.paused).toBe(false)
    preview.mockClear()
    show(false)
    expect(preview).not.toHaveBeenCalled()
    expectIdleDuringPlayback()
    show(true)
    const after = host.querySelector('video')!
    expect(after).not.toBe(before)
    expect(after.currentTime).toBe(1.3)
    expect(after.paused).toBe(false)
    expect(timecode()).toBe('0:00.80')
    tick(30)
    expect(timecode()).toBe('0:01.00')
    seek(60)
    expect(after.currentTime).toBe(2.5)
  })
})
