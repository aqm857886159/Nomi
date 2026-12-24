import type { ExportPreset, ExportQuality, ExportResolution } from './exportTypes'
import type { ExportableManifest, OnThisComputer, RendererRenderAsset, RendererRenderManifestRequest } from './exportTypes'
import { isDefaultFraming } from '../timeline/clipFraming'
import { isDefaultClipAudio } from '../timeline/clipAudio'
import { readTimeline, type ReadAsset, type ReadClip } from '../timeline/kernel/timelineReading'
import type { TimelineState } from '../timeline/timelineTypes'
import type { PreviewAspectRatio } from '../workbenchTypes'

const THIN_TIMELINE_MODEL_WARNING =
  'Timeline model exposes image/video/audio clips and text overlays; effect and keyframe entities are not first-class timeline tracks yet.'

const OMIT_UNSUPPORTED_TRACKS_WARNING =
  'Renderer request omits effect/keyframe tracks instead of synthesizing unsupported timeline data.'

function buildAsset({ id, type, url, hasAudio }: ReadAsset, name: string | undefined): RendererRenderAsset {
  return { id, kind: type, ...(name ? { name } : {}), ...(url ? { url } : {}), ...(hasAudio === undefined ? {} : { hasAudio }) }
}

function buildClip(
  { id, type, assetId, startFrame, endFrame, sourceStartFrame, sourceEndFrame, framing, audio }: ReadClip,
): RendererRenderManifestRequest['timeline']['tracks'][number]['clips'][number] {
  // 取景和音量只在非默认时携带：默认的片段不增 manifest 体积、不动既有快照。
  return {
    id, assetId, startFrame, endFrame, sourceStartFrame, sourceEndFrame,
    ...(isDefaultFraming(framing) ? {} : { transform: framing }),
    ...(type !== 'image' && !isDefaultClipAudio(audio) ? { audio } : {}),
  }
}

type RenderManifestOptions = {
  projectId: string
  timeline: TimelineState
  aspectRatio: PreviewAspectRatio
  resolution: Exclude<ExportResolution, 'source'>
  quality: ExportQuality
  preset: ExportPreset
}

/** 时间轴 → 清单。素材都在本机的时间轴才搭得出能导出的清单；还有没存下来的，搭出来只能拿去看。 */
export function buildRenderManifestRequest(options: RenderManifestOptions & { timeline: OnThisComputer }): ExportableManifest
export function buildRenderManifestRequest(options: RenderManifestOptions): RendererRenderManifestRequest
export function buildRenderManifestRequest(options: RenderManifestOptions): RendererRenderManifestRequest {
  const { fps, durationFrames, width, height, assets, ...reading } = readTimeline(options.timeline, options)
  const tracks = reading.tracks
    .filter((track) => track.clips.length > 0)
    .map(({ id, type, clips }) => ({ id, kind: type, type, clips: clips.map(buildClip) }))
  const warnings = [THIN_TIMELINE_MODEL_WARNING, OMIT_UNSUPPORTED_TRACKS_WARNING]

  const transitions = reading.transitions.map((transition) => ({
    fromClipId: transition.fromClipId,
    toClipId: transition.toClipId,
    type: transition.type,
    ...(transition.durationFrames ? { durationFrames: transition.durationFrames } : {}),
  }))

  const labels = new Map(options.timeline.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip.label])))
  // 从后往前放，留下的是第一次用到它的那段。
  const names = new Map(tracks.flatMap((track) => track.clips).sort((a, b) => b.startFrame - a.startFrame).map((clip) => [clip.assetId, labels.get(clip.id)]))

  if (tracks.length === 0) {
    warnings.unshift('Timeline has no image or video clips to render.')
  }

  return {
    version: 1,
    projectId: options.projectId,
    createdAt: new Date().toISOString(),
    timeline: {
      fps,
      durationFrames,
      range: { startFrame: 0, endFrame: durationFrames },
      tracks,
      ...(transitions.length > 0 ? { transitions } : {}),
    },
    profile: {
      preset: options.preset,
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'none',
      audioMode: 'mute',
      width,
      height,
      fps,
      pixelFormat: 'yuv420p',
      quality: options.quality,
    },
    assets: Object.fromEntries(Object.entries(assets).map(([id, asset]) => [id, buildAsset(asset, names.get(id))])),
    diagnostics: { warnings },
  }
}
