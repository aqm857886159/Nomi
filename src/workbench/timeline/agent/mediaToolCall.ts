import type { DesktopAssetDto } from '../../../desktop/bridge'
import { getDesktopBridge } from '../../../desktop/bridge'
import { logRendererWarn } from '../../../desktop/rendererLog'
import { readWorkbenchTimeline } from '../../adoption/adoptionStorePorts'
import {
  asRecord, finitePositive, listMediaPages, metadataFromAsset, queryProjectMedia, WAVEFORM_READ_TIMEOUT_MS,
  type MediaToolRuntime, type ProjectMediaAsset, type WaveformBucket, type MediaTechnicalMetadata,
} from '../../../../electron/shared/projectMediaQuery'
export { WAVEFORM_READ_TIMEOUT_MS, type MediaToolCallName, type MediaToolRuntime } from '../../../../electron/shared/projectMediaQuery'

function loadElementMetadata(asset: ProjectMediaAsset): Promise<MediaTechnicalMetadata> {
  const stored = metadataFromAsset(asset)
  if (!asset.renderUrl || typeof document === 'undefined') return Promise.resolve(stored)
  if (asset.kind === 'image') {
    return new Promise((resolve) => {
      const image = document.createElement('img')
      // 闹钟在 `finish` 之后声明：`finish` 只会被闹钟或事件回调调用，那时它早就赋好了值。
      // 这样它就是 const，也不用再写一句「有没有闹钟」的判断（prefer-const）。
      const finish = (extra: MediaTechnicalMetadata = {}) => {
        window.clearTimeout(timeout)
        image.onload = null
        image.onerror = null
        image.removeAttribute('src')
        resolve({ ...stored, ...extra })
      }
      const timeout = window.setTimeout(() => finish(), 10_000)
      image.onload = () => finish({ width: image.naturalWidth, height: image.naturalHeight })
      image.onerror = () => finish()
      image.src = asset.renderUrl
    })
  }
  return new Promise((resolve) => {
    const media = document.createElement(asset.kind === 'video' ? 'video' : 'audio')
    // 同上：闹钟在 `finish` 之后声明，于是它是 const。
    const finish = (extra: MediaTechnicalMetadata = {}) => {
      window.clearTimeout(timeout)
      media.onloadedmetadata = null
      media.onerror = null
      media.removeAttribute('src')
      media.load()
      resolve({ ...stored, ...extra })
    }
    const timeout = window.setTimeout(() => finish(), 10_000)
    media.preload = 'metadata'
    media.onloadedmetadata = () => finish({
      ...(Number.isFinite(media.duration) && media.duration > 0 ? { durationSeconds: media.duration } : {}),
      ...(media instanceof HTMLVideoElement && media.videoWidth > 0 ? { width: media.videoWidth, height: media.videoHeight } : {}),
    })
    media.onerror = () => finish()
    media.src = asset.renderUrl
  })
}

async function listProjectAssets(projectId: string, signal?: AbortSignal): Promise<DesktopAssetDto[]> {
  const desktop = getDesktopBridge()
  if (!desktop?.assets?.list) throw new Error('Media tools require the Electron desktop runtime')
  return listMediaPages(projectId, request => desktop.assets.list(request), signal)
}

