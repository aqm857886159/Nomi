// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultTimeline } from '../timeline/kernel/timelineSavedForm'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import PreviewWorkspace, { PreviewStagePlayer } from './PreviewWorkspace'
import { PreviewAudioHost, PreviewVideoHost } from './PreviewMediaHost'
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
  timeline.tracks.find(track => track.id === 'videoTrack')!.clips = [
    clip('video', 'one', 0, 40), clip('video', 'two', 40, 80), clip('video', 'three', 80, 120),
  ]
  timeline.tracks.find(track => track.type === 'audio')!.clips = [clip('audio', 'a', 0, 40), clip('audio', 'b', 40, 120)]
  timeline.transitions = [{ fromClipId: 'two', toClipId: 'three', type: 'fade', durationFrames: 10 }]
  return timeline
}

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
const render = (ui: React.ReactNode) => act(() => root.render(<MantineProvider>{ui}</MantineProvider>))
const tick = (frame: number) => act(() => useWorkbenchStore.getState().setTimelinePlayhead(frame, 'playback'))
const media = () => [...host.querySelectorAll<HTMLMediaElement>('video,audio')]
/** 按一颗钮。静音在喇叭小条里：没开着就先点喇叭。 */
const find = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="timelinePreview.${label}"]`)
const press = (label: string) => {
  if (!find(label)) act(() => host.querySelector<HTMLElement>('[data-preview-volume]')!.click())
  act(() => find(label)!.click())
}

function mountStage() {
  const timeline = useWorkbenchStore.getState().timeline
  render(<PreviewStagePlayer timeline={timeline} aspectRatio="16:9" />)
}

beforeEach(() => {
  vi.stubGlobal('AudioContext', TestAudioContext)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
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

describe('preview media hosts', () => {
  it.each(['video', 'audio'] as const)('releases only the retired %s player, including under Strict Mode', (kind) => {
    const Host = kind === 'video' ? PreviewVideoHost : PreviewAudioHost
    const item = clip(kind, 'retired', 0, 30)
    const show = (stageRole: 'visible' | 'standby') => render(
      <React.StrictMode>
        <Host clip={item} src={item.url!} stageRole={stageRole}
          playing={stageRole === 'visible'} playheadFrame={0} volume={1} muted={false} />
      </React.StrictMode>,
    )
    show('standby')
    const [player] = media()
    show('visible')
    expect(media()[0]).toBe(player)
    expect(player.getAttribute('src')).toBe(item.url)
    expect(player.load).not.toHaveBeenCalled()
    render(null)
    expect(player.hasAttribute('src')).toBe(false)
    expect(player.load).toHaveBeenCalledOnce()
  })

  it.each(['video', 'audio'] as const)('owns %s CORS, stage role and one audio route across role changes', (kind) => {
    const Host = kind === 'video' ? PreviewVideoHost : PreviewAudioHost
    const item = clip(kind, 'host', 0, 40)
    // Untyped spreads must not override the host's attributes.
    const overrides: Record<string, unknown> = { crossOrigin: 'use-credentials', 'data-preview-stage-role': 'other' }
    const show = (stageRole: 'visible' | 'standby') => render(
      <Host {...overrides} clip={item} src={item.url!} stageRole={stageRole}
        playing={stageRole === 'visible'} playheadFrame={0} volume={1} muted={false} />,
    )
    tick(5)
    show('standby')
    const [element] = media()
    expect(element.localName).toBe(kind)
    expect(element.crossOrigin).toBe('anonymous')
    expect(element.getAttribute('src')).toBe(item.url)
    const names = element.getAttributeNames()
    expect(names.indexOf('crossorigin')).toBeLessThan(names.indexOf('src'))
    const ctx = contexts[0]
    const source = ctx.sources.get(element)!
    const gain = ctx.createGain.mock.results[0].value
    expect(source.connect).toHaveBeenCalledWith(gain)
    expect(gain.connect).toHaveBeenCalledWith(ctx.destination)
    const expectStandby = () => {
      expect(element.dataset.previewStageRole).toBe('standby')
      expect(gain.gain.value).toBe(0)
      expect(element.muted).toBe(true)
      expect(element.volume).toBe(0)
    }
    expectStandby()
    tick(6)
    expectStandby()
    show('visible')
    expect(element.dataset.previewStageRole).toBe('visible')
    expect(element.muted).toBe(false)
    expect(element.volume).toBe(1)
    expect(gain.gain.value).toBeCloseTo(0.6)
    show('standby')
    tick(10)
    expectStandby()
    expect(ctx.createMediaElementSource).toHaveBeenCalledOnce()
    expect(ctx.createGain).toHaveBeenCalledOnce()
    render(null)
    expect(source.disconnect).toHaveBeenCalledOnce()
    expect(gain.disconnect).toHaveBeenCalledOnce()
    expect(getPreviewAudioDiagnostics().activeSourceNodes).toBe(0)
  })

  it('forwards the live element and cleans up replaced and unmounted refs', () => {
    const item = clip('video', 'refs', 0, 40)
    const objectRef = React.createRef<HTMLVideoElement>()
    const cleanup = vi.fn()
    const callback = vi.fn(() => cleanup)
    const plain = vi.fn()
    const show = (ref: React.Ref<HTMLVideoElement>) => render(
      <PreviewVideoHost ref={ref} stageRole="visible" clip={item} src={item.url!}
        playing={false} playheadFrame={10} volume={1} muted={false} />,
    )
    show(objectRef)
    const [element] = media()
    expect(objectRef.current).toBe(element)
    show(plain)
    expect(objectRef.current).toBeNull()
    expect(plain).toHaveBeenCalledWith(element)
    show(callback)
    expect(plain).toHaveBeenLastCalledWith(null)
    expect(callback).toHaveBeenCalledWith(element)
    show(callback)
    expect(cleanup).not.toHaveBeenCalled()
    expect(contexts[0].createGain).toHaveBeenCalledOnce()
    render(null)
    expect(callback).toHaveBeenCalledOnce()
    expect(cleanup).toHaveBeenCalledOnce()
  })
})

describe('preview audio output', () => {
  it('pre-seeks a paused, silent standby and promotes the same element and gain at a tight cut', () => {
    const timeline = makeTimeline()
    const [, next] = timeline.tracks.find(track => track.id === 'videoTrack')!.clips
    next.offsetStartFrame = 15
    next.frameCount += 15
    next.audio = undefined
    useWorkbenchStore.setState({ timeline, timelinePlaying: true, timelinePlayheadFrame: 39 })
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
    mountStage()
    const [current, standby] = host.querySelectorAll('video')
    expect(standby?.dataset.previewStageRole).toBe('standby')
    expect(standby.paused).toBe(true)
    expect(standby.currentTime).toBe(15 / timeline.fps)
    expect(standby.muted).toBe(true)
    expect(standby.parentElement!.style.opacity).toBe('0')
    const played = () => vi.mocked(HTMLMediaElement.prototype.play).mock.contexts
    expect(played()).not.toContain(standby)
    const ctx = contexts[0]
    const gain = ctx.gains.get(standby)!
    expect(gain.value).toBe(0)
    const seek = vi.spyOn(standby, 'currentTime', 'set')
    tick(40)
    expect(host.querySelector('.workbench-preview-player__video')).toBe(standby)
    expect(standby.dataset.previewStageRole).toBe('visible')
    expect(standby.parentElement!.style.opacity).toBe('1')
    expect(standby.muted).toBe(false)
    expect(ctx.gains.get(standby)).toBe(gain)
    expect(gain.value).toBe(1)
    expect(played()).toContain(standby)
    expect(seek).not.toHaveBeenCalled()
    expect(current.isConnected).toBe(false)
  })

  it('keeps one graph across cuts, transitions and remounts, disconnecting both ends of every route', () => {
    expect(contexts).toHaveLength(0)
    mountStage()
    const [first, second, bgm] = media()
    const ctx = contexts[0]
    const initial = window.__nomiPreviewAudioDiagnostics!()
    expect(Object.isFrozen(initial)).toBe(true)
    expect(initial).toEqual({ contextCount: 1, activeSourceNodes: 3, state: 'running' })
    const bgmUrl = bgm.src
    const secondGain = ctx.gains.get(second)!
    expect(secondGain.value).toBe(0)
    tick(40)
    const [outgoing, incoming, audio] = media()
    expect(outgoing).toBe(second)
    expect(audio).toBe(bgm)
    expect(bgm.src).not.toBe(bgmUrl)
    expect(ctx.createMediaElementSource).toHaveBeenCalledTimes(4)
    expect(ctx.createGain).toHaveBeenCalledTimes(4)
    expect(ctx.sources.get(first)!.disconnect).toHaveBeenCalledOnce()
    expect(ctx.sources.get(second)!.disconnect).not.toHaveBeenCalled()
    expect(ctx.sources.get(bgm)!.disconnect).not.toHaveBeenCalled()
    tick(55)
    expect(secondGain.value).toBe(1)
    expect(ctx.gains.get(incoming)?.value).toBe(0)

    tick(85)
    expect(media()[0]).toBe(outgoing)
    expect(media()[1]).toBe(incoming)
    expect(outgoing.dataset.previewStageRole).toBe('standby')
    expect(outgoing.muted).toBe(true)
    expect(outgoing.volume).toBe(0)
    expect(secondGain.value).toBe(0)
    expect(ctx.sources.get(outgoing)!.disconnect).not.toHaveBeenCalled()
    expect(ctx.sources.get(bgm)!.disconnect).not.toHaveBeenCalled()
    expect(ctx.gains.get(incoming)?.value).toBe(0.5)
    expect(window.__nomiPreviewAudioDiagnostics!().activeSourceNodes).toBe(3)
    press('mute')
    for (const element of [incoming, bgm]) {
      expect(ctx.gains.get(element)?.value).toBe(0)
      expect(element.muted).toBe(false)
      expect(element.volume).toBe(1)
    }
    expect(secondGain.value).toBe(0)
    tick(90)
    expect(media()[0]).toBe(incoming)
    expect(ctx.createMediaElementSource).toHaveBeenCalledTimes(4)
    expect(ctx.sources.get(incoming)!.disconnect).not.toHaveBeenCalled()
    expect(ctx.sources.get(outgoing)!.disconnect).toHaveBeenCalledOnce()
    expect(getPreviewAudioDiagnostics().activeSourceNodes).toBe(2)
    render(null)
    expect(media()).toHaveLength(0)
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
    const show = (active?: boolean) => render(<PreviewWorkspace active={active} />)
    show()
    const ctx = contexts[0]
    const timeline = host.querySelector('[data-timeline]')!
    const gesture = (type: string) => timeline.dispatchEvent(new Event(type, { bubbles: false }))
    press('play')
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(true)
    show(false)
    expect(useWorkbenchStore.getState().timelinePlaying).toBe(false)
    expect(media()).toHaveLength(0)
    expect(getPreviewAudioDiagnostics()).toMatchObject({ activeSourceNodes: 0, contextCount: 1 })
    const seek = vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')
    tick(45)
    tick(85)
    expect(seek).not.toHaveBeenCalled()
    expect(ctx.suspend).toHaveBeenCalledOnce()
    expect(getPreviewAudioDiagnostics().state).toBe('suspended')
    gesture('pointerdown')
    gesture('keydown')
    vi.mocked(HTMLMediaElement.prototype.play).mockClear()
    show(true)
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
    expect(host.querySelectorAll('video')).toHaveLength(2)
    expect(getPreviewAudioDiagnostics()).toMatchObject({ activeSourceNodes: 3, contextCount: 1 })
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
        find(name)!.click()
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
    const show = (visible: boolean) => render(
      <React.StrictMode>
        {visible && <PreviewVideoHost stageRole="visible" clip={video} src={video.url!}
          playing playheadFrame={0} volume={0.5} muted={false} />}
      </React.StrictMode>,
    )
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
    const elements = media().filter(element => element.dataset.previewStageRole === 'visible')
    const standby = host.querySelector<HTMLVideoElement>('video[data-preview-stage-role="standby"]')!
    expect(elements.map(element => element.localName)).toEqual(['video', 'audio'])
    const expectGain = (gain: number) => {
      expect(contexts[0].gains.get(standby)?.value).toBe(0)
      expect(standby.muted).toBe(true)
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
    press('mute')
    expectGain(0)
    press('unmute')
    expectGain(0.5)
    const volume = document.querySelector<HTMLInputElement>('input[aria-label="timelinePreview.myVolume"]')!
    act(() => {
      volume.focus()
      volume.value = '40'
      volume.blur()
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
    expect(media().map(m => m.volume)).toEqual([0.5, 0, 0.5])
    press('mute')
    expect(media().map(m => [m.volume, m.muted])).toEqual([[0, true], [0, true], [0, true]])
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
    expect(media()).toHaveLength(0)
    expect(getPreviewAudioDiagnostics()).toMatchObject({ activeSourceNodes: 0, contextCount: 1 })
    const seek = vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')
    tick(45)
    tick(85)
    expect(seek).not.toHaveBeenCalled()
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
    const check = (roles: string[]) => {
      expect(media().map(element => element.dataset.previewStageRole)).toEqual(roles)
      for (const element of media()) {
        expect(element.crossOrigin).toBe('anonymous')
        expect(element.hasAttribute('src')).toBe(true)
        const names = element.getAttributeNames()
        expect(names.indexOf('crossorigin')).toBeLessThan(names.indexOf('src'))
      }
    }
    check(['visible', 'standby', 'visible'])
    tick(80)
    check(['standby', 'visible', 'visible'])
  })

  it('plays all active audio tracks simultaneously and tears down only the ended lane', () => {
    const timeline = makeTimeline()
    timeline.tracks.push({
      id: 'audioTrack-2', type: 'audio', label: 'VO', audioRole: 'voiceover',
      clips: [clip('audio', 'vo', 0, 50)],
    })
    useWorkbenchStore.setState({ timeline, timelinePlaying: false, timelinePlayheadFrame: 0 })
    mountStage()
    expect(host.querySelectorAll('audio')).toHaveLength(2)
    expect(host.querySelectorAll('audio')[0].src).toContain('a.mp3')
    expect(host.querySelectorAll('audio')[1].src).toContain('vo.mp3')
    const voElement = host.querySelectorAll('audio')[1]
    tick(60)
    expect(host.querySelectorAll('audio')).toHaveLength(1)
    expect(host.querySelectorAll('audio')[0].src).toContain('b.mp3')
    expect(contexts[0].sources.get(voElement)!.disconnect).toHaveBeenCalledOnce()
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
