// 真实音频峰值解码（画布音频节点、列表波形台、时间轴共用；缓存与去重交由 `swr` 承担）。
// 使用浏览器原生 Web Audio API `AudioContext.decodeAudioData` 计算每格峰值并归一化到 [0.12, 1]；
// 平线只给真静音；读不出来（没有声轨、文件坏了、没有 AudioContext）是 null，界面不许画成平线或假的起伏。
import { visibleMediaQueue } from '../../../../media/useFilmstrip'
import useSWRImmutable from 'swr/immutable'
import { parseNomiLocalAssetUrl } from '../../../../media/nomiLocalAssetUrl'
import { isRemoteHttpUrl } from '../../runner/resultAssetLocalization'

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

function flatPeaks(barCount: number): number[] {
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

/** 长素材和时长未知的素材一次只读进、解开一个文件：一支片子几十段一起解，内存会顶到几个 G。 */
const decodeQueue = visibleMediaQueue(2)

/** 一个地址里那段声音的峰值；读不出来是 null。 */
export async function decodeAudioPeaksFromUrl(url: string, barCount: number, seconds?: number): Promise<number[] | null> {
  const ctx = getAudioContext()
  if (!ctx || typeof fetch !== 'function') return null
  try {
    // 网页链接先等对方应答再排队：连不上的只耽误它自己。本机文件一要就有，取也排队：几十段一起要，会把画面挤到后面。
    const answered = parseNomiLocalAssetUrl(url) ? null : await fetch(url)
    const load = async () => {
      const response = answered ?? await fetch(url)
      return response.ok ? extractAudioBufferPeaks(await ctx.decodeAudioData(await response.arrayBuffer()), barCount) : null
    }
    // 本机短镜头允许两段交叠，整条配乐、网页链接和未知时长仍逐个读。
    const short = !answered && seconds !== undefined && seconds > 0 && seconds <= 15
    return await decodeQueue(url, load, !short)
  } catch {
    return null
  }
}

/** 一段声音的峰值；还没解完是 undefined，读不出来是 null。 */
export function useAudioPeaks(audioUrl: string, barCount: number, seconds?: number): number[] | null | undefined {
  return useSWRImmutable(
    // 网页素材由主进程存一次。时间轴和画布收到本机地址再解波形，不为画线另下整份。
    audioUrl && !isRemoteHttpUrl(audioUrl) ? (['audio-peaks', audioUrl, barCount] as const) : null,
    ([, url, count]) => decodeAudioPeaksFromUrl(url, count, seconds),
  ).data
}
