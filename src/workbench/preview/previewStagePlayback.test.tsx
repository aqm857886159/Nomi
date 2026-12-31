// @vitest-environment jsdom
import React, { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { host, instrumentMediaElement, makeAudioClip, makeTimeline, makeVideoClip, mountPlaying, tick, mountStage, unmountStage } from './testSupport/previewPlayback.test.utils'
import * as diagnostics from '../../media/videoPlaybackDiagnostics'
import * as transitions from '../timeline/timelineTransition'
import { useWorkbenchStore } from '../workbenchStore'
import { PreviewStagePlayer } from './PreviewWorkspace'
import { buildClipPlaybackSyncKey } from '../player/timelinePlayback'
import * as mediaSync from './previewMediaSync'
import { createMediaPlayheadSyncTracker, syncMediaElementPlayhead } from './previewMediaSync'

describe('PreviewVideoStage and backdrop playback', () => {
  it('slows the video and its own sound together, converts the clock both ways and resets on replacement', () => {
    const media = document.createElement('video')
    const spy = instrumentMediaElement(media)
    const tracker = createMediaPlayheadSyncTracker()
    const bridge = mediaSync.createPreviewVideoMediaClockBridge()
    const clip = makeVideoClip({ startFrame: 30, endFrame: 130, frameCount: 105, offsetStartFrame: 15 })
    const sync = (value: typeof clip) => {
      bridge.clip = value
      bridge.clipKey = buildClipPlaybackSyncKey(value, value.url!)
      syncMediaElementPlayhead({
        media, clip: value, mediaUrl: value.url!, fps: 30, playheadFrame: 80, playing: true,
        seekEpoch: 0, tracker, bridge, syncPlayback: video => { void video.play() },
      })
    }
    sync(clip)
    expect(media.playbackRate).toBe(0.9)
    expect(media.preservesPitch).toBe(true)
    expect(media.currentTime).toBe(2)
    spy.setRawCurrentTime(2.3)
    expect(mediaSync.resolvePreviewMediaClockStatus({ bridge, playheadFrame: 80, fps: 30, seekEpoch: 0 }))
      .toEqual({ kind: 'media-time', frame: 90 })
    sync({ ...clip, frameCount: 115 })
    expect(media.playbackRate).toBe(1)
    expect(media.currentTime).toBe(65 / 30)
  })

  it('holds a short take on its final frame, leaves BGM running and hands off at the original cut', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    const shot = makeVideoClip({ endFrame: 60, frameCount: 30 })
    const next = makeVideoClip({ id: 'next', startFrame: 60, endFrame: 90, url: 'next.mp4' })
    mountPlaying(makeTimeline({ video: [shot, next], audio: [makeAudioClip()] }))
    const [current, incoming] = host.querySelectorAll('video')
    const spy = instrumentMediaElement(current, { currentTime: 1, paused: false })
    instrumentMediaElement(incoming)
    const music = host.querySelector('audio')!
    instrumentMediaElement(music, { currentTime: 1, paused: false })
    const [callback] = vi.mocked(window.requestAnimationFrame).mock.calls.at(-1)!
    act(() => callback(1034))
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(30)
    expect(current.paused).toBe(true)
    // Chromium 以整微秒定位，停格必须落在第 29 帧内，不能落回前一格。
    expect(Math.floor(Math.trunc(current.currentTime * 1e6) * 30 / 1e6)).toBe(29)
    act(() => callback(1534))
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(45)
    expect(music.paused).toBe(false)
    expect(spy.currentTimeWrites).toEqual([current.currentTime])
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(20))
    expect(current.paused).toBe(false)
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(59))
    expect(current.paused).toBe(true)
    // Chromium 以整微秒定位，停格必须落在第 29 帧内，不能落回前一格。
    expect(Math.floor(Math.trunc(current.currentTime * 1e6) * 30 / 1e6)).toBe(29)
    act(() => callback(1568))
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(60)
    expect(host.querySelector('.workbench-preview-player__video')).toBe(incoming)
    expect(incoming.paused).toBe(false)
  })

  it('uses each portrait clip’s fit on the outgoing freeze and incoming player', () => {
    const sourceAspectRatio = 480 / 832
    const from = makeVideoClip({ id: 'from', sourceAspectRatio, endFrame: 30 })
    const to = makeVideoClip({ id: 'to', sourceAspectRatio, url: 'to.mp4', startFrame: 30, endFrame: 90 })
    const timeline = makeTimeline({ video: [from, to] })
    timeline.tracks.flatMap((track) => track.clips)[1].framings = { '9:16': { fit: 'contain', scale: 1.25, offsetX: 0, offsetY: 0 } }
    timeline.aspects = ['9:16']
    timeline.transitions = [{ type: 'dissolve', fromClipId: from.id, toClipId: to.id, durationFrames: 10 }]
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    useWorkbenchStore.setState({ timeline, timelinePlayheadFrame: 29, timelinePlaying: true })
    mountStage(<PreviewStagePlayer timeline={timeline} aspectRatio="9:16" />)
    expect(host.querySelector('.workbench-preview-player__video')?.classList.contains('object-cover')).toBe(true)
    tick(35)
    expect(host.querySelector('[data-transition-type="dissolve"] canvas')?.classList.contains('object-cover')).toBe(true)
    const incoming = host.querySelector<HTMLVideoElement>('.workbench-preview-player__video')
    expect(incoming?.classList.contains('object-contain')).toBe(true)
    expect(incoming?.style.transform).toContain('scale(1.25)')
  })

  it('主行从视频叠化到图片，过黑再回视频：只交一次时钟，入片不换元素', () => {
    const from = makeVideoClip({ id: 'from', endFrame: 30 })
    const still = makeVideoClip({ type: 'image', id: 'still', startFrame: 30, endFrame: 60, url: 'still.png' })
    const next = makeVideoClip({ id: 'next', startFrame: 60, endFrame: 100, url: 'next.mp4' })
    const timeline = makeTimeline({ video: [from, next] })
    // 这里直接摆在主行；读盘和插入仍按当前版本的轨道规则。
    timeline.tracks.find(track => track.id === 'videoTrack')!.clips.splice(1, 0, still)
    timeline.transitions = [
      { type: 'dissolve', fromClipId: from.id, toClipId: still.id, durationFrames: 10 },
      { type: 'fade', fromClipId: still.id, toClipId: next.id, durationFrames: 10 },
    ]
    const read = vi.spyOn(mediaSync, 'resolvePreviewMediaClockStatus')
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    mountPlaying(timeline, 29)
    const image = host.querySelector('img[src="still.png"]')
    expect(image).toBeTruthy()
    tick(35)
    const layer = () => host.querySelector<HTMLElement>('[data-transition-type]')
    expect(layer()?.dataset.transitionType).toBe('dissolve')
    expect(layer()?.dataset.transitionProgress).toBe('0.500')
    expect(host.querySelector('.workbench-preview-player__video')).toBeNull()
    const [callback] = vi.mocked(window.requestAnimationFrame).mock.calls.at(-1)!
    act(() => callback(1034))
    expect(read.mock.results.at(-1)!.value).toEqual({ kind: 'wall-clock' })
    tick(40)
    expect(host.querySelector('img[src="still.png"]')).toBe(image)
    expect(layer()).toBeNull()
    const standby = host.querySelector('video')
    expect(standby?.dataset.previewStageRole).toBe('standby')
    tick(65)
    expect(layer()?.dataset.transitionType).toBe('fade')
    expect(layer()?.lastElementChild).toHaveProperty('style.opacity', '1')
    expect(host.querySelector('.workbench-preview-player__video')).toBe(standby)
    tick(70)
    expect(host.querySelector('img[src="still.png"]')).toBeNull()
    expect(host.querySelector('.workbench-preview-player__video')).toBe(standby)
  })

  it('keeps a single decoder across continuous splits without seeks or extra play calls', () => {
    const video = [0, 30, 60].map(startFrame => makeVideoClip({
      id: String(startFrame), startFrame, endFrame: startFrame + 30, offsetStartFrame: startFrame,
    }))
    mountPlaying(makeTimeline({ video }))
    const first = host.querySelector('video')!
    const spy = instrumentMediaElement(first, { currentTime: 0.9, paused: false })
    for (const frame of [29, 30, 59, 60, 89]) {
      tick(frame)
      expect(host.querySelectorAll('video')).toHaveLength(1)
      expect(host.querySelector('.workbench-preview-player__video')).toBe(first)
    }
    expect(spy.currentTimeWrites).toEqual([])
    expect(first.play).not.toHaveBeenCalled()
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(5))
    expect(spy.currentTimeWrites).toEqual([5 / 30])
  })

  it.each(['fade', 'dissolve'] as const)('follows the incoming media clock through %s without a seek or rollback', (type) => {
    const from = makeVideoClip({ endFrame: 30 })
    const to = makeVideoClip({ id: 'to', startFrame: 30, endFrame: 90, offsetStartFrame: 30 })
    const next = makeVideoClip({ id: 'next', startFrame: 90, url: 'next.mp4' })
    const timeline = makeTimeline({ video: [from, to, next] })
    timeline.transitions = [{ type, fromClipId: from.id, toClipId: to.id, durationFrames: 12 }]
    const read = vi.spyOn(mediaSync, 'resolvePreviewMediaClockStatus')
    mountPlaying(timeline)
    tick(29)
    let now = performance.now()
    const sampleClock = (elapsedMs = 16) => {
      now += elapsedMs
      const [callback] = vi.mocked(window.requestAnimationFrame).mock.calls.at(-1)!
      act(() => callback(now))
      return read.mock.results.at(-1)!.value
    }
    const [outgoing, incoming] = host.querySelectorAll('video')
    expect(incoming?.dataset.previewStageRole).toBe('standby')
    expect(incoming.currentTime).toBe(1)
    const out = instrumentMediaElement(outgoing, { currentTime: 1, paused: false })
    const spy = instrumentMediaElement(incoming, { currentTime: 1, readyState: 1 })
    const wrapper = incoming.parentElement!
    const layer = wrapper.parentElement!
    expect(sampleClock()).toEqual({ kind: 'media-time', frame: 30 })
    const videos = host.querySelectorAll('video')
    expect(videos).toHaveLength(3)
    expect(videos[0]).toBe(outgoing)
    expect(videos[1]).toBe(incoming)
    expect(videos[2].dataset.previewStageRole).toBe('standby')
    expect(layer.matches('.workbench-preview-transition')).toBe(true)
    expect(layer.style.backgroundColor).toBe('black')
    expect(outgoing.dataset.previewStageRole).toBe('standby')
    expect(outgoing.paused).toBe(true)
    expect(outgoing.pause).toHaveBeenCalledOnce()
    expect(out.currentTimeWrites).toEqual([])
    expect(host.querySelector('.workbench-preview-player__video')).toBe(incoming)
    expect(incoming.dataset.previewStageRole).toBe('visible')
    expect(incoming.play).toHaveBeenCalledOnce()
    // Enough wall time to finish the whole transition must not move a buffering incoming clip.
    expect(sampleClock(400)).toEqual({ kind: 'buffering' })
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(30)
    expect(layer.dataset.transitionProgress).toBe('0.000')
    expect(wrapper.style.opacity).toBe('1')
    expect(outgoing.parentElement!.style.opacity).toBe('1')
    const { bridge } = read.mock.calls.at(-1)![0]
    expect(bridge.clip).toBe(timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === to.id))
    expect(bridge.clipKey).toBe(buildClipPlaybackSyncKey(to, to.url!))
    expect(bridge.video).toBe(incoming)
    spy.setReadyState(2)
    expect(sampleClock()).toEqual({ kind: 'media-time', frame: 30 })
    spy.setRawCurrentTime(39 / 30)
    expect(sampleClock()).toEqual({ kind: 'media-time', frame: 39 })
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(39)
    expect(layer.dataset.transitionProgress).toBe('0.750')
    expect(out.currentTimeWrites).toEqual([])
    expect(wrapper.style.opacity).toBe('1')
    expect(outgoing.parentElement!.style.opacity).toBe(type === 'fade' ? '0' : '0.25')
    if (type === 'fade') expect(layer.querySelector<HTMLElement>(':scope > [aria-hidden="true"]')!.style.opacity).toBe('0.5')
    spy.setRawCurrentTime(42 / 30)
    expect(sampleClock()).toEqual({ kind: 'media-time', frame: 42 })
    expect(host.querySelectorAll('video')).toHaveLength(2)
    expect(host.querySelector('.workbench-preview-player__video')).toBe(incoming)
    expect(host.querySelectorAll('video')[1]).toBe(videos[2])
    expect(outgoing.isConnected).toBe(false)
    expect(wrapper.style.opacity).toBe('1')
    expect(layer.matches('.workbench-preview-transition')).toBe(false)
    expect(layer.dataset.transitionProgress).toBeUndefined()
    expect(layer.dataset.transitionType).toBeUndefined()
    expect(bridge.appliedElement).toBe(incoming)
    spy.setRawCurrentTime(41 / 30)
    expect(sampleClock()).toEqual({ kind: 'media-time', frame: 41 })
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(42)
    spy.setRawCurrentTime(43 / 30)
    sampleClock()
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(43)
    expect(spy.currentTimeWrites).toEqual([])
    expect(incoming.play).toHaveBeenCalledOnce()
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(31))
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(31)
    expect(spy.currentTimeWrites).toEqual([31 / 30])
    expect(bridge.appliedSeekEpoch).toBe(1)
  })

  it('pauses the outgoing video and starts the incoming video in the transition layout commit', () => {
    const from = makeVideoClip({ endFrame: 45 })
    const to = makeVideoClip({ id: 'to', startFrame: 45, endFrame: 90, url: 'to.mp4' })
    const timeline = makeTimeline({ video: [from, to] })
    timeline.transitions = [{ type: 'dissolve', fromClipId: from.id, toClipId: to.id, durationFrames: 15 }]
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    useWorkbenchStore.setState({ timeline, timelinePlayheadFrame: 44, timelinePlaying: true })
    const onLayout = vi.fn()
    function Stage() {
      const frame = useWorkbenchStore(state => state.timelinePlayheadFrame)
      React.useLayoutEffect(() => {
        if (frame !== 45) return
        const layer = host.querySelector<HTMLElement>('[data-transition-type]')!
        onLayout(layer.dataset.transitionProgress, Array.from(layer.querySelectorAll('video'), video => ({
          paused: video.paused, opacity: video.parentElement!.style.opacity,
        })))
      }, [frame])
      return <PreviewStagePlayer timeline={timeline} aspectRatio="16:9" />
    }
    mountStage(<Stage />)
    const [outgoing, incoming] = host.querySelectorAll('video')
    instrumentMediaElement(outgoing, { currentTime: 1.5, paused: false })
    instrumentMediaElement(incoming)
    tick(45)
    expect(onLayout).toHaveBeenNthCalledWith(1, '0.000', [
      { paused: true, opacity: '1' },
      { paused: false, opacity: '1' },
    ])
  })

  it.each(['dissolve', 'fade'] as const)('keeps the playing video opaque and reproduces every %s blend weight', type => {
    const from = makeVideoClip({ endFrame: 45 })
    const to = makeVideoClip({ id: 'to', startFrame: 45, endFrame: 90, url: 'to.mp4' })
    const next = makeVideoClip({ id: 'next', startFrame: 90, url: 'next.mp4' })
    const timeline = makeTimeline({ video: [from, to, next] })
    timeline.transitions = [{ type, fromClipId: from.id, toClipId: to.id, durationFrames: 15 }]
    mountPlaying(timeline, 44)
    const [outgoing, incoming] = host.querySelectorAll('video')
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
    Object.defineProperties(outgoing, { videoWidth: { value: 640 }, videoHeight: { value: 360 } })
    instrumentMediaElement(outgoing, { paused: false })
    instrumentMediaElement(incoming)
    for (let frame = 45; frame < 60; frame++) {
      tick(frame)
      const layer = host.querySelector<HTMLElement>('[data-transition-type]')!
      const [blend] = transitions.resolveTimelineTransitionsAtFrame(timeline, frame)
      const held = outgoing.parentElement!
      const cover = layer.querySelector<HTMLElement>(':scope > [aria-hidden="true"]')
      expect(held.classList.contains('z-[2]')).toBe(true)
      expect(held.style.backgroundColor).toBe('black')
      if (type === 'fade') expect(cover?.classList.contains('z-[1]')).toBe(true)
      const top = Number(held.style.opacity)
      const black = Number(cover?.style.opacity ?? 0)
      expect(top).toBeCloseTo(blend.outgoingOpacity * (1 - blend.incomingOpacity))
      expect((1 - top) * (1 - black)).toBeCloseTo(blend.incomingOpacity)
      expect(incoming.parentElement!.style.opacity).toBe('1')
      expect(layer.querySelectorAll('video')[2].parentElement!.style.opacity).toBe('0')
    }
    expect(incoming.play).toHaveBeenCalledOnce()
    expect(outgoing.paused).toBe(true)
    expect(outgoing.classList.contains('hidden')).toBe(true)
    expect(host.querySelector('canvas')).toMatchObject({ width: 640, height: 360 })
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(outgoing, 0, 0)
    tick(60)
    expect(host.querySelector('canvas')).toBeNull()
    expect(host.querySelector('.workbench-preview-player__video')).toBe(incoming)
    expect(incoming.parentElement!.style.opacity).toBe('1')
  })

  it.each([
    { mediaTime: 29 / 30, expectedDisplayTime: 1000 },
    { mediaTime: 1, expectedDisplayTime: 1000 + 1000 / 30 },
  ])('hands off on the refresh before the out-point with last submitted PTS $mediaTime', (metadata) => {
    const from = makeVideoClip({ endFrame: 240 })
    const to = makeVideoClip({ id: 'to', startFrame: 240, endFrame: 270, url: 'to.mp4' })
    const next = makeVideoClip({ id: 'next', startFrame: 270, url: 'next.mp4' })
    mountPlaying(makeTimeline({ video: [from, to, next] }), 239)
    const [, video] = host.querySelectorAll('video')
    const spy = instrumentMediaElement(video)
    const frames: VideoFrameRequestCallback[] = []
    video.requestVideoFrameCallback = vi.fn(callback => frames.push(callback))
    video.cancelVideoFrameCallback = vi.fn()
    tick(240)
    const sample = (now: number, time: number) => {
      spy.setRawCurrentTime(time)
      const [callback] = vi.mocked(window.requestAnimationFrame).mock.calls.at(-1)!
      act(() => callback(now))
      return useWorkbenchStore.getState().timelinePlayheadFrame
    }
    expect(sample(1000 - 1000 / 60, 29 / 30)).toBe(269)
    frames[0](1000, metadata as VideoFrameCallbackMetadata)
    expect(sample(1000, 0.9834)).toBe(269)
    expect(sample(1000 + 1000 / 60, 0.999)).toBe(270)
    expect(host.querySelector('video')?.getAttribute('src')).toBe(next.url)
    expect(spy.currentTimeWrites).toEqual([])
  })

  it('aligns the exit with submitted frames, discarding old presentations on a backward seek', () => {
    const from = makeVideoClip({ endFrame: 135 })
    const to = makeVideoClip({ id: 'to', startFrame: 135, endFrame: 180, url: 'to.mp4', offsetStartFrame: 30 })
    const timeline = makeTimeline({ video: [from, to] })
    timeline.transitions = [{ type: 'dissolve', fromClipId: from.id, toClipId: to.id, durationFrames: 15 }]
    mountPlaying(timeline, 134)
    const [, incoming] = host.querySelectorAll('video')
    const spy = instrumentMediaElement(incoming, { currentTime: 1 })
    const frames: VideoFrameRequestCallback[] = []
    incoming.requestVideoFrameCallback = vi.fn(callback => frames.push(callback))
    incoming.cancelVideoFrameCallback = vi.fn()
    tick(135)
    const sample = (sourceFrame: number) => {
      spy.setRawCurrentTime(1 + sourceFrame / 30)
      const [callback] = vi.mocked(window.requestAnimationFrame).mock.calls.at(-1)!
      act(() => callback(performance.now()))
      return useWorkbenchStore.getState().timelinePlayheadFrame
    }
    expect(sample(14)).toBe(149)
    expect(frames).toHaveLength(1)
    frames[0](0, { mediaTime: 1.5 } as VideoFrameCallbackMetadata)
    expect(sample(14.45)).toBe(150)
    expect(host.querySelector('[data-transition-type]')).toBeNull()
    expect(incoming.cancelVideoFrameCallback).not.toHaveBeenCalled()
    frames[1](0, { mediaTime: 1 + 16 / 30 } as VideoFrameCallbackMetadata)
    expect(sample(14.98)).toBe(151)
    expect(spy.currentTimeWrites).toEqual([])
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(136))
    expect(incoming.cancelVideoFrameCallback).toHaveBeenCalledWith(3)
    frames[2](0, { mediaTime: 1.6 } as VideoFrameCallbackMetadata)
    expect(sample(1)).toBe(136)
    expect(spy.currentTimeWrites).toEqual([1 + 1 / 30])
    frames[3](0, { mediaTime: 2.5 } as VideoFrameCallbackMetadata)
    expect(sample(44)).toBe(179)
    expect(sample(45)).toBe(180)
  })

  it.each([false, true])('seeks the outgoing clip to its last frame on explicit scrub (playing=%s)', (playing) => {
    const from = makeVideoClip({ endFrame: 30 })
    const to = makeVideoClip({ id: 'to', startFrame: 30, url: 'to.mp4' })
    const timeline = makeTimeline({ video: [from, to] })
    timeline.transitions = [{ type: 'fade', fromClipId: from.id, toClipId: to.id, durationFrames: 12 }]
    mountPlaying(timeline)
    const outgoing = host.querySelector('video')!
    const out = instrumentMediaElement(outgoing, { currentTime: 0.55, paused: false })
    tick(15)
    if (!playing) {
      act(() => useWorkbenchStore.getState().setTimelinePlaying(false))
      expect(out.currentTimeWrites).toEqual([15 / 30])
      out.currentTimeWrites.length = 0
    }
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(35))
    expect(host.querySelector('[data-transition-type] video')).toBe(outgoing)
    expect(outgoing.paused).toBe(true)
    expect(out.currentTimeWrites).toEqual([(from.endFrame - 1) / timeline.fps])
  })

  it.each(['paused', 'element', 'clip', 'seekEpoch'])('still seeks a trimmed outgoing clip when continuity is absent (%s)', (change) => {
    const clip = makeVideoClip({ endFrame: 45, offsetStartFrame: 15 })
    const media = document.createElement('video')
    const previous = change === 'element' ? document.createElement('video') : media
    if (previous !== media) instrumentMediaElement(previous)
    const spy = instrumentMediaElement(media)
    const sync = { clip, media, mediaUrl: clip.url!, fps: 30, seekEpoch: 0, tracker: createMediaPlayheadSyncTracker() }
    syncMediaElementPlayhead({
      ...sync, media: previous, clip: change === 'clip' ? { ...clip, id: 'previous' } : clip,
      playing: change !== 'paused', playheadFrame: 0,
    })
    spy.currentTimeWrites.length = 0
    syncMediaElementPlayhead({
      ...sync, playing: false, playheadFrame: clip.endFrame - 1, preserveCurrentFrameOnPause: true,
      seekEpoch: change === 'seekEpoch' ? 1 : 0,
    })
    expect(spy.currentTimeWrites).toEqual([59 / 30])
  })

  it('advances an image-only transition on wall time with no bound video', () => {
    const from = makeVideoClip({ type: 'image', endFrame: 30, url: 'from.png' })
    const to = makeVideoClip({ type: 'image', id: 'to', startFrame: 30, url: 'to.png' })
    const timeline = makeTimeline({ image: [from, to] })
    timeline.transitions = [{ type: 'fade', fromClipId: from.id, toClipId: to.id, durationFrames: 15 }]
    const read = vi.spyOn(mediaSync, 'resolvePreviewMediaClockStatus')
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    mountPlaying(timeline, 30)
    const [callback] = vi.mocked(window.requestAnimationFrame).mock.calls.at(-1)!
    act(() => callback(1100))
    expect(read.mock.results.at(-1)!.value).toEqual({ kind: 'wall-clock' })
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(33)
    expect(host.querySelector<HTMLElement>('[data-transition-type]')!.dataset.transitionProgress).toBe('0.200')
  })

  it('keeps the same standby across a gap, and clears the clock until promotion', () => {
    const timeline = makeTimeline({ video: [
      makeVideoClip({ endFrame: 10 }),
      makeVideoClip({ id: 'later', startFrame: 20, offsetStartFrame: 10 }),
    ] })
    const read = vi.spyOn(mediaSync, 'resolvePreviewMediaClockStatus')
    mountPlaying(timeline)
    const standby = host.querySelectorAll('video')[1]
    const spy = instrumentMediaElement(standby, { currentTime: 10 / 30 })
    tick(10)
    expect(host.querySelectorAll('video')).toHaveLength(1)
    expect(host.querySelector('video')).toBe(standby)
    expect(host.querySelector('.workbench-preview-player__video')).toBeNull()
    const [callback] = vi.mocked(window.requestAnimationFrame).mock.calls.at(-1)!
    act(() => callback(performance.now()))
    expect(read.mock.results.at(-1)!.value.kind).toBe('wall-clock')
    expect(read.mock.calls.at(-1)![0].bridge.video).toBeNull()
    expect(standby.play).not.toHaveBeenCalled()
    tick(20)
    expect(host.querySelector('.workbench-preview-player__video')).toBe(standby)
    expect(standby.play).toHaveBeenCalledOnce()
    expect(spy.currentTimeWrites).toEqual([])
  })

  it('reports a failed trimmed standby only when promoted, without waiting forever for metadata', async () => {
    vi.spyOn(diagnostics, 'diagnoseVideoPlaybackFailure').mockResolvedValue({
      rawVideoUrl: 'missing.mp4', playbackUrl: 'missing.mp4', mediaErrorCode: 2, mediaErrorMessage: '', probeMessage: 'missing',
    })
    vi.spyOn(diagnostics, 'logVideoPlaybackFailure').mockImplementation(() => undefined)
    mountPlaying(makeTimeline({ video: [
      makeVideoClip({ endFrame: 30 }),
      makeVideoClip({ id: 'lost', url: 'missing.mp4', startFrame: 30, offsetStartFrame: 10 }),
    ] }))
    const standby = host.querySelectorAll('video')[1]
    await act(async () => { standby.dispatchEvent(new Event('error')) })
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(true)
    expect(host.querySelector('[role="alert"]')).toBeNull()
    tick(30)
    expect(host.querySelector('.workbench-preview-player__video')).toBe(standby)
    expect(host.querySelector('[role="alert"]')).toBeTruthy()
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(false)
  })

  it('reports an active play failure even when a non-DOM error is named AbortError', async () => {
    const failure = Object.assign(new Error('decoder failed'), { name: 'AbortError' })
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(failure)
    await act(async () => { mountPlaying(makeTimeline({ video: [makeVideoClip()] })) })
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(false)
    expect(host.querySelector('[role="alert"]')).toBeTruthy()
  })

  it('drops stale outgoing play failures and benign interruptions but stops on active failures', async () => {
    const from = makeVideoClip({ endFrame: 30 })
    const to = makeVideoClip({ id: 'next', url: 'next.mp4', startFrame: 30 })
    const timeline = makeTimeline({ video: [from, to] })
    timeline.transitions = [{ type: 'fade', fromClipId: from.id, toClipId: to.id, durationFrames: 10 }]
    let rejectOutgoing!: (error: Error) => void
    vi.mocked(HTMLMediaElement.prototype.play)
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectOutgoing = reject }))
      .mockRejectedValueOnce(new DOMException('interrupted', 'AbortError'))
    mountPlaying(timeline)
    await act(async () => { tick(30) })
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(true)
    await act(async () => { rejectOutgoing(new Error('stale')) })
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(true)
    expect(host.querySelector('[role="alert"]')).toBeNull()
    act(() => useWorkbenchStore.getState().setTimelinePlaying(false))
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'))
    await act(async () => useWorkbenchStore.getState().setTimelinePlaying(true))
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(false)
    expect(host.querySelector('[role="alert"]')).toBeTruthy()
  })

  it('plays a trimmed cut only after metadata confirms the seek and cancels stale starts', () => {
    const a = makeVideoClip({ endFrame: 90 })
    const b = makeVideoClip({ id: 'b', url: 'nomi-local://b.mp4', startFrame: 90, offsetStartFrame: 30 })
    const c = makeVideoClip({ id: 'c', url: 'nomi-local://c.mp4', startFrame: 300, endFrame: 390, offsetStartFrame: 60 })
    mountPlaying(makeTimeline({ video: [a, b, c] }))
    const video = host.querySelectorAll('video')[1]
    expect(video.currentTime).toBe(1)
    const spy = instrumentMediaElement(video, { readyState: 0 })
    tick(90)
    expect(host.querySelector('.workbench-preview-player__video')).toBe(video)
    expect(spy.currentTimeWrites).toEqual([1])
    expect(video.play).not.toHaveBeenCalled()
    spy.setRawCurrentTime(0)
    spy.setReadyState(1)
    const positions: number[] = []
    vi.mocked(video.play).mockImplementation(async () => { positions.push(video.currentTime) })
    act(() => { video.dispatchEvent(new Event('loadedmetadata')) })
    expect(spy.currentTimeWrites).toEqual([1, 1])
    expect(positions).toEqual([1])

    const next = host.querySelectorAll('video')[1]
    const nextSpy = instrumentMediaElement(next, { readyState: 0 })
    vi.mocked(next.play).mockImplementation(async () => { positions.push(next.currentTime) })
    spy.setReadyState(0)
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(135))
    tick(300)
    spy.setReadyState(1)
    act(() => { video.dispatchEvent(new Event('loadedmetadata')) })
    expect(positions).toEqual([1])
    nextSpy.setReadyState(1)
    act(() => { next.dispatchEvent(new Event('loadedmetadata')) })
    expect(positions).toEqual([1, 2])

    act(() => useWorkbenchStore.getState().setTimelinePlayhead(120))
    const remounted = host.querySelector('video')!
    const pending = instrumentMediaElement(remounted, { readyState: 0 })
    act(() => useWorkbenchStore.getState().setTimelinePlaying(false))
    act(() => { remounted.dispatchEvent(new Event('loadedmetadata')) })
    expect(remounted.play).not.toHaveBeenCalled()
    act(() => useWorkbenchStore.getState().setTimelinePlaying(true))
    unmountStage()
    pending.setReadyState(1)
    remounted.dispatchEvent(new Event('loadedmetadata'))
    expect(remounted.play).not.toHaveBeenCalled()
    expect(positions).toEqual([1, 2])
  })
})
