// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultTimeline } from '../timeline/timelineMath'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import PreviewWorkspace, { PreviewStagePlayer } from './PreviewWorkspace'
import { usePreviewMediaAudio } from './usePreviewBgmPlayback'
import {
  attachPreviewMediaAudio,
  getPreviewAudioDiagnostics,
  resetPreviewAudioOutputForTests,
  resumePreviewAudioOutput,
  suspendPreviewAudioOutput,
  syncPreviewMediaAudioOutput,
} from './previewAudioOutput'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('./PreviewSourcePanel', () => ({ default: () => null }))
vi.mock('./inspector/PreviewInspector', () => ({ default: () => null }))
vi.mock('../timeline/TimelinePanel', () => ({ default: () => <div data-timeline /> }))

const contexts: TestAudioContext[] = []
const node = () => ({ connect: vi.fn(), disconnect: vi.fn() })

class TestAudioContext {
  state: AudioContextState = 'running'
  destination = {}
  sources = new Map<HTMLMediaElement, ReturnType<typeof node>>()
  gains = new Map<HTMLMediaElement, { value: number }>()
  suspend = vi.fn(async () => { this.state = 'suspended' })
  resume = vi.fn(async () => { this.state = 'running' })
  close = vi.fn(async () => { this.state = 'closed' })
  createGain = vi.fn(() => ({ ...node(), gain: { value: 1 } }))
  createMediaElementSource = vi.fn((media: HTMLMediaElement) => {
    if (contexts.some(ctx => ctx.sources.has(media))) throw new DOMException('duplicate source', 'InvalidStateError')
    const source = { ...node(), context: this }
    source.connect.mockImplementation(target => this.gains.set(media, target.gain))
    this.sources.set(media, source)
    return source
  })

  constructor() {
    contexts.push(this)
  }
}

function clip(type: 'video' | 'audio', id: string, startFrame: number, endFrame: number): TimelineClip {
  return {
    id, type, label: id, sourceNodeId: id, url: `nomi-local://asset/project/${id}.${type === 'audio' ? 'mp3' : 'mp4'}`,
    startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
    audio: { fadeInFrames: 10, fadeOutFrames: 10 },
  }
}

