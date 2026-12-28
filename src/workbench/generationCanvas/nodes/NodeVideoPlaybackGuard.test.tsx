// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@xyflow/react', () => ({
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  useViewportStore: (selector?: (state: { transform: [number, number, number] }) => unknown) =>
    selector ? selector({ transform: [0, 0, 1] }) : { transform: [0, 0, 1] },
}))
vi.mock('../../../media/useVideoPlaybackHeal', () => ({
  useVideoPlaybackHeal: ({ rawUrl }: { rawUrl: string }) => ({
    playbackUrl: rawUrl,
    healingText: null,
    failureText: null,
    onError: vi.fn(),
    onLoadedMetadata: vi.fn(),
  }),
}))
vi.mock('./deferredNodeMediaQueue', () => ({
  isDeferredVideoFrameReady: (readyState: number) => Number.isFinite(readyState) && readyState >= 2,
  useDeferredNodeMediaSrc: ({ src }: { src?: string }) => ({
    activeSrc: src ?? null,
    readySrc: src ?? null,
    state: 'ready' as const,
    loading: false,
    placeholderRef: () => undefined,
    loadKey: src ?? '',
    markLoaded: () => true,
    markFailed: () => false,
    retry: () => undefined,
  }),
}))

import { NodeVideoSessionProvider } from './NodeVideoSession'
import { NodeVideoPlaybackGuard } from './NodeVideoPlaybackGuard'

const VIDEO_NODE: GenerationCanvasNode = {
  id: 'vid-session-1',
  kind: 'video',
  title: 'Test shot',
  prompt: '',
  categoryId: 'shots',
  position: { x: 0, y: 0 },
  status: 'success',
  meta: { videoWidth: 640, videoHeight: 360, videoAspectRatio: 16 / 9 },
  result: {
    id: 'vid-result-1',
    type: 'video',
    url: 'nomi-local://asset/p/shot.mp4',
    thumbnailUrl: 'nomi-local://asset/p/shot-poster.png',
    createdAt: 1,
  },
}

function stubMediaMethods(video: HTMLVideoElement, duration = 12): { playSpy: ReturnType<typeof vi.fn>; pauseSpy: ReturnType<typeof vi.fn> } {
  const playSpy = vi.fn(() => Promise.resolve())
  const pauseSpy = vi.fn()
  Object.defineProperty(video, 'duration', { configurable: true, get: () => duration })
  Object.defineProperty(video, 'readyState', { configurable: true, get: () => 4 })
  Object.defineProperty(video, 'play', { configurable: true, value: playSpy })
  Object.defineProperty(video, 'pause', { configurable: true, value: pauseSpy })
  Object.defineProperty(video, 'load', { configurable: true, value: vi.fn() })
  return { playSpy, pauseSpy }
}

describe('NodeVideoPlaybackGuard', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it.each([
    { thumbnailUrl: undefined, hasPoster: false },
    { thumbnailUrl: VIDEO_NODE.result!.url, hasPoster: false },
    { thumbnailUrl: VIDEO_NODE.result!.thumbnailUrl, hasPoster: true },
  ])('centers the player across the full card with thumbnail $thumbnailUrl', ({ thumbnailUrl, hasPoster }) => {
    const node = { ...VIDEO_NODE, meta: {}, result: { ...VIDEO_NODE.result!, thumbnailUrl } }
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      act(() => root.render(
        <NodeVideoSessionProvider node={node} writable>
          <NodeVideoPlaybackGuard node={node} engaged={false} previewRequested={false} reportFeedback={vi.fn()} />
        </NodeVideoSessionProvider>,
      ))
      const video = container.querySelector('video')
      expect(video?.parentElement?.matches('.absolute.inset-0')).toBe(true)
      expect(video?.matches('.h-full.w-full.object-contain.object-center')).toBe(true)
      expect(Boolean(container.querySelector('[data-node-video-poster]'))).toBe(hasPoster)
      if (hasPoster) expect(container.querySelector('[data-node-video-poster]')?.classList.contains('object-center')).toBe(true)
    } finally {
      act(() => root.unmount())
    }
  })

  it('restores parked currentTime and skips hover autoplay when <video> unmounts after poster release and remounts on hover', () => {
    vi.useFakeTimers()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    function Harness({ engaged, previewRequested }: { engaged: boolean; previewRequested: boolean }) {
      return (
        <NodeVideoSessionProvider node={VIDEO_NODE} writable>
          <NodeVideoPlaybackGuard
            node={VIDEO_NODE}
            engaged={engaged}
            previewRequested={previewRequested}
            reportFeedback={vi.fn()}
          />
        </NodeVideoSessionProvider>
      )
    }

    act(() => {
      root.render(<Harness engaged previewRequested={false} />)
    })
    act(() => {
      vi.advanceTimersByTime(150)
    })

    const firstVideo = container.querySelector('video')
    expect(firstVideo).not.toBeNull()
    stubMediaMethods(firstVideo!)

    act(() => {
      firstVideo!.dispatchEvent(new Event('loadedmetadata'))
      firstVideo!.dispatchEvent(new Event('play'))
      firstVideo!.currentTime = 4.5
      firstVideo!.dispatchEvent(new Event('pause'))
    })

    // Deselect and leave long enough for the player element to unmount (poster takes over).
    act(() => {
      root.render(<Harness engaged={false} previewRequested={false} />)
    })
    act(() => {
      vi.advanceTimersByTime(850)
    })
    expect(container.querySelector('video')).toBeNull()

    // Hover back onto the card: a fresh <video> mounts and must resume parked at 4.5s without hover autoplay.
    act(() => {
      root.render(<Harness engaged={false} previewRequested />)
    })
    act(() => {
      vi.advanceTimersByTime(150)
    })

    const remountedVideo = container.querySelector('video')
    expect(remountedVideo).not.toBeNull()
    expect(remountedVideo).not.toBe(firstVideo)
    const { playSpy } = stubMediaMethods(remountedVideo!)

    act(() => {
      remountedVideo!.dispatchEvent(new Event('loadedmetadata'))
      remountedVideo!.dispatchEvent(new Event('loadeddata'))
    })

    expect(remountedVideo!.currentTime).toBe(4.5)
    expect(playSpy).not.toHaveBeenCalled()

    act(() => {
      root.unmount()
    })
  })
})
