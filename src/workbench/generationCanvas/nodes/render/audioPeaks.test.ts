// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { decodeAudioPeaksFromUrl } from './audioPeaks'

afterEach(() => { vi.unstubAllGlobals() })

it('第一个链接一直不应答：后面的波形照样出来，而且还是一次只解一个', async () => {
  let decoding = 0
  let most = 0
  vi.stubGlobal('AudioContext', class {
    async decodeAudioData() {
      most = Math.max(most, decoding += 1)
      await new Promise((resolve) => { setTimeout(resolve, 5) })
      decoding -= 1
      return { length: 64, numberOfChannels: 1, getChannelData: () => Float32Array.from({ length: 64 }, (_, index) => index / 64) }
    }
  })
  vi.stubGlobal('fetch', (url: string) => (url.includes('dead') ? new Promise(() => {}) : Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })))

  void decodeAudioPeaksFromUrl('https://cdn.test/dead.mp3', 8)
  const [one, two] = await Promise.all(['a', 'b'].map((name) => decodeAudioPeaksFromUrl(`nomi-local://asset/p1/${name}.mp3`, 8)))

  expect(one).toHaveLength(8)
  expect(two).toHaveLength(8)
  expect(most).toBe(1)
})