function makeTimeline() {
  const timeline = createDefaultTimeline()
  timeline.tracks.find(track => track.type === 'video')!.clips = [
    clip('video', 'one', 0, 40), clip('video', 'two', 40, 80), clip('video', 'three', 80, 120),
  ]
  timeline.tracks.find(track => track.type === 'audio')!.clips = [clip('audio', 'a', 0, 40), clip('audio', 'b', 40, 120)]
  timeline.transitions = [{ fromClipId: 'two', toClipId: 'three', type: 'fade', durationFrames: 10 }]
  return timeline
}

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
const render = (ui: React.ReactNode) => act(() => root.render(ui))
const tick = (frame: number) => act(() => useWorkbenchStore.getState().setTimelinePlayhead(frame, 'playback'))
const media = () => [...host.querySelectorAll<HTMLMediaElement>('video,audio')]
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="timelinePreview.${label}"]`)!

function mountStage() {
  const timeline = useWorkbenchStore.getState().timeline
  render(<PreviewStagePlayer timeline={timeline} aspectRatio="16:9" />)
}

beforeEach(() => {
  vi.stubGlobal('AudioContext', TestAudioContext)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  useWorkbenchStore.setState({
    timeline: makeTimeline(), timelinePlayheadFrame: 0, timelinePlayheadSeekEpoch: 0, timelinePlaying: false,
  })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  resetPreviewAudioOutputForTests()
  contexts.length = 0
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('preview audio output', () => {
  it('keeps one graph across cuts, transitions and remounts, disconnecting both ends of every route', () => {
    expect(contexts).toHaveLength(0)
    mountStage()
    const [video, bgm] = media()
    const ctx = contexts[0]
    const initial = window.__nomiPreviewAudioDiagnostics!()
    expect(Object.isFrozen(initial)).toBe(true)
    expect(initial).toEqual({ contextCount: 1, activeSourceNodes: 2, state: 'running' })
    const urls = [video.src, bgm.src]
    tick(40)
    expect(media()[0]).toBe(video)
    expect(media()[1]).toBe(bgm)
    expect(video.src).not.toBe(urls[0])
    expect(bgm.src).not.toBe(urls[1])
    expect(ctx.createMediaElementSource).toHaveBeenCalledTimes(2)
    expect(ctx.createGain).toHaveBeenCalledTimes(2)
    expect(ctx.sources.get(video)!.disconnect).not.toHaveBeenCalled()
    expect(ctx.sources.get(bgm)!.disconnect).not.toHaveBeenCalled()

    tick(85)
    const [outgoing, incoming] = host.querySelectorAll('video')
    expect(ctx.sources.get(video)!.disconnect).toHaveBeenCalledOnce()
    expect(ctx.sources.get(bgm)!.disconnect).not.toHaveBeenCalled()
    expect(ctx.gains.get(incoming)?.value).toBe(0.5)
    expect(window.__nomiPreviewAudioDiagnostics!().activeSourceNodes).toBe(3)
    act(() => button('mute').click())
    for (const element of [outgoing, incoming, bgm]) {
      expect(ctx.gains.get(element)?.value).toBe(0)
      expect(element.muted).toBe(false)
      expect(element.volume).toBe(1)
    }
    tick(90)
    expect(ctx.sources.get(incoming)!.disconnect).toHaveBeenCalledOnce()
    expect(ctx.sources.get(outgoing)!.disconnect).toHaveBeenCalledOnce()
    expect(getPreviewAudioDiagnostics().activeSourceNodes).toBe(2)
    render(null)
    expect(window.__nomiPreviewAudioDiagnostics!().activeSourceNodes).toBe(0)
    mountStage()
    expect(contexts).toEqual([ctx])
    expect(getPreviewAudioDiagnostics().contextCount).toBe(1)
    render(null)
    expect(getPreviewAudioDiagnostics().activeSourceNodes).toBe(0)
    for (const source of ctx.sources.values()) {
      expect(source.disconnect).toHaveBeenCalledOnce()
      expect(source.connect).toHaveBeenCalledOnce()
    }
    for (const { value: gain } of ctx.createGain.mock.results) {
      expect(gain.connect).toHaveBeenCalledWith(ctx.destination)
      expect(gain.disconnect).toHaveBeenCalledOnce()
    }
  })

  it('suspends on hide and unmount and resumes inside the active workspace gesture', () => {
    const show = (active?: boolean) => render(<PreviewWorkspace aiCollapsed active={active} />)
    show()
    const ctx = contexts[0]
    const timeline = host.querySelector('[data-timeline]')!
    const gesture = (type: string) => timeline.dispatchEvent(new Event(type, { bubbles: false }))
    show(false)
    expect(ctx.suspend).toHaveBeenCalledOnce()
    expect(getPreviewAudioDiagnostics().state).toBe('suspended')
    gesture('pointerdown')
    gesture('keydown')
    show(true)
    expect(ctx.resume).not.toHaveBeenCalled()
    gesture('pointerdown')
    expect(ctx.resume).toHaveBeenCalledOnce()
    show(false)
    show()
    gesture('keydown')
    expect(ctx.resume).toHaveBeenCalledTimes(2)
    render(null)
    expect(ctx.suspend).toHaveBeenCalledTimes(3)
    expect(getPreviewAudioDiagnostics()).toEqual({ contextCount: 1, activeSourceNodes: 0, state: 'suspended' })
  })

  it('resumes synchronously on Play and frame step, leaving Pause alone', () => {
    mountStage()
    const ctx = contexts[0]
    const click = (name: string, resumes: number) => {
      ctx.state = 'suspended'
      act(() => {
        button(name).click()
        expect(ctx.resume).toHaveBeenCalledTimes(resumes)
      })
    }
    click('play', 1)
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(true)
    click('pause', 1)
    click('nextFrame', 2)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(1)
  })

  it('follows ref changes with identical clip props under Strict Mode', () => {
    const video = clip('video', 'same', 0, 40)
    function Player({ visible }: { visible: boolean }) {
      const ref = React.useRef<HTMLVideoElement>(null)
      usePreviewMediaAudio(ref, video, video.url!, { playing: true, playheadFrame: 0, volume: 0.5, muted: false })
      return visible ? <video ref={ref} crossOrigin="anonymous" src={video.url} /> : null
    }
    const show = (visible: boolean) => render(<React.StrictMode><Player visible={visible} /></React.StrictMode>)
    show(true)
    const first = media()[0]
    const ctx = contexts[0]
    expect(ctx.createMediaElementSource).toHaveBeenCalledOnce()
    tick(4)
    expect(ctx.gains.get(first)?.value).toBe(0.2)
    show(false)
    expect(getPreviewAudioDiagnostics().activeSourceNodes).toBe(0)
    show(true)
    const next = media()[0]
    expect(next).not.toBe(first)
    expect(ctx.gains.get(next)?.value).toBe(0.2)
    tick(10)
    expect(ctx.gains.get(next)?.value).toBe(0.5)
    expect(ctx.gains.get(first)?.value).toBe(0.2)
    expect(ctx.createMediaElementSource).toHaveBeenCalledTimes(2)
  })

  it('routes live fades and mute through gain while native media stays at unity', () => {
    useWorkbenchStore.setState({ timelinePlaying: true })
    mountStage()
    expect(contexts).toHaveLength(1)
    const elements = media()
    expect(elements.map(element => element.localName)).toEqual(['video', 'audio'])
    const expectGain = (gain: number) => {
      for (const element of elements) {
        expect(contexts[0].gains.get(element)?.value).toBeCloseTo(gain)
        expect(element.volume).toBe(1)
        expect(element.muted).toBe(false)
      }
    }
    expectGain(0)
    tick(3)
    expectGain(0.3)
    tick(10)
    expectGain(1)
    tick(35)
    expectGain(0.5)
    act(() => button('mute').click())
    expectGain(0)
    act(() => button('unmute').click())
    expectGain(0.5)
    const volume = host.querySelector<HTMLInputElement>('input[aria-label="timelinePreview.volume"]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(volume, '0.4')
      volume.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expectGain(0.2)
    tick(38)
    expectGain(0.08)
  })

  it.each(['video', 'audio'] as const)('reuses the %s source across detach and ignores stale handles', (type) => {
    const element = document.createElement(type)
    const first = attachPreviewMediaAudio(element)!
    const second = attachPreviewMediaAudio(element)!
    const ctx = contexts[0]
    expect(first.media).toBe(element)
    expect(ctx.createGain).toHaveBeenCalledOnce()
    const source = ctx.sources.get(element)!
    const gain = ctx.createGain.mock.results[0].value
    source.disconnect.mockImplementationOnce(() => { throw new Error('already disconnected') })
    gain.disconnect.mockImplementationOnce(() => { throw new Error('already disconnected') })
    second.detach()
    second.detach()
    expect(source.disconnect).toHaveBeenCalledOnce()
    expect(gain.disconnect).toHaveBeenCalledOnce()
    expect(getPreviewAudioDiagnostics().activeSourceNodes).toBe(0)
    element.src = 'nomi-local://asset/project/next.mp4'
    const current = attachPreviewMediaAudio(element)!
    first.detach()
    expect(ctx.createMediaElementSource).toHaveBeenCalledOnce()
    expect(ctx.createGain).toHaveBeenCalledTimes(2)
    expect(source.connect).toHaveBeenCalledTimes(2)
    expect(getPreviewAudioDiagnostics().activeSourceNodes).toBe(1)
    current.detach()
    expect(getPreviewAudioDiagnostics().activeSourceNodes).toBe(0)
  })

  it('clamps gain, filters tiny changes and always lands on exact silence and unity', () => {
    const element = document.createElement('video')
    element.volume = 0.2
    element.muted = true
    attachPreviewMediaAudio(element)
    const gain = contexts[0].gains.get(element)!
    const sync = (value: number, muted = false) => syncPreviewMediaAudioOutput(element, value, muted)
    expect(element.volume).toBe(1)
    expect(element.muted).toBe(false)
    expect(sync(0.5)).toBe(true)
    expect(sync(0.5009)).toBe(false)
    expect(gain.value).toBe(0.5)
    sync(0.9995)
    expect(sync(2)).toBe(true)
    expect(gain.value).toBe(1)
    sync(0.0005)
    expect(sync(0.9, true)).toBe(true)
    expect(gain.value).toBe(0)
    for (const value of [-1, NaN, Infinity]) {
      sync(0.7)
      expect(sync(value)).toBe(true)
      expect(gain.value).toBe(0)
    }
    element.volume = 0.9995
    element.muted = true
    expect(sync(0)).toBe(false)
    expect(element.volume).toBe(1)
    expect(element.muted).toBe(false)
  })

  it.each(['missing', 'throws'])('uses DOM audio when the constructor is %s', async (mode) => {
    vi.stubGlobal('AudioContext', mode === 'missing' ? undefined : class {
      constructor() { throw new Error('unavailable') }
    })
    const element = document.createElement('audio')
    element.volume = 0.25
    element.muted = true
    expect(attachPreviewMediaAudio(element)).toBeNull()
    expect(element.volume).toBe(0.25)
    expect(element.muted).toBe(true)
    await resumePreviewAudioOutput()
    mountStage()
    tick(5)
    expect(media().map(m => m.volume)).toEqual([0.5, 0.5])
    act(() => button('mute').click())
    expect(media().map(m => [m.volume, m.muted])).toEqual([[0, true], [0, true]])
    expect(getPreviewAudioDiagnostics()).toEqual({ state: 'unavailable', contextCount: 0, activeSourceNodes: 0 })
  })

  it('only creates on demand, supports the prefixed constructor and replaces a closed context', async () => {
    vi.stubGlobal('AudioContext', undefined)
    vi.stubGlobal('webkitAudioContext', TestAudioContext)
    await suspendPreviewAudioOutput()
    await resumePreviewAudioOutput({ createIfMissing: false })
    expect(contexts).toHaveLength(0)
    await resumePreviewAudioOutput()
    const ctx = contexts[0]
    expect(ctx.resume).not.toHaveBeenCalled()
    await suspendPreviewAudioOutput()
    await suspendPreviewAudioOutput()
    expect(ctx.suspend).toHaveBeenCalledOnce()
    ctx.resume.mockRejectedValueOnce(new Error('blocked'))
    await resumePreviewAudioOutput()
    expect(getPreviewAudioDiagnostics().state).toBe('suspended')
    await resumePreviewAudioOutput({ createIfMissing: false })
    ctx.suspend.mockRejectedValueOnce(new Error('blocked'))
    await suspendPreviewAudioOutput()
    expect(getPreviewAudioDiagnostics().state).toBe('running')
    await ctx.close()
    await suspendPreviewAudioOutput()
    await resumePreviewAudioOutput({ createIfMissing: false })
    expect(getPreviewAudioDiagnostics()).toEqual({ state: 'closed', contextCount: 0, activeSourceNodes: 0 })
    await resumePreviewAudioOutput()
    expect(contexts).toHaveLength(2)
    expect(getPreviewAudioDiagnostics().contextCount).toBe(1)
  })

  it('retires a closed graph without binding its media twice', async () => {
    const old = document.createElement('video')
    attachPreviewMediaAudio(old)
    await contexts[0].close()
    const next = document.createElement('audio')
    expect(attachPreviewMediaAudio(next)?.media).toBe(next)
    expect(attachPreviewMediaAudio(old)).toBeNull()
    expect(contexts[0].sources.get(old)!.disconnect).toHaveBeenCalledOnce()
    expect(contexts[1].createMediaElementSource).toHaveBeenCalledOnce()
    expect(getPreviewAudioDiagnostics()).toEqual({ contextCount: 1, activeSourceNodes: 1, state: 'running' })
  })

  it('sets anonymous CORS before the source on main video, BGM and both transition videos', () => {
    mountStage()
    const check = (count: number) => {
      expect(media()).toHaveLength(count)
      for (const element of media()) {
        expect(element.crossOrigin).toBe('anonymous')
        expect(element.hasAttribute('src')).toBe(true)
        const names = element.getAttributeNames()
        expect(names.indexOf('crossorigin')).toBeLessThan(names.indexOf('src'))
      }
    }
    check(2)
    tick(80)
    check(3)
  })

  it('keeps the renderer export API and FFmpeg sources independent of preview audio', () => {
    const directory = path.resolve('electron/export')
    const sources = fs.readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name))
      .map(entry => path.join(entry.parentPath, entry.name))
    expect(sources.length).toBeGreaterThan(0)
    for (const file of [path.resolve('src/workbench/export/exportApi.ts'), ...sources]) {
      expect(fs.readFileSync(file, 'utf8'), file).not.toMatch(/AudioContext|previewAudioOutput/)
    }
  })
})
