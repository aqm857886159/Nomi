// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
  await act(async () => root.unmount())
})
