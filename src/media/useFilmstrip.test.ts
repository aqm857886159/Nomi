// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTimelineViewport, TimelineViewportContext, useMediaViewport } from '../workbench/timeline/timelineViewport'
import { decodeAudioPeaksFromUrl } from '../workbench/generationCanvas/nodes/render/audioPeaks'
import { resolveFilmstripRequest, useFilmstrip } from './useFilmstrip'

afterEach(() => { vi.unstubAllGlobals() })

describe('resolveFilmstripRequest', () => {
  it('uses the project encoded in a cross-project local asset URL', () => {
    const videoUrl = 'nomi-local://asset/project%20a/assets/generated/video.mp4'
    expect(resolveFilmstripRequest(videoUrl)).toEqual({ videoUrl, projectId: 'project a', key: `project a::${videoUrl}` })
  })

  // 2026-12-23 实测：一段还是网页链接的视频，打开项目时主进程整段下了 3 遍，胶片条占一遍。
  it('还是网页链接的不抽：等后台存到本机，不让主进程为一条胶片再下一遍', () => {
    expect(resolveFilmstripRequest('https://cdn.test/video.mp4')).toBeNull()
    expect(resolveFilmstripRequest('')).toBeNull()
  })
})

function Strip({ url }: { url: string }): null {
  useFilmstrip(url)
  return null
}

it('名额只管抽条：图还没解完，下一条照样开始抽；同时在抽的仍然最多两条', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const extracting: Array<() => void> = []
  const extractFilmstrip = () => new Promise((resolve) => { extracting.push(() => resolve({ url: 'nomi-local://asset/p1/strip.jpg', tiles: 16, tileHeight: 54 })) })
  vi.stubGlobal('nomiDesktop', { video: { extractFilmstrip } })
  const decode = vi.fn(() => new Promise(() => {}))
  vi.stubGlobal('Image', class { decode = decode })
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(['a', 'b', 'c', 'd'].map((name) => createElement(Strip, { key: name, url: `nomi-local://asset/p1/${name}.mp4` }))))

  expect(extracting).toHaveLength(2)
  await act(async () => extracting[0]?.())
  expect(decode).toHaveBeenCalledTimes(1)
  expect(extracting).toHaveLength(3)
  await act(async () => { extracting[1]?.(); extracting[2]?.() })
  expect(extracting).toHaveLength(4)
  await act(async () => extracting[3]?.())
  await act(async () => root.unmount())
})

it('先抽和视口相交的片段，滚动后按新位置取下一条，最后补齐屏外', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const viewport = createTimelineViewport()
  viewport.update(299, 100)
  const starts: string[] = []
  const finish: Array<() => void> = []
  const extractFilmstrip = ({ videoUrl }: { videoUrl: string }) => new Promise((resolve) => {
    starts.push(videoUrl)
    finish.push(() => resolve({ url: 'strip.jpg', tiles: 16 }))
  })
  vi.stubGlobal('nomiDesktop', { video: { extractFilmstrip } })
  const urls = [0, 1, 2, 3, 4].map((i) => `nomi-local://asset/scroll/${i}.mp4`)
  function Clip({ url, left }: { url: string; left: number }) {
    useMediaViewport(url, () => ({ left, width: 100 }))
    return createElement(Strip, { url })
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(createElement(TimelineViewportContext.Provider, { value: viewport },
    urls.map((url, i) => createElement(Clip, { key: url, url, left: i * 100 })),
  )))
  expect(starts).toEqual([urls[2], urls[3]])
  viewport.update(400, 100)
  await act(async () => finish[0]?.())
  expect(starts[2]).toBe(urls[4])
  await act(async () => { finish[1]?.(); finish[2]?.() })
  expect(starts.slice(3)).toEqual(urls.slice(0, 2))
  await act(async () => { finish[3]?.(); finish[4]?.() })
  await act(async () => root.unmount())
})

it('波形解码挂起时，胶片仍能抽取并完成图片解码', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const url = 'nomi-local://asset/slow/clip.mp4'
  const finish: Array<() => void> = []
  const decodeAudioData = vi.fn(() => new Promise((_, reject) => {
    finish.push(() => reject(new Error('stop')))
  }))
  vi.stubGlobal('AudioContext', class { decodeAudioData = decodeAudioData })
  vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }))
  const peaks = Promise.all([url, `${url}-other`].map((source) => decodeAudioPeaksFromUrl(source, 8, 5)))
  await act(async () => { await Promise.resolve() })
  expect(decodeAudioData).toHaveBeenCalledTimes(2)
  const extractFilmstrip = vi.fn(async () => ({ url: 'strip.jpg', tiles: 16 }))
  vi.stubGlobal('nomiDesktop', { video: { extractFilmstrip } })
  const decode = vi.fn(async () => undefined)
  vi.stubGlobal('Image', class { decode = decode })
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(createElement(Strip, { url })))
  expect(extractFilmstrip).toHaveBeenCalledOnce()
  expect(decode).toHaveBeenCalledOnce()
  for (const stop of finish) stop()
  await peaks
  await act(async () => root.unmount())
})
