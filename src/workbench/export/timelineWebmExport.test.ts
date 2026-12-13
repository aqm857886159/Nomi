// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TimelineClip, TimelineState, TimelineTransition } from '../../../electron/shared/timeline/timelineTypes'
import { drawTimelineFrame, exportTimelineToWebm, renderTimelineFrame } from './timelineWebmExport'

type DrawRecord = { source: string; alpha: number }

function clip(id: string, startFrame: number, endFrame: number): TimelineClip {
  return {
    id,
    type: 'image',
    sourceNodeId: `node-${id}`,
    label: id,
    startFrame,
    endFrame,
    frameCount: endFrame - startFrame,
    offsetStartFrame: 0,
    offsetEndFrame: endFrame - startFrame,
    url: `asset://${id}`,
  }
}

function timeline(transition: TimelineTransition): TimelineState {
  return {
    version: 1,
    fps: 30,
    scale: 1,
    playheadFrame: 0,
    tracks: [
      { id: 'imageTrack', type: 'image', label: 'Image', clips: [clip('a', 0, 30), clip('b', 30, 60)] },
      { id: 'videoTrack', type: 'video', label: 'Video', clips: [] },
      { id: 'audioTrack', type: 'audio', label: 'Audio', clips: [] },
    ],
    textClips: [],
    transitions: [transition],
  }
}

function renderFrame(state: TimelineState, frame: number): { fills: string[]; draws: DrawRecord[] } {
  const fills: string[] = []
  const draws: DrawRecord[] = []
  const context = {
    fillStyle: '',
    globalAlpha: 1,
    clearRect: () => undefined,
    fillRect(this: { fillStyle: string }) {
      fills.push(String(this.fillStyle))
    },
    save: () => undefined,
    restore: () => undefined,
    drawImage(this: { globalAlpha: number }, source: { id: string }) {
      draws.push({ source: source.id, alpha: this.globalAlpha })
    },
  } as unknown as CanvasRenderingContext2D
  const image = (id: string) => ({ id, naturalWidth: 1920, naturalHeight: 1080 }) as unknown as HTMLImageElement

  drawTimelineFrame({
    context,
    timeline: state,
    frame,
    size: { width: 320, height: 180 },
    background: '#ffffff',
    assets: {
      images: new Map([
        ['asset://a', image('a')],
        ['asset://b', image('b')],
      ]),
      videos: new Map(),
    },
  })

  return { fills, draws }
}

describe('drawTimelineFrame transition parity', () => {
  it('composites the held outgoing frame and incoming frame for dissolve', () => {
    const rendered = renderFrame(timeline({ fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 10 }), 35)

    expect(rendered.fills).toEqual(['#ffffff', '#ffffff'])
    expect(rendered.draws).toEqual([
      { source: 'a', alpha: 1 },
      { source: 'b', alpha: 0.5 },
    ])
  })

  it('renders the black midpoint for fade-through-black', () => {
    const rendered = renderFrame(timeline({ fromClipId: 'a', toClipId: 'b', type: 'fade', durationFrames: 10 }), 35)

    expect(rendered.fills).toEqual(['#ffffff', '#000000'])
    expect(rendered.draws).toEqual([])
  })

  it('keeps unsupported authored transitions as hard cuts', () => {
    const rendered = renderFrame(
      timeline({ fromClipId: 'a', toClipId: 'b', type: 'match_cut', durationFrames: 10 }),
      35,
    )

    expect(rendered.fills).toEqual(['#ffffff'])
    expect(rendered.draws).toEqual([{ source: 'b', alpha: 1 }])
  })
})

describe('exportTimelineToWebm cancellation', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('stops MediaRecorder immediately on AbortSignal without auto-downloading partial WebM', async () => {
    let stopHandler: (() => void) | null = null
    const stopSpy = vi.fn(() => { stopHandler?.() })
    const stopTrackSpy = vi.fn()
    class FakeMediaRecorder {
      static isTypeSupported = () => true
      state: 'inactive' | 'recording' = 'inactive'
      mimeType = 'video/webm'
      ondataavailable: ((e: { data: Blob }) => void) | null = null
      onerror: (() => void) | null = null
      set onstop(cb: (() => void) | null) { stopHandler = cb }
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        stopSpy()
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
    const fakeContext = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      globalAlpha: 1,
      clearRect: () => undefined,
      fillRect: () => undefined,
      fillText: () => undefined,
      measureText: () => ({ width: 20 }),
      beginPath: () => undefined,
      roundRect: () => undefined,
      moveTo: () => undefined,
      arcTo: () => undefined,
      closePath: () => undefined,
      fill: () => undefined,
      stroke: () => undefined,
      save: () => undefined,
      restore: () => undefined,
      drawImage: () => undefined,
    }
    const createElementOrig = document.createElement.bind(document)
    const anchorClickSpy = vi.fn()
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName === 'canvas') {
        const canvas = createElementOrig('canvas')
        Object.defineProperty(canvas, 'getContext', { value: () => fakeContext })
        Object.defineProperty(canvas, 'captureStream', { value: () => ({ getTracks: () => [{ stop: stopTrackSpy }] }) })
        return canvas
      }
      if (tagName === 'a') {
        const a = createElementOrig('a')
        a.click = anchorClickSpy
        return a
      }
      return createElementOrig(tagName)
    }) as typeof document.createElement)

    const textOnlyTimeline: TimelineState = {
      version: 1,
      fps: 10,
      scale: 1,
      playheadFrame: 0,
      tracks: [],
      textClips: [{ id: 't1', text: 'Hello', style: 'caption', startFrame: 0, endFrame: 50 }],
      transitions: [],
    }
    const controller = new AbortController()
    let seenFrames = 0
    const exportPromise = exportTimelineToWebm({
      timeline: textOnlyTimeline,
      aspectRatio: '16:9',
      autoDownload: true,
      signal: controller.signal,
      onProgress: (p) => {
        if (p.status === 'recording') {
          seenFrames += 1
          if (seenFrames >= 2) controller.abort()
        }
      },
    })

    await expect(exportPromise).rejects.toMatchObject({ name: 'ExportCancelledError' })
    expect(stopSpy).toHaveBeenCalledTimes(1)
    expect(stopTrackSpy).toHaveBeenCalledTimes(1)
    expect(anchorClickSpy).not.toHaveBeenCalled()
  })
})

