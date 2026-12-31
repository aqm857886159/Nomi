// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readVideoHasSound, readVideoMetadata } from './videoDurationProbe'

/** 照浏览器的规矩：没给许可的网页链接，带 crossOrigin 就打不开；不带打得开，但里面有没有声音不让看。 */
function openVideos({ allowed, soundTracks }: { allowed: boolean; soundTracks: number }) {
  const create = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    const element = create(tag)
    if (!(element instanceof HTMLVideoElement)) return element
    return Object.defineProperties(element, {
      load: { value: () => undefined },
      duration: { value: 15 },
      videoWidth: { value: 160 },
      videoHeight: { value: 90 },
      captureStream: { value: () => {
        if (!element.crossOrigin) throw new DOMException('cross-origin', 'SecurityError')
        return { getAudioTracks: () => Array.from({ length: soundTracks }) }
      } },
      src: { set: () => queueMicrotask(() => (element.crossOrigin && !allowed ? element.onerror?.(new Event('error')) : element.onloadedmetadata?.(new Event('loadedmetadata')))) },
    })
  }) as typeof document.createElement)
}
afterEach(() => { vi.restoreAllMocks() })

describe('离屏打开一个视频', () => {
  it('长度和宽高：网页那头没给许可也量得出来', async () => {
    openVideos({ allowed: false, soundTracks: 1 })
    expect(await readVideoMetadata('https://cdn.test/a.mp4')).toEqual({ durationSeconds: 15, aspectRatio: 160 / 90, dimensions: { width: 160, height: 90 } })
  })

  it('有没有声音：有就是有，没有就是没有；没给许可时是不知道，不说成没有', async () => {
    openVideos({ allowed: true, soundTracks: 1 })
    expect(await readVideoHasSound('https://cdn.test/a.mp4')).toBe(true)
    vi.restoreAllMocks()
    openVideos({ allowed: true, soundTracks: 0 })
    expect(await readVideoHasSound('https://cdn.test/a.mp4')).toBe(false)
    vi.restoreAllMocks()
    openVideos({ allowed: false, soundTracks: 1 })
    expect(await readVideoHasSound('https://cdn.test/a.mp4')).toBeNull()
  })
})