async function decodeWaveform(
  asset: ProjectMediaAsset,
  range: { startSeconds: number; endSeconds?: number; buckets: number },
  signal: AbortSignal,
): Promise<{ durationSeconds: number; sampleRate: number; channels: number; startSeconds: number; endSeconds: number; buckets: WaveformBucket[] }> {
  signal.throwIfAborted()
  if (asset.kind === 'image') throw new Error('read_waveform requires an audio or video asset')
  if (!asset.renderUrl) throw new Error('The selected asset has no readable local media source')
  const size = finitePositive(asRecord(asset.dto.data).size) ?? 0
  if (size > 128 * 1024 * 1024) throw new Error('waveform_asset_too_large: assets over 128 MB require a proxy waveform')

  const AudioContextConstructor = globalThis.AudioContext
    ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioContextConstructor) throw new Error('Web Audio decoding is unavailable in this runtime')

  const response = await fetch(asset.renderUrl, { signal })
  signal.throwIfAborted()
  if (!response.ok) throw new Error(`Unable to read media for waveform (${response.status})`)
  const contentLength = finitePositive(response.headers.get('content-length')) ?? 0
  if (contentLength > 128 * 1024 * 1024) throw new Error('waveform_asset_too_large: assets over 128 MB require a proxy waveform')
  const bytes = await response.arrayBuffer()
  signal.throwIfAborted()
  if (bytes.byteLength > 128 * 1024 * 1024) throw new Error('waveform_asset_too_large: assets over 128 MB require a proxy waveform')

  const context = new AudioContextConstructor()
  const close = () => { void context.close().catch(() => undefined) }
  let onAbort!: () => void
  try {
    // Web Audio takes ownership of the buffer. The abort handler releases the
    // context immediately, even if Chromium finishes the native decode later.
    const decoded = await new Promise<AudioBuffer>((resolve, reject) => {
      onAbort = () => { close(); reject(signal.reason) }
      signal.addEventListener('abort', onAbort, { once: true })
      context.decodeAudioData(bytes).then(resolve, reject)
    })
    signal.throwIfAborted()
    const durationSeconds = decoded.duration
    const startSeconds = Math.min(range.startSeconds, durationSeconds)
    const endSeconds = Math.min(range.endSeconds ?? durationSeconds, durationSeconds)
    if (endSeconds <= startSeconds) throw new Error('Waveform range is empty or outside the media duration')
    const startSample = Math.floor(startSeconds * decoded.sampleRate)
    const endSample = Math.min(decoded.length, Math.ceil(endSeconds * decoded.sampleRate))
    const samplesPerBucket = Math.max(1, Math.ceil((endSample - startSample) / range.buckets))
    const buckets: WaveformBucket[] = []
    for (let index = 0; index < range.buckets; index += 1) {
      const bucketStart = startSample + index * samplesPerBucket
      const bucketEnd = Math.min(endSample, bucketStart + samplesPerBucket)
      if (bucketStart >= bucketEnd) break
      const stride = Math.max(1, Math.floor((bucketEnd - bucketStart) / 2_048))
      let peak = 0
      let sumSquares = 0
      let sampleCount = 0
      for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
        const samples = decoded.getChannelData(channel)
        for (let sample = bucketStart; sample < bucketEnd; sample += stride) {
          const amplitude = Math.abs(samples[sample] ?? 0)
          peak = Math.max(peak, amplitude)
          sumSquares += amplitude * amplitude
          sampleCount += 1
        }
      }
      buckets.push({
        startSeconds: bucketStart / decoded.sampleRate,
        endSeconds: bucketEnd / decoded.sampleRate,
        peak: Number(Math.min(1, peak).toFixed(4)),
        rms: Number(Math.sqrt(sumSquares / Math.max(1, sampleCount)).toFixed(4)),
      })
    }
    return {
      durationSeconds,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      startSeconds,
      endSeconds,
      buckets,
    }
  } catch (error) {
    signal.throwIfAborted()
    const wrapped = new Error(`waveform_decode_failed: ${error instanceof Error ? error.message : String(error)}`) as Error & { cause?: unknown }
    wrapped.cause = error
    throw wrapped
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (!signal.aborted) close()
  }
}

const defaultRuntime: MediaToolRuntime = {
  listProjectAssets,
  inspectAsset: loadElementMetadata,
  readWaveform: decodeWaveform,
  readTimeline: readWorkbenchTimeline,
  onTimeout: elapsedMs => logRendererWarn('waveform-read-timed-out', {
    toolName: 'look_at_media', subOperation: 'read_waveform', elapsedMs, timeoutMs: WAVEFORM_READ_TIMEOUT_MS,
  }),
}

export function applyMediaToolCall(toolName: string, args: unknown, runtime: MediaToolRuntime = defaultRuntime, signal?: AbortSignal) {
  return queryProjectMedia(toolName, args, runtime, signal)
}
