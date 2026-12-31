import { userFailureText } from '../observability/userText'
import { isProjectExecutionContextCurrent, withProjectAction, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { readAudioDurationSeconds } from '../../media/audioDurationProbe'
import { readImageAspectRatio, readVideoMetadata } from '../../media/videoDurationProbe'
import { applyAdoption } from '../adoption/adoptionApply'
import { createWorkbenchAdoptionPorts } from '../adoption/adoptionStorePorts'
import { parseAssetLibraryDragItems, type AssetLibraryDragPayload } from '../assets/assetLibraryDrag'
import { materializeAssetLibraryItems } from '../assets/assetLibraryMaterialize'
import { assetToDragPayload } from '../assets/assetLibraryUsage'
import { mediaSource, type AssetRef } from '../assets/assetTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { refusedWhileLookingBack } from './timelineCommit'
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
  const renderUrl = mediaSource(payload.kind, payload.renderUrl)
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
  if (asset.kind === 'model3d' || !mediaSource(asset.kind, asset.renderUrl)) return null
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

type DropTarget = { startFrame: number } & TimelineRowTarget
class AssetPlacementError extends Error {}

/** 归入当前项目和恢复情况只由放置操作本身告知。未知故障不能断言已恢复。 */
export function assetPlacementFailureText(error: unknown): string {
  if (error instanceof AssetPlacementError) return error.message
  return userFailureText('timelineEditor.adoption.failed', error)
}

/** 明示加入和拖放仅落点不同。先把素材归到当前项目，再构建整批片段，一次采纳。 */
async function placeAssets(payloads: AssetLibraryDragPayload[], project: ProjectExecutionContext, drop?: DropTarget): Promise<boolean> {
  if (refusedWhileLookingBack(useWorkbenchStore.getState())) return false
  const { items, failed } = await materializeAssetLibraryItems(payloads, project)
  if (failed) throw new AssetPlacementError(i18n.t('assetLibrary.copyIntoProjectFailed', { count: failed }))
  if (!isProjectExecutionContextCurrent(project)) return false
  const { fps } = useWorkbenchStore.getState().timeline
  const sequence = await Promise.all(items.map(async (item) => {
    const asset = assetRefFromDragPayload(item)
    const clip = asset && await buildAssetTimelineClip(asset, { fps, startFrame: drop?.startFrame ?? 0 })
    if (!clip) throw new AssetPlacementError(i18n.t('timelineEditor.adoption.failedRecovered'))
    return { clip }
  }))
  if (!sequence.length || !isProjectExecutionContextCurrent(project)) return false
  const store = useWorkbenchStore.getState()
  if (refusedWhileLookingBack(store)) return false
  const { clip } = sequence[0]
  // 拖放放到亮着的那一处（行与起点一并交给内核）；按钮只追加到对应轨道的末尾。
  const applied = applyAdoption(createWorkbenchAdoptionPorts(), drop
    ? { kind: 'place', sequence, ...drop }
    : sequence.length === 1
      ? { kind: 'place', clips: [{ clip, startFrame: appendFrame(store.timeline, clip.type) }], whenOccupied: 'refuse' }
      : { kind: 'place', sequence, startFrame: appendFrame(store.timeline, clip.type) })
  if (!applied.ok) {
    throw new AssetPlacementError(i18n.t(applied.recovered ? 'timelineEditor.adoption.failedRecovered' : 'timelineEditor.adoption.needsRecovery'), { cause: applied.error })
  }
  if (!drop) store.setTimelinePanelCollapsed(false)
  store.setTimelineSelection(applied.clipIds)
  sequence.forEach(({ clip: placed }, index) => {
    trackTimelineAdopted(placed.type, items[index].origin.source === 'project' ? 'import' : 'canvas')
  })
  return true
}

export async function addAssetToTimelineEnd(asset: AssetRef, project: ProjectExecutionContext, onFailure?: (message: string) => void): Promise<boolean> {
  try {
    const payload = assetToDragPayload(asset)
    if (!payload.renderUrl) return false
    return await placeAssets([payload], project)
  } catch (error) {
    if (isProjectExecutionContextCurrent(project)) {
      logRendererWarn('timeline-append-failed', undefined, error)
      onFailure?.(assetPlacementFailureText(error))
    }
    return false
  }
}

/** 素材库拖来的放到亮着的那一处：几份都按勾选的先后接着放，一步撤销。交回来的等它放完；null 说明带来的不是素材。 */
export function dropAssetsOnTimeline(raw: string | null | undefined, drop: DropTarget, onFailure: (error: unknown) => void): Promise<void> | null {
  const payloads = parseAssetLibraryDragItems(raw)
  if (payloads.length === 0) return null
  // 拖放即动作起点：签发此刻打开的项目，复制与之后写时间轴都只认它。
  const project = withProjectAction((issued) => issued)
  if (!project) return Promise.resolve()
  return placeAssets(payloads, project, drop)
    .then(() => undefined)
    .catch((error: unknown) => { if (isProjectExecutionContextCurrent(project)) onFailure(error) })
}
