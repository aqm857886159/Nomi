import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, vi } from 'vitest'
import { useWorkbenchStore } from '../../workbenchStore'
import { loadTimeline, type KernelTimeline } from '../../timeline/kernel/timelineSavedForm'
import { createTimelineHistory } from '../../history/historyMiddleware'
import type { TimelineClip, TimelineState } from '../../timeline/timelineTypes'
import { PreviewStagePlayer } from '../PreviewWorkspace'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const translation = vi.hoisted(() => ({
  t: (key: string, params?: Record<string, unknown>) => params ? `${key}:${JSON.stringify(params)}` : key,
}))
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => translation,
}))

export { translation }

export function makeVideoClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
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

export function makeAudioClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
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

export function instrumentMediaElement(media: HTMLMediaElement, initial: {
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

export function makeTimeline(clips: {
  image?: TimelineClip[]
  video?: TimelineClip[]
  audio?: TimelineClip[]
  textClips?: TimelineState['textClips']
} = {}): KernelTimeline {
  const tracks = (['image', 'video', 'audio'] as const).map((type) => ({ id: `${type}Track`, type, clips: clips[type] ?? [] }))
  return loadTimeline({ fps: 30, tracks, textClips: clips.textClips ?? [] }).timeline
}

export let host: HTMLDivElement
let stageRoot: ReturnType<typeof createRoot> | undefined

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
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
  })
})

afterEach(() => {
  unmountStage()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

export function mountPlaying(timeline: KernelTimeline, timelinePlayheadFrame = 0) {
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  useWorkbenchStore.setState({ timeline, timelinePlayheadFrame, timelinePlaying: true })
  mountStage(React.createElement(PreviewStagePlayer, { timeline, aspectRatio: '16:9' }))
}

export const tick = (frame: number) => act(() => useWorkbenchStore.getState().setTimelinePlayhead(frame, 'playback'))

/** 链接失效得很快：播放器刚拿到地址就报错，这时还没进页面，React 接不到这个事件；`error` 一直留在元素上。 */
export function videosFailBeforeEnteringPage(): void {
  const make = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    const element = make(tag)
    if (!(element instanceof HTMLVideoElement)) return element
    Object.defineProperty(element, 'error', { configurable: true, value: { code: 4, message: '' } })
    const setAttribute = element.setAttribute.bind(element)
    element.setAttribute = (name, value) => {
      setAttribute(name, value)
      if (name === 'src' && !element.isConnected) element.dispatchEvent(new Event('error'))
    }
    return element
  }) as typeof document.createElement)
}

export function mountStage(element: React.ReactNode) {
  const root = createRoot(host)
  act(() => root.render(React.createElement(MantineProvider, null, element)))
  stageRoot = root
}

export function unmountStage() {
  act(() => stageRoot?.unmount())
  stageRoot = undefined
}
