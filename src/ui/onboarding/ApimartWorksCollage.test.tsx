// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../i18n'
import { ApimartWorksCollage } from './ApimartWorksCollage'

let root: Root
let reportView: (visible: boolean) => void
let motion: EventTarget & { matches: boolean }
const play = vi.fn(() => Promise.resolve())
const pause = vi.fn()
const tile = () => document.querySelector<HTMLElement>('[data-apimart-video-tile]')!
const video = () => tile().querySelector('video')!

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  motion = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', (query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? motion : Object.assign(new EventTarget(), { matches: false }))
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) {
      if (target === tile()) reportView = isIntersecting => this.callback([{ target, isIntersecting }])
    }
    disconnect() {}
  })
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause)
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const mount = () => act(async () => root.render(
  <MantineProvider env="test"><ApimartWorksCollage compact={false} /></MantineProvider>,
))
const intersect = (visible: boolean) => act(async () => reportView(visible))
const fire = (target: EventTarget, event: string) => act(async () => { target.dispatchEvent(new Event(event)) })

it('waits for the first intersection and pauses on leaving the viewport', async () => {
  await mount()
  expect(play).not.toHaveBeenCalled()
  await intersect(false)
  expect(play).not.toHaveBeenCalled()
  await intersect(true)
  expect(play).toHaveBeenCalledOnce()
  await fire(video(), 'loadeddata')
  expect(play).toHaveBeenCalledOnce()
  expect(tile().dataset.videoPlaying).toBe('true')
  pause.mockClear()
  await intersect(false)
  expect(pause).toHaveBeenCalled()
  expect(tile().dataset.videoPlaying).toBe('false')
  await intersect(true)
  expect(play).toHaveBeenCalledTimes(2)
})

it('requires focus even on mount, and never resumes a hidden window on focus alone', async () => {
  vi.mocked(document.hasFocus).mockReturnValue(false)
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  await mount()
  await intersect(true)
  expect(play).not.toHaveBeenCalled()
  vi.mocked(document.hasFocus).mockReturnValue(true)
  await fire(window, 'focus')
  expect(play).toHaveBeenCalledOnce()
  pause.mockClear()
  await fire(window, 'blur')
  expect(pause).toHaveBeenCalled()
  expect(tile().dataset.videoPlaying).toBe('false')
  await fire(window, 'focus')
  expect(play).toHaveBeenCalledTimes(2)
  pause.mockClear()
  visibility.mockReturnValue('hidden')
  await fire(document, 'visibilitychange')
  expect(pause).toHaveBeenCalled()
  expect(tile().dataset.videoPlaying).toBe('false')
  await fire(window, 'focus')
  expect(play).toHaveBeenCalledTimes(2)
  visibility.mockReturnValue('visible')
  await fire(document, 'visibilitychange')
  expect(play).toHaveBeenCalledTimes(3)
})

it('keeps only the poster on reduced motion, including when the preference changes mid-play', async () => {
  motion.matches = true
  await mount()
  await intersect(true)
  expect(tile().querySelector('video')).toBeNull()
  expect(play).not.toHaveBeenCalled()
  motion.matches = false
  await fire(motion, 'change')
  expect(play).toHaveBeenCalledOnce()
  const active = video()
  motion.matches = true
  await fire(motion, 'change')
  expect(pause.mock.contexts).toContain(active)
  expect(tile().querySelector('video')).toBeNull()
  expect(tile().querySelector('[data-apimart-poster]')).not.toBeNull()
  expect(tile().dataset.videoPlaying).toBe('false')
})

it('holds the poster for two seconds between plays and cancels replay on blur', async () => {
  await mount()
  await intersect(true)
  await fire(video(), 'loadeddata')
  await fire(video(), 'ended')
  expect(tile().dataset.videoPlaying).toBe('false')
  await act(async () => { vi.advanceTimersByTime(1999) })
  expect(play).toHaveBeenCalledOnce()
  await act(async () => { vi.advanceTimersByTime(1) })
  expect(play).toHaveBeenCalledTimes(2)
  await fire(video(), 'ended')
  await fire(window, 'blur')
  await act(async () => { vi.advanceTimersByTime(2000) })
  expect(play).toHaveBeenCalledTimes(2)
})

it('ignores a late play completion after losing focus', async () => {
  let resolvePlay!: () => void
  play.mockImplementationOnce(() => new Promise<void>(resolve => { resolvePlay = resolve }))
  await mount()
  await intersect(true)
  await fire(window, 'blur')
  await act(async () => resolvePlay())
  expect(tile().dataset.videoPlaying).toBe('false')
})

it('keeps a manual pause through focus changes until Space resumes playback', async () => {
  await mount()
  await intersect(true)
  await fire(video(), 'loadeddata')
  await act(async () => tile().click())
  expect(pause).toHaveBeenCalled()
  await fire(window, 'blur')
  await fire(window, 'focus')
  expect(play).toHaveBeenCalledOnce()
  await act(async () => {
    tile().focus()
    tile().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
  })
  expect(play).toHaveBeenCalledTimes(2)
})

it('allows one second to decode the first frame, then keeps only the poster', async () => {
  await mount()
  await intersect(true)
  await act(async () => { vi.advanceTimersByTime(999) })
  expect(video()).not.toBeNull()
  await act(async () => { vi.advanceTimersByTime(1) })
  expect(tile().querySelector('video')).toBeNull()
  expect(tile().querySelector('[data-apimart-poster]')).not.toBeNull()
})
