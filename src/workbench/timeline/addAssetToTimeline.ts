import { isProjectExecutionContextCurrent, withProjectAction, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { readAudioDurationSeconds } from '../../media/audioDurationProbe'
import { readImageAspectRatio, readVideoMetadata } from '../../media/videoDurationProbe'
import { applyAdoption } from '../adoption/adoptionApply'
import { createWorkbenchAdoptionPorts } from '../adoption/adoptionStorePorts'
import { parseAssetLibraryDragItems, type AssetLibraryDragPayload } from '../assets/assetLibraryDrag'
import { materializeAssetLibraryItems } from '../assets/assetLibraryMaterialize'
import type { AssetKind, AssetRef } from '../assets/assetTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { trackTimelineAdopted } from '../adoption/adoptGenerationNode'
import { buildClipFromAssetRef } from './buildClipFromAssetRef'
import { appendFrame } from './kernel/timelineGeometry'
import type { TimelineClip, TimelineClipType } from './timelineTypes'
import { logRendererWarn } from '../../desktop/rendererLog'
import i18n from '../../i18n'

export type AssetDropResolution =
  | { status: 'accept'; asset: TimelineAssetRef }
  | { status: 'reject'; expectedTrack: TimelineClipType }

type TimelineAssetRef = AssetRef & { kind: TimelineClipType }

type MediaProbes = {
  readVideoMetadata: typeof readVideoMetadata
  readAudioDuration: (url: string) => Promise<number | null>
}

const DEFAULT_PROBES: MediaProbes = {
  readVideoMetadata,
  readAudioDuration: readAudioDurationSeconds,
}

function validDurationSeconds(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** Normalize the drag contract back to the shared AssetRef contract. */
export function assetRefFromDragPayload(payload: AssetLibraryDragPayload): TimelineAssetRef | null {
  const renderUrl = typeof payload.renderUrl === 'string' ? payload.renderUrl.trim() : ''
  if (!renderUrl) return null
  if (payload.kind !== 'image' && payload.kind !== 'video' && payload.kind !== 'audio') return null
  const id = payload.origin.source === 'project' ? payload.origin.relativePath : payload.origin.nodeId
  if (!id) return null
  const durationSeconds = validDurationSeconds(payload.durationSeconds)
  return {
    id,
    kind: payload.kind,
    name: payload.name,
    renderUrl,
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    source: payload.origin.source === 'project' ? 'project' : 'canvas',
    origin: payload.origin,
  }
}

export function resolveAssetDrop(
  payload: AssetLibraryDragPayload,
  trackType: TimelineClipType,
): AssetDropResolution | null {
  const asset = assetRefFromDragPayload(payload)
  if (!asset) return null
  return asset.kind === trackType
    ? { status: 'accept', asset }
    : { status: 'reject', expectedTrack: asset.kind }
}

export async function buildAssetTimelineClip(
  asset: AssetRef,
  options: { fps: number; startFrame: number },
  probes: MediaProbes = DEFAULT_PROBES,
): Promise<TimelineClip | null> {
  if (asset.kind === 'model3d') return null
  const knownDuration = validDurationSeconds(asset.durationSeconds)
  let video: Awaited<ReturnType<MediaProbes['readVideoMetadata']>> = null
  let probedDuration: number | null | undefined
  try {
    video = asset.kind === 'video' ? await probes.readVideoMetadata(asset.renderUrl) : null
    probedDuration = asset.kind === 'audio' ? await probes.readAudioDuration(asset.renderUrl) : video?.durationSeconds
  } catch (error) {
    if (knownDuration === undefined) throw error
  }
  const durationSeconds = validDurationSeconds(probedDuration) ?? knownDuration
  if (asset.kind !== 'image' && durationSeconds === undefined) return null
  const sourceAspectRatio = asset.kind === 'image' ? await readImageAspectRatio(asset.renderUrl) : video?.aspectRatio
  const clip = buildClipFromAssetRef(asset, { ...options, durationSeconds })
  return clip && sourceAspectRatio ? { ...clip, sourceAspectRatio } : clip
}

/**
 * Add one asset at an explicit timeline position. Drag and picker share buildAssetTimelineClip.
 * project: issued at the drop / pick; a probe that outlives it never writes the next project's timeline.
 */
export async function addAssetToTimeline(
  asset: AssetRef,
  options: { fps: number; startFrame: number },
  project: ProjectExecutionContext,
): Promise<TimelineClip | null> {
  const clip = await buildAssetTimelineClip(asset, options)
  if (!clip || !isProjectExecutionContextCurrent(project)) return null
  useWorkbenchStore.getState().addTimelineClipAtFrame(clip, options.startFrame)
  trackTimelineAdopted(clip.type, asset.source === 'canvas' ? 'canvas' : 'import')
  return clip
}

/** Preview-source click action: probe, append, then reveal the result. */
export async function addAssetToTimelineEnd(asset: AssetRef, project: ProjectExecutionContext): Promise<boolean> {
  const initialTimeline = useWorkbenchStore.getState().timeline
  let clip: TimelineClip | null
  try {
    clip = await buildAssetTimelineClip(asset, { fps: initialTimeline.fps, startFrame: 0 })
  } catch (error) {
    // A failed media probe is a failed primary action, not a recent use. Keep
    // the picker responsive and let callers decide how to surface the error.
    logRendererWarn('timeline-append-probe-failed', undefined, error)
    return false
  }
  if (!clip || !isProjectExecutionContextCurrent(project)) return false
  const store = useWorkbenchStore.getState()
  store.addTimelineClipAtFrame(clip, appendFrame(store.timeline, clip.type))
  store.setTimelinePanelCollapsed(false)
  trackTimelineAdopted(clip.type, asset.source === 'canvas' ? 'canvas' : 'import')
  return true
}

/** 几段素材一起放上时间轴：单件由内核找最近的空位，整批按先后插进去，已有的镜头一起让位。放好就选中。 */
export function placeSourceClips(clips: readonly TimelineClip[], startFrame: number, from: readonly ('import' | 'canvas')[]): void {
  const applied = applyAdoption(createWorkbenchAdoptionPorts(), clips.length === 1
    ? { kind: 'place', clips: [{ clip: clips[0], startFrame }] }
    : { kind: 'place', sequence: clips.map((clip) => ({ clip })), startFrame })
  if (!applied.ok) throw new Error(applied.error)
  useWorkbenchStore.getState().setTimelineSelection(applied.clipIds)
  clips.forEach((clip, index) => trackTimelineAdopted(clip.type, from[index]))
}

/** Parse and route an asset-library drop without duplicating media-kind logic in track components. */
export function tryAddAssetFromDragData(
  raw: string | null | undefined,
  options: { fps: number; startFrame: number; targetTrackType: TimelineClipType; onFailure: (error: unknown) => void },
): ({ status: 'accept'; kind: AssetKind } | { status: 'reject'; expectedTrack: TimelineClipType }) | null {
  const payloads = parseAssetLibraryDragItems(raw)
  const [payload] = payloads
  if (!payload) return null
  // 拖放即动作起点：签发此刻打开的项目，复制与之后写时间轴都只认它。
  const project = withProjectAction((issued) => issued)
  if (!project) return null
  const resolution = resolveAssetDrop(payload, options.targetTrackType)
  if (!resolution) return null
  if (resolution.status === 'reject') return resolution
  // 别的项目的素材先复制进本项目（materializeAssetLibraryItems 是画布 / 时间轴共用的唯一关口）。
  void materializeAssetLibraryItems(payloads, project)
    .then(async ({ items, failed }) => {
      if (failed) throw new Error(i18n.t('assetLibrary.copyIntoProjectFailed', { count: failed }))
      const sequence = await Promise.all(items.map(async (item) => {
        const asset = assetRefFromDragPayload(item)
        const clip = asset && await buildAssetTimelineClip(asset, options)
        if (!clip) throw new Error(i18n.t('timelineEditor.adoption.failedRecovered'))
        return clip
      }))
      if (isProjectExecutionContextCurrent(project)) placeSourceClips(sequence, options.startFrame, items.map((item) => item.origin.source === 'project' ? 'import' : 'canvas'))
    })
    .catch((error: unknown) => { if (isProjectExecutionContextCurrent(project)) options.onFailure(error) })
  return { status: 'accept', kind: resolution.asset.kind }
}
