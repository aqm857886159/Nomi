// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { watchMediaVisibility } from '../../../../media/useFilmstrip'
import { decodeAudioPeaksFromUrl, useAudioPeaks } from './audioPeaks'

/** 先后发生了什么：要了哪个文件、解完一个。 */
const log: string[] = []
let decoding = 0
let most = 0

// 产品里解码器全程只建一个，替身也只有一个。
class FakeAudioContext {
  async decodeAudioData() {
    most = Math.max(most, decoding += 1)
    await new Promise((resolve) => { setTimeout(resolve, 5) })
    decoding -= 1
    log.push('解完')
    return { length: 64, numberOfChannels: 1, getChannelData: () => Float32Array.from({ length: 64 }, (_, index) => index / 64) }
  }
}

beforeEach(() => {
  log.length = 0
  most = 0
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.stubGlobal('fetch', (url: string) => {
    log.push(url.slice(-5))
    return url.includes('dead') ? new Promise(() => {}) : Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const local = (name: string) => decodeAudioPeaksFromUrl(`nomi-local://asset/p1/${name}.mp3`, 8)

it('画波形不另取网页素材，同一组件换成本机地址才取一次并解出峰值', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  const host = document.createElement('div')
  const root = createRoot(host)
  function Wave({ url }: { url: string }) {
    const peaks = useAudioPeaks(url, 8, 5)
    return createElement('span', null, peaks?.length ?? 'pending')
  }
  try {
    for (const url of ['https://cdn.test/video.mp4', 'http://cdn.test/music.m4a']) {
      await act(async () => root.render(createElement(Wave, { url })))
      expect(log).toEqual([])
      expect(host.textContent).toBe('pending')
    }
    await act(async () => root.render(createElement(Wave, { url: 'nomi-local://asset/p1/v.mp4' })))
    await act(async () => { await vi.advanceTimersByTimeAsync(5) })
    expect(log).toEqual(['v.mp4', '解完'])
    expect(host.textContent).toBe('8')
  } finally {
    await act(async () => root.unmount())
    await vi.advanceTimersByTimeAsync(5)
    vi.useRealTimers()
  }
})

it('第一个链接一直不应答：后面的波形照样出来，网页上的、本机的都是，而且还是一次只解一个', async () => {
  void decodeAudioPeaksFromUrl('https://cdn.test/dead.mp3', 8)
  const peaks = await Promise.all([decodeAudioPeaksFromUrl('https://cdn.test/a.mp3', 8), local('b'), local('c')])

  for (const one of peaks) expect(one).toHaveLength(8)
  expect(most).toBe(1)
})

it('本机文件一个取完、解完，才去要下一个：几十段一起要会把画面挤到后面', async () => {
  await Promise.all([local('a'), local('b'), local('c')])

  expect(log).toEqual(['a.mp3', '解完', 'b.mp3', '解完', 'c.mp3', '解完'])
})

it('本机短镜头可同时解两段，长素材仍逐段解', async () => {
  const shots = (seconds: number) => Promise.all(['a', 'b', 'c'].map((name) =>
    decodeAudioPeaksFromUrl(`nomi-local://asset/p1/${name}.mp4`, 8, seconds),
  ))
  const short = await shots(8)
  expect(short.every((peaks) => peaks?.length === 8)).toBe(true)
  expect(most).toBe(2)
  most = 0
  await shots(110)
  expect(most).toBe(1)
})

it('第二条音频排队时，可见短镜头能与第一条音频同时解码', async () => {
  const shot = 'nomi-local://asset/p1/c.mp4'
  const unwatch = watchMediaVisibility(shot, () => true)
  vi.useFakeTimers()
  try {
    const audio = [local('a'), local('b')]
    await vi.advanceTimersByTimeAsync(1)
    const video = decodeAudioPeaksFromUrl(shot, 8, 8)
    await vi.advanceTimersByTimeAsync(0)

    expect(log).toEqual(['a.mp3', 'c.mp4'])
    expect(decoding).toBe(2)
    await vi.advanceTimersByTimeAsync(4)
    expect(log).toEqual(['a.mp3', 'c.mp4', '解完', 'b.mp3'])
    await vi.runAllTimersAsync()
    for (const peaks of await Promise.all([...audio, video])) expect(peaks).toHaveLength(8)
  } finally {
    unwatch()
    await vi.runAllTimersAsync()
    vi.useRealTimers()
  }
})
