// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const translation = vi.hoisted(() => ({
  t: (key: string, params?: Record<string, unknown>) => params ? `${key}:${JSON.stringify(params)}` : key,
}))
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => translation,
}))

import * as diagnostics from '../../media/videoPlaybackDiagnostics'
import * as transitions from '../timeline/timelineTransition'
import { buildPreviewStageRenderKey } from './previewStageSnapshot'
import { enTimelinePreview, zhTimelinePreview } from '../../i18n/locales/timelinePreview'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline } from '../timeline/kernel/timelineSavedForm'
import { resolveActiveClipsAtFrame } from '../timeline/timelineMath'
import { createTimelineHistory } from '../history/historyMiddleware'
import { savedTrackType, type TimelineClip, type TimelineState } from '../timeline/timelineTypes'
import * as previewMediaFraming from './previewMediaFraming'
import TimelinePreview from './TimelinePreview'
import { PreviewAudioHost } from './PreviewMediaHost'
import { PreviewStagePlayer } from './PreviewWorkspace'
import { usePreviewVideoPlayheadSync } from './usePreviewVideoPlayheadSync'
import { usePreviewBgmPlayback } from './usePreviewBgmPlayback'
import { buildClipPlaybackSyncKey, resolveTimelineFrameFromMediaTime } from '../player/timelinePlayback'
import * as mediaSync from './previewMediaSync'
import { createMediaPlayheadSyncTracker, createPreviewVideoMediaClockBridge, syncMediaElementPlayhead } from './previewMediaSync'

const PLAYBACK_SYNC_CONCEPT_REGISTRY = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'docs/engineering/concept-owners/preview.media-clock-sync.json'), 'utf8'),
) as { allowed_consumers: string[]; write_api: Array<{ path: string; symbol: string }> }

const PLAYBACK_DRIFT_MATRIX = [
  { surface: 'video-main-30fps-400ms-lag', kind: 'video' as const, fps: 30, offsetStartFrame: 0, lagFrames: 12, explicitSeekFrame: 90 },
  { surface: 'video-trimmed-24fps-600ms-lag', kind: 'video' as const, fps: 24, offsetStartFrame: 12, lagFrames: 15, explicitSeekFrame: 72 },
  { surface: 'video-60fps-1200ms-lag', kind: 'video' as const, fps: 60, offsetStartFrame: 30, lagFrames: 72, explicitSeekFrame: 180 },
  { surface: 'audio-bgm-30fps-400ms-lag', kind: 'audio' as const, fps: 30, offsetStartFrame: 0, lagFrames: 12, explicitSeekFrame: 105 },
  { surface: 'audio-bgm-trimmed-60fps-800ms-lag', kind: 'audio' as const, fps: 60, offsetStartFrame: 24, lagFrames: 48, explicitSeekFrame: 150 },
] as const

function makeVideoClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip-video-1',
    type: 'video',
    sourceNodeId: 'node-v1',
    label: 'Shot 1',
    url: 'nomi-local://video-1.mp4',
    startFrame: 0,
    endFrame: 300,
    frameCount: 300,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    ...overrides,
  }
}

function makeAudioClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip-audio-1',
    type: 'audio',
    sourceNodeId: 'node-a1',
    label: 'BGM 1',
    url: 'nomi-local://bgm-1.mp3',
    startFrame: 0,
    endFrame: 300,
    frameCount: 300,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    ...overrides,
  }
}

type MediaSpy = {
  currentTimeWrites: number[]
  volumeWrites: number[]
  mutedWrites: boolean[]
  setRawCurrentTime: (time: number) => void
  setReadyState: (state: number) => void
  setSeeking: (seeking: boolean) => void
  setPaused: (paused: boolean) => void
  setEnded: (ended: boolean) => void
}

