// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const decode = vi.fn<(url: string) => Promise<number[] | null>>()
const hasSound = vi.fn<(url: string) => Promise<boolean | null>>()
vi.mock('../generationCanvas/nodes/render/audioPeaks', () => ({ PEAK_FLOOR: 0.12, decodeAudioPeaksFromUrl: (url: string) => decode(url) }))
vi.mock('../../media/videoDurationProbe', () => ({ readVideoHasSound: (url: string) => hasSound(url) }))
const { TimelineClipWave } = await import('./TimelineClipLayers')
const { useClipSound } = await import('./useClipSound')
type Clip = Parameters<typeof useClipSound>[0]

const SILENCE = Array.from({ length: 100 }, () => 0.12)
let nth = 0

/** 画出一段声音，读回那一层：没有、只有底、还是有线（线是平的还是有起伏）。 */
async function drawn(kind: 'video' | 'audio', seconds = 5): Promise<string> {
  const frames = seconds * 30
  const clip = { id: 'clip', type: kind, url: `nomi-local://asset/p/${nth += 1}`, startFrame: 0, endFrame: frames, frameCount: frames, offsetStartFrame: 0, offsetEndFrame: 0 } as Clip
  const host = document.createElement('div')
  const root = createRoot(host)
  function Probe() {
    const sound = useClipSound(clip, 30)
    return sound.wave === 'none' ? <i>none</i> : <TimelineClipWave clip={clip} left={0} width={120} height={20} sound={sound} />
  }
  await act(async () => { root.render(<Probe />) })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  const layer = host.querySelector<HTMLElement>('[data-clip-layer="wave"]')
  const path = layer?.querySelector('path')?.getAttribute('d')
  const heights = new Set([...(path ?? '').matchAll(/L[\d.]+ ([\d.]+)/g)].map((match) => match[1]))
  act(() => root.unmount())
  return layer ? `${layer.dataset.wave}${path ? (heights.size > 2 ? ' 有起伏' : ' 平线') : ' 没画线'}` : 'none'
}

beforeEach(() => {
  decode.mockReset().mockResolvedValue(null)
  hasSound.mockReset().mockResolvedValue(null)
})

describe('平线只给真静音', () => {
  it('解出来：有起伏就画起伏，真静音是一条平线', async () => {
    decode.mockResolvedValue(SILENCE.map((floor, index) => floor + (index % 7) / 10))
    expect(await drawn('audio')).toBe('drawn 有起伏')
    decode.mockResolvedValue(SILENCE)
    expect(await drawn('audio')).toBe('drawn 平线')
    expect(await drawn('video')).toBe('drawn 平线')
  })

  it('配乐解不出来、太长没解：留着底，不画线', async () => {
    expect(await drawn('audio')).toBe('unreadable 没画线')
    decode.mockClear()
    expect(await drawn('audio', 21 * 60)).toBe('unreadable 没画线')
    expect(decode).not.toHaveBeenCalled()
  })

  it('视频解不出来：有声音才留底，没有声轨就不占那一层', async () => {
    hasSound.mockResolvedValue(true)
    expect(await drawn('video')).toBe('unreadable 没画线')
    expect(await drawn('video', 21 * 60)).toBe('unreadable 没画线')
    hasSound.mockResolvedValue(false)
    expect(await drawn('video')).toBe('none')
    hasSound.mockResolvedValue(null)
    expect(await drawn('video')).toBe('none')
  })
})