describe('bounded single-frame readback', () => {
  const videoTimeline = (fps: number) => {
    const state = timeline({ fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 10 })
    state.fps = fps
    state.tracks[1].clips = [...state.tracks[0].clips, clip('inactive', 60, 90)].map(c => ({ ...c, type: 'video' }))
    state.tracks[0].clips = []
    return state
  }

  function media(mode: 'ready' | 'stalled' | 'missing' = 'ready') {
    const draws: string[] = []
    const seeks: number[] = []
    const sources: string[] = []
    const ctx = {
      save() {}, restore() {}, clearRect() {}, fillRect() {},
      beginPath() {}, moveTo() {}, arcTo() {}, closePath() {}, stroke() {}, fill() {},
      measureText: () => ({ width: 20 }), fillText: (text: string) => draws.push(text),
      drawImage: (source: { src: string }) => draws.push(source.src),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      callback(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }))
    })
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: HTMLVideoElement) {
      if (!this.hasAttribute('src')) return
      sources.push(this.src)
      let currentTime = 0
      Object.defineProperties(this, {
        videoWidth: { value: 640 }, videoHeight: { value: 360 },
        readyState: { value: mode === 'missing' ? 1 : 2 },
        requestVideoFrameCallback: { value: () => 1 },
        currentTime: { get: () => currentTime, set: (time: number) => {
          currentTime = time
          seeks.push(time)
          if (mode !== 'stalled') queueMicrotask(() => this.dispatchEvent(new Event('seeked')))
        } },
      })
      this.dispatchEvent(new Event('loadedmetadata'))
    })
    vi.stubGlobal('VideoFrame', class {
      displayWidth = 640
      displayHeight = 360
      src: string
      constructor(video: HTMLVideoElement) { this.src = video.src }
      close() {}
    })
    return { draws, sources, seeks }
  }

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([30, 60])('seeks adjacent frames, including zero, at %i fps', async fps => {
    const { seeks, draws } = media()
    for (const frame of [0, 1]) await renderTimelineFrame(videoTimeline(fps), frame, '16:9', new AbortController().signal)
    expect(seeks.map(time => Math.floor(time * fps))).toEqual([0, 1])
    expect(draws).toEqual(['asset://a', 'asset://a'])
  })

  it('loads only transition endpoints and the visible image underneath', async () => {
    const { sources, seeks, draws } = media()
    vi.stubGlobal('Image', class extends EventTarget {
      naturalWidth = 32
      naturalHeight = 32
      get src() { return 'image' }
      set src(_value: string) { this.dispatchEvent(new Event('load')) }
      removeAttribute() {}
    })
    const state = videoTimeline(30)
    state.tracks[0].clips = [clip('under', 0, 60)]
    await renderTimelineFrame(state, 35, '16:9', new AbortController().signal)
    expect(sources).toEqual(['asset://a', 'asset://b'])
    expect(seeks.map(time => Math.floor(time * 30))).toEqual([29, 5])
    expect(draws).toEqual(['image', 'asset://a', 'asset://b'])
  })

  it('renders text without any media, respects aspect and rejects the exclusive end', async () => {
    const { draws, sources } = media()
    const state = videoTimeline(30)
    state.tracks = []
    state.textClips = [{ id: 't', style: 'title', text: 'Hello', startFrame: 0, endFrame: 1 }]
    const signal = new AbortController().signal
    await expect(renderTimelineFrame(state, 0, '9:16', signal)).resolves.toMatchObject({ width: 432, height: 768 })
    expect(draws).toEqual(['Hello'])
    expect(sources).toEqual([])
    await expect(renderTimelineFrame(state, 1, '9:16', signal)).rejects.toThrow(/outside/)
  })

  it('rejects a seek without decoded current data', async () => {
    media('missing')
    await expect(renderTimelineFrame(videoTimeline(30), 1, '16:9', new AbortController().signal)).rejects.toThrow(/unavailable/)
  })

  it.each(['cancel', 'timeout'])('stops concurrent stalled seeks on %s', async action => {
    vi.useFakeTimers()
    const { seeks, draws } = media('stalled')
    const controller = new AbortController()
    const read = renderTimelineFrame(videoTimeline(30), 35, '16:9', controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(seeks).toHaveLength(2)
    const failure = expect(read).rejects.toThrow(action === 'cancel' ? /cancelled/ : /timeout/)
    if (action === 'cancel') controller.abort()
    else await vi.advanceTimersByTimeAsync(5000)
    await failure
    expect(draws).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})
