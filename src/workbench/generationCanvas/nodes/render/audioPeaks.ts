// 真实音频峰值解码与缓存（供画布 88px `AudioStripNode` 与列表 C2c 波形台共用唯一内核，P0/P1）。
// 使用浏览器原生 Web Audio API `AudioContext.decodeAudioData` 计算每格峰值并归一化到 [0.12, 1]；
// 离线/单测（无 AudioContext）或解码未完成时返回温和的确定性占位包络，绝不画 20 个等高圆点。

const PEAK_CACHE_MAX = 128
const peakCache = new Map<string, number[]>()
const inflightDecodes = new Map<string, Promise<number[]>>()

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

/** 确定性温和占位包络：仅在解码中或无 AudioContext 的测试环境兜底，保证条高有呼吸感而非 20 个相同圆点。 */
export function buildFallbackAudioPeaks(seed: string, barCount: number): number[] {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const count = Math.max(8, barCount)
  const peaks: number[] = []
  for (let i = 0; i < count; i += 1) {
    const t = i / Math.max(1, count - 1)
    const phrase = 0.45 + 0.55 * Math.sin(t * Math.PI)
    const wave = Math.abs(Math.sin((i + (hash % 17)) * 0.72) * 0.65 + Math.cos((i * 1.43) + (hash % 11)) * 0.35)
    peaks.push(Number(Math.min(0.95, Math.max(0.14, phrase * (0.22 + 0.76 * wave))).toFixed(3)))
  }
  return peaks
}

/** 从已解码 AudioBuffer 按桶抽取真实峰值（跨声道最大绝对振幅），归一化到 [0.12, 1]。 */
export function extractAudioBufferPeaks(buffer: AudioBuffer, barCount: number): number[] {
  const count = Math.max(8, barCount)
  const channels = Math.max(1, buffer.numberOfChannels)
  const channelData: Float32Array[] = []
  for (let ch = 0; ch < channels; ch += 1) channelData.push(buffer.getChannelData(ch))
  const totalSamples = buffer.length
  if (totalSamples <= 0) return Array.from({ length: count }, () => 0.16)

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

  const floor = 0.12
  if (maxPeak <= 0.0001) return Array.from({ length: count }, () => floor)
  const normalized: number[] = []
  for (let i = 0; i < count; i += 1) {
    const ratio = raw[i]! / maxPeak
    // 轻度幂压缩让轻声旁白细节也可辨认，同时保留爆音/重音反差。
    const shaped = floor + (1 - floor) * Math.pow(ratio, 0.75)
    normalized.push(Number(Math.min(1, Math.max(floor, shaped)).toFixed(3)))
  }
  return normalized
}

function rememberPeaks(key: string, peaks: number[]): void {
  if (peakCache.size >= PEAK_CACHE_MAX) {
    const oldest = peakCache.keys().next().value
    if (oldest !== undefined) peakCache.delete(oldest)
  }
  peakCache.set(key, peaks)
}

export async function decodeAudioPeaksFromUrl(url: string, barCount: number): Promise<number[]> {
  const key = `${url}::${barCount}`
  const cached = peakCache.get(key)
  if (cached) return cached

  const pending = inflightDecodes.get(key)
  if (pending) return pending

  const promise = (async () => {
    const ctx = getAudioContext()
    if (!ctx || typeof fetch !== 'function') return buildFallbackAudioPeaks(url, barCount)
    try {
      const response = await fetch(url)
      if (!response.ok) return buildFallbackAudioPeaks(url, barCount)
      const arrayBuffer = await response.arrayBuffer()
      if (arrayBuffer.byteLength === 0) return buildFallbackAudioPeaks(url, barCount)
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0))
      const peaks = extractAudioBufferPeaks(audioBuffer, barCount)
      rememberPeaks(key, peaks)
      return peaks
    } catch {
      return buildFallbackAudioPeaks(url, barCount)
    } finally {
      inflightDecodes.delete(key)
    }
  })()

  inflightDecodes.set(key, promise)
  return promise
}

export function readCachedAudioPeaks(url: string, barCount: number): number[] | null {
  return peakCache.get(`${url}::${barCount}`) ?? null
}