function instrumentMediaElement(media: HTMLMediaElement, initial: {
  currentTime?: number
  volume?: number
  muted?: boolean
  readyState?: number
  seeking?: boolean
  paused?: boolean
  ended?: boolean
} = {}): MediaSpy {
  let currentTime = initial.currentTime ?? 0
  let volume = initial.volume ?? 1
  let muted = initial.muted ?? false
  let readyState = initial.readyState ?? 4
  let seeking = initial.seeking ?? false
  let paused = initial.paused ?? true
  let ended = initial.ended ?? false

  const currentTimeWrites: number[] = []
  const volumeWrites: number[] = []
  const mutedWrites: boolean[] = []

  Object.defineProperty(media, 'currentTime', {
    configurable: true,
    get: () => currentTime,
    set: (value: number) => {
      currentTime = value
      currentTimeWrites.push(value)
    },
  })
  Object.defineProperty(media, 'volume', {
    configurable: true,
    get: () => volume,
    set: (value: number) => {
      volume = value
      volumeWrites.push(value)
    },
  })
  Object.defineProperty(media, 'muted', {
    configurable: true,
    get: () => muted,
    set: (value: boolean) => {
      muted = Boolean(value)
      mutedWrites.push(Boolean(value))
    },
  })
  Object.defineProperty(media, 'readyState', {
    configurable: true,
    get: () => readyState,
  })
  Object.defineProperty(media, 'seeking', {
    configurable: true,
    get: () => seeking,
  })
  Object.defineProperty(media, 'paused', {
    configurable: true,
    get: () => paused,
  })
  Object.defineProperty(media, 'ended', {
    configurable: true,
    get: () => ended,
  })
  media.play = vi.fn(() => {
    paused = false
    return Promise.resolve()
  })
  media.pause = vi.fn(() => {
    paused = true
  })

  return {
    currentTimeWrites,
    volumeWrites,
    mutedWrites,
    setRawCurrentTime: (time: number) => { currentTime = time },
    setReadyState: (state: number) => { readyState = state },
    setSeeking: (value: boolean) => { seeking = value },
    setPaused: (value: boolean) => { paused = value },
    setEnded: (value: boolean) => { ended = value },
  }
}

function makeTimeline(clips: {
  image?: TimelineClip[]
  video?: TimelineClip[]
  audio?: TimelineClip[]
  textClips?: TimelineState['textClips']
} = {}): TimelineState {
  const base = createDefaultTimeline()
  return {
    ...base,
    fps: 30,
    playheadFrame: 0,
    tracks: base.tracks.map((track) => {
      return { ...track, clips: clips[savedTrackType(track)] ?? track.clips }
    }),
    textClips: clips.textClips ?? [],
  }
}

