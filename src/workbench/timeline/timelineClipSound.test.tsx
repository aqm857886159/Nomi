// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const decode = vi.fn<(url: string) => number[] | null>()
const hasSound = vi.fn<(url: string) => Promise<boolean | null>>()
vi.mock('../generationCanvas/nodes/render/audioPeaks', () => ({ PEAK_FLOOR: 0.12, useAudioPeaks: (url: string) => (url ? decode(url) : undefined) }))
vi.mock('../../media/videoDurationProbe', () => ({ readVideoHasSound: (url: string) => hasSound(url) }))
const { TimelineClipWave } = await import('./TimelineClipLayers')
const { useClipSound } = await import('./useClipSound')
const { AudioPeakWaveform } = await import('../generationCanvas/nodes/render/AudioPeakWaveform')
type Clip = Parameters<typeof useClipSound>[0]

const SILENCE = Array.from({ length: 100 }, () => 0.12)
let nth = 0

/** 画出一段声音，读回那一层：没有、只有底、还是有线（线是平的还是有起伏）。 */
async function drawn(kind: 'video' | 'audio', seconds = 5, hasAudio?: boolean): Promise<string> {
  const frames = seconds * 30
  const clip = { id: 'clip', type: kind, hasAudio, url: `nomi-local://asset/p/${nth += 1}`, startFrame: 0, endFrame: frames, frameCount: frames, offsetStartFrame: 0, offsetEndFrame: 0 } as Clip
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
  decode.mockReset().mockReturnValue(null)
  hasSound.mockReset().mockResolvedValue(null)
})

describe('平线只给真静音', () => {
  it('解出来：有起伏就画起伏，真静音是一条平线', async () => {
    decode.mockReturnValue(SILENCE.map((floor, index) => floor + (index % 7) / 10))
    expect(await drawn('audio')).toBe('drawn 有起伏')
    decode.mockReturnValue(SILENCE)
    expect(await drawn('audio')).toBe('drawn 平线')
    expect(await drawn('video')).toBe('drawn 平线')
  })

  it('配乐解不出来、太长没解：留着底，不画线', async () => {
    expect(await drawn('audio')).toBe('unreadable 没画线')
    decode.mockClear()
    expect(await drawn('audio', 21 * 60)).toBe('unreadable 没画线')
    expect(decode).not.toHaveBeenCalled()
  })

  it('确认没有音轨就不解码；文件头还没回来也不抢跑', async () => {
    expect(await drawn('video', 5, false)).toBe('none')
    expect(hasSound).not.toHaveBeenCalled()
    hasSound.mockResolvedValueOnce(false)
    expect(await drawn('video')).toBe('none')
    expect(hasSound).toHaveBeenCalledTimes(1)
    expect(decode).not.toHaveBeenCalled()
  })

  const audioTrackMatrix = [
    { state: '已知存在', hasAudio: true, probes: 0 },
    { state: '探测结果未知', hasAudio: undefined, probes: 1 },
  ]
  it.each(audioTrackMatrix)('音轨$state 时尝试解码', async ({ hasAudio, probes }) => {
    decode.mockReturnValue(SILENCE)
    expect(await drawn('video', 5, hasAudio)).toBe('drawn 平线')
    expect(hasSound).toHaveBeenCalledTimes(probes)
  })

  it('视频解不出来：没有声轨就不占那一层；有声音、问不出来都留底，两种分开', async () => {
    hasSound.mockResolvedValue(true)
    expect(await drawn('video')).toBe('unreadable 没画线')
    expect(await drawn('video', 21 * 60)).toBe('unreadable 没画线')
    hasSound.mockResolvedValue(false)
    expect(await drawn('video')).toBe('none')
    hasSound.mockResolvedValue(null)
    expect(await drawn('video')).toBe('unknown 没画线')
  })

  it('探测音轨报错时退回未知，仍尝试解波形', async () => {
    hasSound.mockRejectedValueOnce(new Error('probe failed'))
    decode.mockReturnValue(SILENCE)
    expect(await drawn('video')).toBe('drawn 平线')
    expect(decode).toHaveBeenCalledTimes(1)

    hasSound.mockRejectedValueOnce(new Error('probe failed'))
    decode.mockReturnValue(null)
    expect(await drawn('video')).toBe('unknown 没画线')
    expect(decode).toHaveBeenCalledTimes(2)
  })
})

it('缩放时间轴时波形那条线只拉伸，宽度翻一倍才重算', () => {
  const peaks = Array.from({ length: 2000 }, (_, index) => 0.12 + (index % 7) / 10)
  const host = document.createElement('div')
  const drawing = createRoot(host)
  const line = (width: number) => {
    act(() => drawing.render(<AudioPeakWaveform variant="strip" peaks={peaks} from={0} to={1} width={width} height={20} />))
    const svg = host.querySelector('svg')!
    expect(svg.getAttribute('width')).toBe(String(width))
    return svg.querySelector('path')!.getAttribute('d')
  }
  const at100 = line(100)
  expect(line(120)).toBe(at100)
  expect(line(160)).toBe(at100)
  expect(line(320)).not.toBe(at100)
  act(() => drawing.unmount())
})
