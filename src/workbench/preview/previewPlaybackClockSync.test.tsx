// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}:${JSON.stringify(params)}` : key,
    }),
  }
})

import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline, resolveActiveClipsAtFrame } from '../../../electron/shared/timeline/timelineMath'
import { createTimelineHistory } from '../history/historyMiddleware'
import type { TimelineClip, TimelineState } from '../../../electron/shared/timeline/timelineTypes'
import * as previewMediaFraming from './previewMediaFraming'
import TimelinePreview from './TimelinePreview'
import { PreviewStagePlayer } from './PreviewWorkspace'
import { usePreviewVideoPlayheadSync } from './usePreviewVideoPlayheadSync'
import { usePreviewBgmPlayback } from './usePreviewBgmPlayback'
import { resolveTimelineFrameFromMediaTime } from '../player/timelinePlayback'
import { createMediaPlayheadSyncTracker, syncMediaElementPlayhead } from './previewMediaSync'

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
      if (track.type === 'video' && clips.video) return { ...track, clips: clips.video }
      if (track.type === 'audio' && clips.audio) return { ...track, clips: clips.audio }
      return track
    }),
    textClips: clips.textClips ?? [],
  }
}

describe('preview iGPU playback clock sync and render isolation', () => {
  let host: HTMLDivElement

  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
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
      const { audioRef } = usePreviewBgmPlayback(audioClip, {
        playing,
        playheadFrame,
        fps: 30,
        volume: 1,
        muted: false,
        seekEpoch,
      })
      exposedAudioRef = audioRef
      return <audio ref={audioRef} src={audioClip.url} />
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

    // Clamping verification for media-time inverse helper.
    expect(resolveTimelineFrameFromMediaTime({ clip: trimmedVideo, mediaTimeSeconds: 0, fps: 30 })).toBe(0)
    expect(resolveTimelineFrameFromMediaTime({ clip: trimmedVideo, mediaTimeSeconds: 99, fps: 30 })).toBe(150)

    act(() => {
      root.unmount()
    })
  })

  it('defers non-zero clip seek onto loadedmetadata when switching to a trimmed clip with readyState === 0', () => {
    const clipA = makeVideoClip({ id: 'clip-a', url: 'nomi-local://a.mp4', startFrame: 0, endFrame: 90, offsetStartFrame: 0 })
    const clipB = makeVideoClip({ id: 'clip-b', url: 'nomi-local://b.mp4', startFrame: 90, endFrame: 180, offsetStartFrame: 30 })
    const videoEl = document.createElement('video')
    const videoSpy = instrumentMediaElement(videoEl, { currentTime: 0, readyState: 4, paused: false })

    function Harness({ clip, frame }: { clip: TimelineClip; frame: number }) {
      const videoRef = React.useRef<HTMLVideoElement | null>(videoEl)
      usePreviewVideoPlayheadSync(videoRef, {
        videoClip: clip,
        videoUrl: clip.url!,
        playheadFrame: frame,
        fps: 30,
        playing: true,
        seekEpoch: 0,
      })
      return null
    }

    const root = createRoot(host)
    act(() => {
      root.render(<Harness clip={clipA} frame={0} />)
    })

    // Switch to Clip B while Chromium has not loaded metadata yet (readyState === 0).
    videoSpy.setReadyState(0)
    videoSpy.currentTimeWrites.length = 0
    act(() => {
      root.render(<Harness clip={clipB} frame={90} />)
    })
    expect(videoSpy.currentTimeWrites).toEqual([1])

    // Simulate Chromium ignoring the readyState=0 write (currentTime reset to 0) then firing loadedmetadata.
    videoSpy.setRawCurrentTime(0)
    videoSpy.setReadyState(1)
    act(() => {
      videoEl.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(videoSpy.currentTimeWrites).toEqual([1, 1])

    act(() => {
      root.unmount()
    })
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
      act(() => {
        for (let frame = 1; frame <= 60; frame += 1) {
          useWorkbenchStore.getState().setTimelinePlayhead(frame, 'playback')
        }
      })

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