describe('preview iGPU playback clock sync and render isolation', () => {
  let host: HTMLDivElement
  let stageRoot: ReturnType<typeof createRoot> | undefined

  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    host = document.createElement('div')
    document.body.appendChild(host)
    const timeline = makeTimeline({ video: [makeVideoClip()], audio: [makeAudioClip()] })
    useWorkbenchStore.setState({
      timeline,
      timelinePlayheadFrame: 0,
      timelinePlayheadSeekEpoch: 0,
      persistedTimelineScale: timeline.scale,
      timelinePlaying: false,
      persistRevision: 0,
      timelineHistory: createTimelineHistory(),
      selectedTimelineClipIds: [],
      selectedTextClipId: '',
    })
  })

  afterEach(() => {
    act(() => stageRoot?.unmount())
    stageRoot = undefined
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('triggers zero video.currentTime and audio.currentTime hard-seek writes on 400ms iGPU decode lag during continuous playback', () => {
    const videoClip = makeVideoClip()
    const audioClip = makeAudioClip()
    const videoEl = document.createElement('video')
    const videoSpy = instrumentMediaElement(videoEl, { currentTime: 0, readyState: 4, paused: false })
    let exposedAudioRef: React.MutableRefObject<HTMLAudioElement | null> | null = null

    function Harness({ playheadFrame, playing, seekEpoch }: { playheadFrame: number; playing: boolean; seekEpoch: number }) {
      const videoRef = React.useRef<HTMLVideoElement | null>(videoEl)
      usePreviewVideoPlayheadSync(videoRef, {
        videoClip,
        videoUrl: videoClip.url!,
        playheadFrame,
        fps: 30,
        playing,
        seekEpoch,
      })
      const { audioRef, audioUrl } = usePreviewBgmPlayback(audioClip, {
        playing,
        playheadFrame,
        fps: 30,
        seekEpoch,
      })
      exposedAudioRef = audioRef
      return (
        <PreviewAudioHost ref={audioRef} clip={audioClip} src={audioUrl} stageRole="visible"
          playing={playing} playheadFrame={playheadFrame} volume={1} muted={false} />
      )
    }

    const root = createRoot(host)
    act(() => {
      root.render(<Harness playheadFrame={0} playing={true} seekEpoch={0} />)
    })

    const audioEl = exposedAudioRef!.current!
    const audioSpy = instrumentMediaElement(audioEl, { currentTime: 0, readyState: 4, paused: false })
    videoSpy.currentTimeWrites.length = 0
    audioSpy.currentTimeWrites.length = 0

    // Simulate 400ms+ (15 frames = 0.5s @ 30fps) of iGPU decode lag while playback is continuous:
    // media stays at 0.0s while playhead advances, with seekEpoch unchanged.
    act(() => {
      for (let frame = 1; frame <= 15; frame += 1) {
        root.render(<Harness playheadFrame={frame} playing={true} seekEpoch={0} />)
      }
    })

    expect(videoSpy.currentTimeWrites).toEqual([])
    expect(audioSpy.currentTimeWrites).toEqual([])

    // Explicit user seek while playing (seekEpoch increments) MUST immediately seek both <video> and <audio>.
    act(() => {
      root.render(<Harness playheadFrame={90} playing={true} seekEpoch={1} />)
    })

    expect(videoSpy.currentTimeWrites).toEqual([3])
    expect(audioSpy.currentTimeWrites).toEqual([3])

    act(() => {
      root.unmount()
    })
  })

  it('drives playheadFrame from video.currentTime during active playback, pauses wall-clock while buffering, and seeks immediately on explicit user scrub/step', () => {
    let rafCallback: FrameRequestCallback | null = null
    let nowMs = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallback = cb
      return 1
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)

    // Trimmed video clip: starts at source offset 15 frames (0.5s), plays [0, 150) on timeline.
    const trimmedVideo = makeVideoClip({ startFrame: 0, endFrame: 150, frameCount: 300, offsetStartFrame: 15 })
    const bgmAudio = makeAudioClip({ startFrame: 0, endFrame: 150, frameCount: 150 })
    const timeline = makeTimeline({ video: [trimmedVideo], audio: [bgmAudio] })
    useWorkbenchStore.setState({
      timeline,
      timelinePlayheadFrame: 0,
      timelinePlayheadSeekEpoch: 0,
      timelinePlaying: false,
    })

    const root = createRoot(host)
    act(() => {
      root.render(<PreviewStagePlayer timeline={timeline} aspectRatio="16:9" />)
    })

    const videoEl = host.querySelector('video') as HTMLVideoElement
    const audioEl = host.querySelector('audio') as HTMLAudioElement
    const videoSpy = instrumentMediaElement(videoEl, { currentTime: 0.5, readyState: 1, seeking: false, paused: true })
    const audioSpy = instrumentMediaElement(audioEl, { currentTime: 0, readyState: 4, seeking: false, paused: true })

    // Start playing while video is still buffering (readyState = 1).
    act(() => {
      useWorkbenchStore.getState().setTimelinePlaying(true)
    })
    videoSpy.currentTimeWrites.length = 0
    audioSpy.currentTimeWrites.length = 0

    // 400ms of wall-clock time elapses while iGPU is buffering (readyState < 2):
    // playhead MUST stay paused at frame 0 and trigger ZERO hard seeks!
    nowMs = 1400
    act(() => {
      rafCallback?.(nowMs)
    })
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(0)
    expect(videoSpy.currentTimeWrites).toEqual([])
    expect(audioSpy.currentTimeWrites).toEqual([])

    // Video finishes buffering and starts decoding at 0.5s -> 1.5s (30 timeline frames = 1.0s into trimmed clip).
    videoSpy.setReadyState(4)
    videoSpy.setPaused(false)
    videoSpy.setRawCurrentTime(1.5)
    nowMs = 1850 // 450ms wall-clock jump — still driven solely by video.currentTime!
    act(() => {
      rafCallback?.(nowMs)
    })
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(30)
    expect(useWorkbenchStore.getState().timelinePlayheadSeekEpoch).toBe(0)
    expect(videoSpy.currentTimeWrites).toEqual([])
    expect(audioSpy.currentTimeWrites).toEqual([])

    // Video lags 400ms behind wall-clock (video.currentTime only moves to 1.6s = frame 33 while wall-clock jumps +400ms).
    videoSpy.setRawCurrentTime(1.6)
    nowMs = 2250
    act(() => {
      rafCallback?.(nowMs)
    })
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(33)
    expect(videoSpy.currentTimeWrites).toEqual([])
    expect(audioSpy.currentTimeWrites).toEqual([])

    // Explicit user scrub to frame 90 while playing -> seekEpoch increments -> BOTH <video> and <audio> seek immediately!
    act(() => {
      useWorkbenchStore.getState().setTimelinePlayhead(90)
    })
    expect(useWorkbenchStore.getState().timelinePlayheadSeekEpoch).toBe(1)
    expect(videoSpy.currentTimeWrites).toEqual([(15 + 90) / 30])
    expect(audioSpy.currentTimeWrites).toEqual([90 / 30])

    // Explicit +1 frame step button click while playing -> seeks immediately by +1 frame from live frame 90 -> 91!
    const nextFrameBtn = host.querySelector('button[aria-label="timelinePreview.nextFrame"]') as HTMLButtonElement
    expect(nextFrameBtn).toBeTruthy()
    act(() => {
      nextFrameBtn.click()
    })
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(91)
    expect(useWorkbenchStore.getState().timelinePlayheadSeekEpoch).toBe(2)
    expect(videoSpy.currentTimeWrites).toEqual([3.5, (15 + 91) / 30])

    // Explicit backward scrubs change the store first. The handoff guard must follow the new frame.
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(12))
    expect(videoSpy.currentTimeWrites.at(-1)).toBe((15 + 12) / 30)
    expect(audioSpy.currentTimeWrites.at(-1)).toBe(12 / 30)
    videoSpy.setRawCurrentTime((15 + 13) / 30)
    act(() => rafCallback?.(nowMs + 40))
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(13)

    // Clamping verification for media-time inverse helper.
    expect(resolveTimelineFrameFromMediaTime({ clip: trimmedVideo, mediaTimeSeconds: 0, fps: 30 })).toBe(0)
    expect(resolveTimelineFrameFromMediaTime({ clip: trimmedVideo, mediaTimeSeconds: 99, fps: 30 })).toBe(150)

    act(() => {
      root.unmount()
    })
  })

  function mountPlaying(timeline: TimelineState, timelinePlayheadFrame = 0) {
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    useWorkbenchStore.setState({ timeline, timelinePlayheadFrame, timelinePlaying: true })
    const root = createRoot(host)
    act(() => root.render(<PreviewStagePlayer timeline={timeline} aspectRatio="16:9" />))
    stageRoot = root
  }

  const tick = (frame: number) => act(() => useWorkbenchStore.getState().setTimelinePlayhead(frame, 'playback'))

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
    expect(layer.classList.contains(type === 'fade' ? 'bg-black' : 'bg-[var(--nomi-paper)]')).toBe(true)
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
    expect(bridge.clip).toBe(to)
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
    if (type === 'fade') expect(layer.querySelector<HTMLElement>('.bg-black')!.style.opacity).toBe('0.5')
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
    const root = createRoot(host)
    stageRoot = root
    act(() => root.render(<Stage />))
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
      const cover = layer.querySelector<HTMLElement>('.bg-black')
      expect(held.classList.contains('z-[2]')).toBe(true)
      expect(held.classList.contains('bg-[var(--nomi-paper)]')).toBe(true)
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
    act(() => stageRoot?.unmount())
    stageRoot = undefined
    pending.setReadyState(1)
    remounted.dispatchEvent(new Event('loadedmetadata'))
    expect(remounted.play).not.toHaveBeenCalled()
    expect(positions).toEqual([1, 2])
  })

  it.each(['video', 'audio'] as const)('skips only seamless %s cuts and advances the bridge', (kind) => {
    const media = document.createElement(kind)
    const spy = instrumentMediaElement(media, { currentTime: 0.5 })
    const bridge = kind === 'video' ? createPreviewVideoMediaClockBridge() : undefined
    const tracker = createMediaPlayheadSyncTracker()
    const clip = (startFrame: number, offsetStartFrame: number) =>
      (kind === 'video' ? makeVideoClip : makeAudioClip)({ id: String(startFrame), startFrame, endFrame: startFrame + 30, offsetStartFrame })
    const sync = (clip: TimelineClip, seekEpoch = 0, mediaUrl = clip.url!) =>
      syncMediaElementPlayhead({ media, clip, mediaUrl, playheadFrame: clip.startFrame, fps: 30, playing: true, tracker, seekEpoch, bridge })
    sync(clip(0, 15))
    sync(clip(30, 45))
    expect(spy.currentTimeWrites).toEqual([])
    expect(tracker.clip?.id).toBe('30')
    if (bridge) expect(bridge.appliedClipKey).toBe(tracker.clipKey)
    sync(clip(60, 75), 1)
    sync(clip(90, 120), 1)
    sync(clip(121, 150), 1)
    sync(clip(151, 180), 1, 'other')
    expect(spy.currentTimeWrites).toEqual([2.5, 4, 5, 6])
  })

  it('caches only the current playback interval and skips empty transition resolution', () => {
    const timeline = makeTimeline({ video: [makeVideoClip({ endFrame: 30 })] })
    const readTracks = vi.fn(() => timeline.tracks)
    const watched = { ...timeline, get tracks() { return readTracks() } }
    const resolve = vi.spyOn(transitions, 'resolveTimelineTransitionsAtFrame')
    const key = (playheadFrame: number, playing = true) =>
      buildPreviewStageRenderKey({ timeline: watched, playheadFrame, playing, seekEpoch: 0 })
    const first = key(0)
    expect(readTracks).toHaveBeenCalled()
    readTracks.mockClear()
    expect(key(29)).toBe(first)
    expect(key(3, false)).toBe('paused|0|3')
    expect(readTracks).not.toHaveBeenCalled()
    expect(key(30)).not.toBe(first)
    expect(key(29)).toBe(first)
    expect(resolve).not.toHaveBeenCalled()
  })

  it('ramps main video and BGM gain in both directions without stage renders', () => {
    const audio = { fadeInFrames: 12, fadeOutFrames: 12 }
    const render = vi.spyOn(previewMediaFraming, 'framingToMediaStyle')
    mountPlaying(makeTimeline({ video: [makeVideoClip({ audio })], audio: [makeAudioClip({ audio })] }))
    const media = [...host.querySelectorAll<HTMLMediaElement>('video,audio')]
    expect(media.map(m => m.volume)).toEqual([0, 0])
    render.mockClear()
    for (const [frame, gain] of [[3, 0.25], [12, 1], [294, 0.5]]) {
      tick(frame)
      expect(media.map(m => m.volume)).toEqual([gain, gain])
    }
    expect(render).not.toHaveBeenCalled()
    const toggle = () => act(() => host.querySelector<HTMLButtonElement>('button[aria-label^="timelinePreview."][aria-label$="mute"]')!.click())
    toggle()
    expect(media.map(m => m.volume)).toEqual([0, 0])
    toggle()
    expect(media.map(m => m.volume)).toEqual([0.5, 0.5])
  })

  it.each(['fade', 'dissolve'] as const)('animates %s without renders and scrubs exactly when paused', (type) => {
    const kind = type === 'fade' ? 'video' : 'image'
    const from = makeVideoClip({ type: kind, endFrame: 30 })
    const to = makeVideoClip({ type: kind, id: 'to', startFrame: 30, audio: { fadeInFrames: 12 } })
    const timeline = makeTimeline({ [kind]: [from, to] })
    timeline.transitions = [{ type, fromClipId: from.id, toClipId: to.id, durationFrames: 12 }]
    const render = vi.spyOn(previewMediaFraming, 'framingToMediaStyle')
    mountPlaying(timeline, 29)
    tick(30)
    const layer = host.querySelector<HTMLElement>('[data-transition-type]')!
    expect(layer.dataset.transitionType).toBe(type)
    expect(layer.querySelectorAll(kind === 'video' ? 'video' : 'img')).toHaveLength(2)
    const check = (frame: number) => {
      const [expected] = transitions.resolveTimelineTransitionsAtFrame(timeline, frame)
      expect(layer.dataset.transitionProgress).toBe(expected.progress.toFixed(3))
      const opacities = [...layer.children].map(child => Number((child as HTMLElement).style.opacity))
      expect(opacities).toEqual(kind === 'video'
        ? [expected.outgoingOpacity, 1, 1 - expected.incomingOpacity]
        : [expected.outgoingOpacity, expected.incomingOpacity])
      if (kind === 'video') expect(layer.querySelectorAll('video')[1].volume).toBe(expected.progress)
    }
    render.mockClear()
    const resolve = vi.spyOn(transitions, 'resolveTimelineTransitionsAtFrame')
    for (const frame of [33, 36, 39]) {
      resolve.mockClear()
      tick(frame)
      expect(resolve).not.toHaveBeenCalled()
      check(frame)
    }
    expect(render).not.toHaveBeenCalled()
    // Pause and scrub back to the last React render. Its props still say 0.000, the DOM says 0.750.
    act(() => {
      useWorkbenchStore.getState().setTimelinePlaying(false)
      useWorkbenchStore.getState().setTimelinePlayhead(30)
    })
    check(30)
    for (const frame of [36, 37, 36]) {
      act(() => useWorkbenchStore.getState().setTimelinePlayhead(frame))
      check(frame)
    }
    act(() => useWorkbenchStore.getState().setTimelinePlaying(true))
    tick(42)
    expect(host.querySelector('[data-transition-type]')).toBeNull()
    expect(host.contains(layer)).toBe(kind === 'video')
  })

  it('isolates PreviewTimecode updates so PreviewStagePlayer skips per-frame re-renders and avoids redundant video.volume writes', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 640,
      height: 360,
      top: 0,
      left: 0,
      right: 640,
      bottom: 360,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    const videoClip = makeVideoClip({ startFrame: 0, endFrame: 300 })
    const timeline = makeTimeline({
      video: [videoClip],
      textClips: [{ id: 'sub-1', style: 'caption', text: 'Hello', startFrame: 90, endFrame: 150 }],
    })
    useWorkbenchStore.setState({
      timeline,
      timelinePlayheadFrame: 0,
      timelinePlayheadSeekEpoch: 0,
      timelinePlaying: true,
    })

    const framingSpy = vi.spyOn(previewMediaFraming, 'framingToMediaStyle')
    const t = vi.spyOn(translation, 't')
    const calls = (key: string) => t.mock.calls.filter(([name]) => name === key).length

    const root = createRoot(host)
    try {
      act(() => {
        root.render(<PreviewStagePlayer timeline={timeline} aspectRatio="16:9" />)
      })

      const videoEl = host.querySelector('video') as HTMLVideoElement
      expect(videoEl).toBeTruthy()
      expect(videoEl.getAttribute('preload')).toBe('auto')
      expect(videoEl.className).not.toContain('will-change-transform')
      expect(videoEl.style.transform).toBe('')

      const videoSpy = instrumentMediaElement(videoEl, { currentTime: 0, volume: 1, muted: false, readyState: 4, paused: false })
      const framingCallsAfterMount = framingSpy.mock.calls.length

      // Advance 60 playback frames inside the same clip before the text clip starts (frames 1..60):
      // PreviewStagePlayer / TimelinePreview MUST NOT re-render (0 extra TimelinePreview renders),
      // while the isolated PreviewTimecode leaf updates to 2.0s!
      const controls = calls('timelinePreview.controls')
      const timecode = host.querySelector<HTMLElement>('.tabular-nums')!
      const width = timecode.style.width
      for (let frame = 3; frame <= 60; frame += 3) tick(frame)
      expect(calls('timelinePreview.timeSummary')).toBe(1)
      expect(timecode.classList.contains('[contain:strict]')).toBe(true)
      expect(width).toContain('ch')
      expect(timecode.style.width).toBe(width)
      expect(framingSpy.mock.calls.length).toBe(framingCallsAfterMount)
      expect(videoSpy.volumeWrites).toEqual([])
      expect(videoSpy.mutedWrites).toEqual([])
      expect(videoSpy.currentTimeWrites).toEqual([])
      expect(host.textContent).toContain('"current":"2.0"')
      expect(host.textContent).not.toContain('Hello')

      // Cross into the text clip at frame 90: discrete stage state changes -> stage mounts subtitle,
      // and STILL performs 0 redundant video.volume / video.muted / video.currentTime writes!
      act(() => {
        useWorkbenchStore.getState().setTimelinePlayhead(90, 'playback')
      })

      expect(framingSpy.mock.calls.length).toBeGreaterThan(framingCallsAfterMount)
      expect(host.textContent).toContain('Hello')
      expect(videoSpy.volumeWrites).toEqual([])
      expect(videoSpy.mutedWrites).toEqual([])
      expect(videoSpy.currentTimeWrites).toEqual([])
      expect(calls('timelinePreview.controls')).toBe(controls)
      tick(150)
      expect(host.textContent).not.toContain('Hello')
      const longer = makeTimeline({ video: [makeVideoClip({ endFrame: 600 })] })
      act(() => root.render(<PreviewStagePlayer timeline={longer} aspectRatio="16:9" />))
      expect(calls('timelinePreview.timeSummary')).toBe(2)
      expect(timecode.textContent).toContain('"total":"20.0"')
      t.mockRestore()
      for (const locale of [zhTimelinePreview, enTimelinePreview]) {
        const localized = vi.spyOn(translation, 't').mockImplementation((key, params) =>
          key === 'timelinePreview.timeSummary' ? locale.timeSummary.replace('{{current}}', String(params?.current)).replace('{{total}}', String(params?.total)) : key)
        tick(useWorkbenchStore.getState().timelinePlayheadFrame + 3)
        expect(localized).toHaveBeenCalledTimes(1)
        expect(timecode.textContent).toBe(locale === zhTimelinePreview ? '5.1s / 20.0s' : '5.2s / 20.0s')
        localized.mockRestore()
      }
    } finally {
      act(() => {
        root.unmount()
      })
    }
  })

  it('attaches will-change-transform and inline transform only when video framing is non-identity, and writes video.volume only when changed', () => {
    const transformedClip = makeVideoClip({
      framing: { fit: 'contain', scale: 1.25, offsetX: 0.1, offsetY: 0 },
    })
    const timeline = makeTimeline({ video: [transformedClip] })
    useWorkbenchStore.setState({ timeline, timelinePlayheadFrame: 0, timelinePlaying: false })

    const root = createRoot(host)
    act(() => {
      root.render(
        <TimelinePreview
          activeClips={resolveActiveClipsAtFrame(timeline, 0)}
          aspectRatio="16:9"
          fps={30}
          playheadFrame={0}
          timeline={timeline}
        />,
      )
    })

    const videoEl = host.querySelector('video') as HTMLVideoElement
    expect(videoEl.getAttribute('preload')).toBe('auto')
    expect(videoEl.className).toContain('will-change-transform')
    expect(videoEl.style.transform).toContain('scale(1.25)')

    const videoSpy = instrumentMediaElement(videoEl, { currentTime: 0, volume: 1, muted: false, readyState: 4, paused: true })
    // Re-render unchanged volume frames -> 0 writes.
    act(() => {
      for (let frame = 1; frame <= 10; frame += 1) {
        root.render(
          <TimelinePreview
            activeClips={resolveActiveClipsAtFrame(timeline, frame)}
            aspectRatio="16:9"
            fps={30}
            playheadFrame={frame}
            timeline={timeline}
          />,
        )
      }
    })
    expect(videoSpy.volumeWrites).toEqual([])
    expect(videoSpy.mutedWrites).toEqual([])

    // Clicking mute button MUST write video.volume = 0 and video.muted = true once.
    const muteBtn = host.querySelector('button[aria-label="timelinePreview.mute"]') as HTMLButtonElement
    act(() => {
      muteBtn.click()
    })
    expect(videoSpy.volumeWrites).toEqual([0])
    expect(videoSpy.mutedWrites).toEqual([true])

    act(() => {
      root.unmount()
    })
  })

  it.each(PLAYBACK_DRIFT_MATRIX)(
    'class matrix [$surface]: never drift-seeks during continuous playback and seeks immediately on explicit epoch change',
    ({ kind, fps, offsetStartFrame, lagFrames, explicitSeekFrame }) => {
      const clip = kind === 'video'
        ? makeVideoClip({ offsetStartFrame, endFrame: 360, frameCount: 400 })
        : makeAudioClip({ offsetStartFrame, endFrame: 360, frameCount: 400 })
      const media = document.createElement(kind)
      const initialTime = offsetStartFrame / fps
      const spy = instrumentMediaElement(media, { currentTime: initialTime, readyState: 4, paused: false })
      const tracker = createMediaPlayheadSyncTracker()

      // Initial play start aligns at frame 0.
      syncMediaElementPlayhead({
        media,
        clip,
        mediaUrl: clip.url!,
        playheadFrame: 0,
        fps,
        playing: true,
        seekEpoch: 0,
        tracker,
      })
      spy.currentTimeWrites.length = 0

      // Continuous playback ticks lag far past 0.3s while seekEpoch stays 0 -> ZERO hard-seek writes.
      for (let frame = 1; frame <= lagFrames; frame += 1) {
        syncMediaElementPlayhead({
          media,
          clip,
          mediaUrl: clip.url!,
          playheadFrame: frame,
          fps,
          playing: true,
          seekEpoch: 0,
          tracker,
        })
      }
      expect(spy.currentTimeWrites).toEqual([])

      // Explicit seekEpoch bump -> immediate seek to exact target media time.
      syncMediaElementPlayhead({
        media,
        clip,
        mediaUrl: clip.url!,
        playheadFrame: explicitSeekFrame,
        fps,
        playing: true,
        seekEpoch: 1,
        tracker,
      })
      expect(spy.currentTimeWrites).toEqual([(offsetStartFrame + explicitSeekFrame) / fps])
    },
  )

  it('class census: every registered consumer in preview.media-clock-sync registry exists and contains zero legacy 0.3s drift threshold', () => {
    expect(PLAYBACK_SYNC_CONCEPT_REGISTRY.allowed_consumers.length).toBeGreaterThanOrEqual(7)
    for (const consumerRelPath of PLAYBACK_SYNC_CONCEPT_REGISTRY.allowed_consumers) {
      const fullPath = path.resolve(process.cwd(), consumerRelPath)
      expect(fs.existsSync(fullPath)).toBe(true)
      const source = fs.readFileSync(fullPath, 'utf8')
      expect(source).not.toMatch(/playing\s*\?\s*0\.3\s*:\s*0\.04/)
    }
  })
})
