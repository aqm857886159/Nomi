import { isProjectExecutionContextCurrent, withProjectAction, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { readAudioDurationSeconds } from '../../media/audioDurationProbe'
import { readImageAspectRatio, readVideoMetadata } from '../../media/videoDurationProbe'
import { applyAdoption } from '../adoption/adoptionApply'
import { createWorkbenchAdoptionPorts } from '../adoption/adoptionStorePorts'
import { parseAssetLibraryDragItems, type AssetLibraryDragPayload } from '../assets/assetLibraryDrag'
import { materializeAssetLibraryItems } from '../assets/assetLibraryMaterialize'
import type { AssetRef } from '../assets/assetTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { trackTimelineAdopted } from '../adoption/adoptGenerationNode'
import { buildClipFromAssetRef } from './buildClipFromAssetRef'
import { appendFrame } from './kernel/timelineGeometry'
import type { TimelineClip, TimelineClipType, TimelineRowTarget } from './timelineTypes'
import { logRendererWarn } from '../../desktop/rendererLog'
import i18n from '../../i18n'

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

/** 素材库拖来的放到亮着的那一处：几份都按勾选的先后接着放，一步撤销。交回来的等它放完；null 说明带来的不是素材。 */
export function dropAssetsOnTimeline(raw: string | null | undefined, drop: { startFrame: number } & TimelineRowTarget, onFailure: (error: unknown) => void): Promise<void> | null {
  const payloads = parseAssetLibraryDragItems(raw)
  if (payloads.length === 0) return null
  // 拖放即动作起点：签发此刻打开的项目，复制与之后写时间轴都只认它。
  const project = withProjectAction((issued) => issued)
  if (!project) return Promise.resolve()
  // 别的项目的素材先复制进本项目（materializeAssetLibraryItems 是画布 / 时间轴共用的唯一关口）。
  return materializeAssetLibraryItems(payloads, project)
    .then(async ({ items, failed }) => {
      if (failed) throw new Error(i18n.t('assetLibrary.copyIntoProjectFailed', { count: failed }))
      const { fps } = useWorkbenchStore.getState().timeline
      const sequence = await Promise.all(items.map(async (item) => {
        const asset = assetRefFromDragPayload(item)
        const clip = asset && await buildAssetTimelineClip(asset, { fps, startFrame: drop.startFrame })
        if (!clip) throw new Error(i18n.t('timelineEditor.adoption.failedRecovered'))
        return { clip }
      }))
      if (!isProjectExecutionContextCurrent(project)) return
      const applied = applyAdoption(createWorkbenchAdoptionPorts(), { kind: 'place', sequence, ...drop })
      if (!applied.ok) throw new Error(applied.error)
      useWorkbenchStore.getState().setTimelineSelection(applied.clipIds)
      sequence.forEach(({ clip }, index) => {
        trackTimelineAdopted(clip.type, items[index].origin.source === 'project' ? 'import' : 'canvas')
      })
    })
    .catch((error: unknown) => { if (isProjectExecutionContextCurrent(project)) onFailure(error) })
}
