// 真实音频峰值解码（画布音频节点、列表波形台、时间轴共用；缓存与去重交由 `swr` 承担）。
// 使用浏览器原生 Web Audio API `AudioContext.decodeAudioData` 计算每格峰值并归一化到 [0.12, 1]；
// 解不出来（没有声音、文件坏了、没有 AudioContext）就给一条平线，不画假的起伏。
import pLimit from 'p-limit'

export const PEAK_FLOOR = 0.12

let sharedAudioContext: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!sharedAudioContext) {
    try {
      sharedAudioContext = new Ctor()
    } catch {
      return null
    }
  }
  return sharedAudioContext
}

export function flatPeaks(barCount: number): number[] {
  return Array.from({ length: Math.max(8, barCount) }, () => PEAK_FLOOR)
}

/** 从已解码 AudioBuffer 按桶抽取真实峰值（跨声道最大绝对振幅），归一化到 [0.12, 1]。 */
export function extractAudioBufferPeaks(buffer: AudioBuffer, barCount: number): number[] {
  const count = Math.max(8, barCount)
  const channels = Math.max(1, buffer.numberOfChannels)
  const channelData: Float32Array[] = []
  for (let ch = 0; ch < channels; ch += 1) channelData.push(buffer.getChannelData(ch))
  const totalSamples = buffer.length
  if (totalSamples <= 0) return flatPeaks(count)

  const samplesPerBar = Math.max(1, Math.floor(totalSamples / count))
  const raw = new Float32Array(count)
  let maxPeak = 0
  for (let i = 0; i < count; i += 1) {
    const start = i * samplesPerBar
    const end = i === count - 1 ? totalSamples : Math.min(totalSamples, start + samplesPerBar)
    // 大音频每桶最多采样 256 个点，保持 < 2ms 主线程开销同时不丢峰值轮廓。
    const step = Math.max(1, Math.floor((end - start) / 256))
    let peak = 0
    for (let ch = 0; ch < channels; ch += 1) {
      const data = channelData[ch]!
      for (let s = start; s < end; s += step) {
        const amp = Math.abs(data[s] ?? 0)
        if (amp > peak) peak = amp
      }
    }
    raw[i] = peak
    if (peak > maxPeak) maxPeak = peak
  }

  if (maxPeak <= 0.0001) return flatPeaks(count)
  const normalized: number[] = []
  for (let i = 0; i < count; i += 1) {
    const ratio = raw[i]! / maxPeak
    // 轻度幂压缩让轻声旁白细节也可辨认，同时保留爆音/重音反差。
    const shaped = PEAK_FLOOR + (1 - PEAK_FLOOR) * Math.pow(ratio, 0.75)
    normalized.push(Number(Math.min(1, Math.max(PEAK_FLOOR, shaped)).toFixed(3)))
  }
  return normalized
}

/** 一次只解一个文件：一支片子几十段一起解，内存会顶到几个 G。 */
const decodeOneAtATime = pLimit(1)

export async function decodeAudioPeaksFromUrl(url: string, barCount: number): Promise<{ peaks: number[]; decoded: boolean }> {
  const unreadable = { peaks: flatPeaks(barCount), decoded: false }
  const ctx = getAudioContext()
  if (!ctx || typeof fetch !== 'function') return unreadable
  return decodeOneAtATime(async () => {
    try {
      const response = await fetch(url)
      if (!response.ok) return unreadable
      const audioBuffer = await ctx.decodeAudioData(await response.arrayBuffer())
      return { peaks: extractAudioBufferPeaks(audioBuffer, barCount), decoded: true }
    } catch {
      return unreadable
    }
  })
}
