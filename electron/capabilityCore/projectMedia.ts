import { listProjectAssets } from '../assets/projectAssetStore'
import { resolveFfmpegPath } from '../export/ffmpegRunner'
import { probeMediaMetadata, runBoundedProcess } from '../export/mediaProbe'
import { parseLocalAssetUrl } from '../protocol/localProtocol'
import { readBoundProject } from './projectSnapshot'
import { assetReadSemanticInputSchema, projectAssetReadResult } from '../shared/agentCapabilities/assetRead'
import type { ProjectBinding } from '../shared/projectBinding'
import {
  listMediaPages, queryProjectMedia, WAVEFORM_READ_TIMEOUT_MS,
  type MediaToolRuntime, type ProjectMediaAsset,
} from '../shared/projectMediaQuery'
import { normalizeTimeline } from '../shared/timeline/timelineMath'

function source(asset: ProjectMediaAsset) {
  const file = parseLocalAssetUrl(asset.renderUrl)
  if (!file || file.projectId !== asset.projectId) throw new Error('media_not_found')
  return file.filePath
}

// FFmpeg computes one bounded statistics record per bucket. No unbounded PCM buffers,
// renderer, or caller-supplied paths are involved.
const readWaveform: MediaToolRuntime['readWaveform'] = async (asset, range, signal) => {
  const file = source(asset)
  const { sampleRate, channels, durationSeconds } = await probeMediaMetadata(file, { signal })
  if (!sampleRate || !channels || !durationSeconds) throw new Error('waveform_decode_failed')
  const startSeconds = range.startSeconds
  const endSeconds = Math.min(durationSeconds, range.endSeconds ?? durationSeconds)
  if (startSeconds >= endSeconds) throw new Error('Waveform range is outside the media duration')
  const samples = Math.ceil((endSeconds - startSeconds) * sampleRate / range.buckets)
  const result = await runBoundedProcess(resolveFfmpegPath(), [
    '-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe', '-ss', String(startSeconds), '-i', file,
    '-vn', '-t', String(endSeconds - startSeconds), '-af',
    `atrim=duration=${endSeconds - startSeconds},asetnsamples=n=${samples}:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level+RMS_level,ametadata=print:file=-`,
    '-f', 'null', '-',
  ], { signal, timeoutMs: WAVEFORM_READ_TIMEOUT_MS, maxStdoutBytes: 256 * 1024, maxStderrBytes: 4096 })
  const amplitude = (db: string) => {
    if (db === '-inf') return 0
    const value = Number(db)
    if (!Number.isFinite(value)) throw new Error('waveform_decode_failed')
    return Math.min(1, 10 ** (value / 20))
  }
  const buckets = result.stdout.split('frame:').slice(1).map((frame, index) => {
    const peak = /Overall\.Peak_level=(\S+)/.exec(frame)?.[1]
    const rms = /Overall\.RMS_level=(\S+)/.exec(frame)?.[1]
    if (!peak || !rms) throw new Error('waveform_decode_failed')
    return {
      startSeconds: startSeconds + index * samples / sampleRate,
      endSeconds: Math.min(endSeconds, startSeconds + (index + 1) * samples / sampleRate),
      peak: amplitude(peak), rms: amplitude(rms),
    }
  })
  if (result.code !== 0 || !buckets.length) throw new Error('waveform_decode_failed')
  return { sampleRate, channels, durationSeconds, startSeconds, endSeconds, buckets }
}

export async function executeProjectMedia(binding: ProjectBinding, input: unknown, signal?: AbortSignal) {
  const { projectId } = binding
  const query = assetReadSemanticInputSchema.parse(input)
  const project = readBoundProject(binding)
  const result = await queryProjectMedia(query.operation, { ...query, projectId }, {
    listProjectAssets: (id, abort) => listMediaPages(id, async request => listProjectAssets(request), abort),
    inspectAsset: async asset => {
      const { kind: _kind, pixelFormat: _pixel, streamCount: _streams, ...metadata } = await probeMediaMetadata(source(asset), { signal })
      return metadata
    },
    readTimeline: () => normalizeTimeline((project.payload as { timeline?: unknown })?.timeline),
    readWaveform,
  }, signal)
  signal?.throwIfAborted()
  readBoundProject(binding)
  return projectAssetReadResult(result, query.operation)
}
