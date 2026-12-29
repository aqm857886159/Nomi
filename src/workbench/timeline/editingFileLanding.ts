import pLimit from 'p-limit'
import { applyAdoption } from '../adoption/adoptionApply'
import { trackTimelineAdopted } from '../adoption/adoptGenerationNode'
import { timelineRevisionOf } from '../adoption/adoptionProposalKey'
import { createWorkbenchAdoptionPorts } from '../adoption/adoptionStorePorts'
import type { WorkbenchAssetDto } from '../api/assetUploadApi'
import { IMPORT_CONCURRENCY } from '../assets/uploadClassification'
import { assetRefFromDesktopAsset } from '../assets/useAllProjectAssets'
import { isProjectExecutionContextCurrent, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { assetRefFromDragPayload, buildAssetTimelineClip } from './addAssetToTimeline'
import { buildClipFromAssetRef } from './buildClipFromAssetRef'
import { isLookingBack } from './timelineCommit'
import type { TimelineDrop } from './timelineDropIn'
import type { TimelineClip } from './timelineTypes'

/** Before a drop only the MIME type is available. A folder has no declared duration or media type. */
export function incomingFileKind(
  data: { items?: ArrayLike<Pick<DataTransferItem, 'kind' | 'type'>> | null; files?: ArrayLike<Pick<File, 'type'>> | null },
): TimelineClip['type'] {
  const fileItems = Array.from(data.items ?? []).filter((item) => item.kind === 'file')
  const types = fileItems.length > 0
    ? fileItems.map((item) => item.type)
    : Array.from(data.files ?? [], (file) => file.type)
  let sawImage = false
  let sawAudio = false
  for (const raw of types) {
    const type = raw.trim().toLowerCase()
    if (!type || type.startsWith('video/')) return 'video'
    if (type.startsWith('image/')) sawImage = true
    else if (type.startsWith('audio/')) sawAudio = true
  }
  if (sawImage) return 'image'
  return sawAudio ? 'audio' : 'video'
}

export type EditingFilePlacement = { placed: number; skipped: string[] } & (
  | { status: 'placed' | 'empty' | 'stale' | 'cancelled' }
  | { status: 'failed'; error: string; recovered: boolean }
)
// Import-root-relative only. A display name must not change the stored asset or the clip.
export type EditingFileReceipt = WorkbenchAssetDto & { readonly inputName?: string }
export type EditingFileLanding = {
  place(assets: readonly EditingFileReceipt[], signal?: AbortSignal): Promise<EditingFilePlacement>
}

/** 文件夹按落点新增，换件交回原片段。这里只核素材并建片，不写入时间轴。 */
export async function clipFromReceipt(dto: WorkbenchAssetDto, fps: number, target?: Pick<TimelineClip, 'type' | 'startFrame'>) {
  const ref = assetRefFromDesktopAsset(dto)
  if (!ref || ref.origin.source !== 'project' || (target && ref.kind !== target.type)) return null
  const startFrame = target?.startFrame ?? 0
  const media = assetRefFromDragPayload(ref)
  if (!media) return null
  const asset = { ...ref, ...media }
  // 入库已量好的素材不用再开一次。未知时长交回原来的探测口，不能把默认秒数当实测。
  if ((asset.kind === 'image' || asset.durationSeconds !== undefined) && (asset.kind === 'audio' || asset.aspectRatio)) {
    const clip = buildClipFromAssetRef(asset, { fps, startFrame, durationSeconds: asset.durationSeconds })
    return clip && asset.aspectRatio ? { ...clip, sourceAspectRatio: asset.aspectRatio } : clip
  }
  return buildAssetTimelineClip(asset, { fps, startFrame })
}

/** 松手时调用。闭包只留语义落点与项目/时间轴身份，不带事件、DOM 或全局的最后一次拖放。 */
export function createEditingFileLanding(project: ProjectExecutionContext, target: TimelineDrop): EditingFileLanding | null {
  const current = useWorkbenchStore.getState()
  const { timeline, timelineHistory } = current
  if (isLookingBack(current) || timelineHistory.gestureBase() !== undefined) return null
  if (project.signal.aborted || !isProjectExecutionContextCurrent(project)) return null
  const { startFrame, layer, insert, rowKind } = target
  if (!Number.isSafeInteger(startFrame) || startFrame < 0 || !Number.isSafeInteger(layer)) return null
  const drop = { startFrame, layer, insert, rowKind }
  const { fps } = timeline
  const revision = timelineRevisionOf(timeline)
  const unchanged = () => {
    const state = useWorkbenchStore.getState()
    return !isLookingBack(state) && state.timelineHistory === timelineHistory && timelineHistory.gestureBase() === undefined
      && state.timeline.fps === fps && timelineRevisionOf(state.timeline) === revision
  }
  let used = false
  return {
    async place(assets, signal) {
      const stopped = () => signal?.aborted || project.signal.aborted || !isProjectExecutionContextCurrent(project)
      const none = { placed: 0, skipped: [] }
      if (stopped()) return { ...none, status: 'cancelled' }
      if (used || !unchanged() || assets.some(asset => asset.projectId !== project.binding.projectId)) {
        return { ...none, status: 'stale' }
      }
      used = true
      const limit = pLimit(IMPORT_CONCURRENCY)
      const prepared = await Promise.allSettled(assets.map(asset => limit(() => stopped() ? null : clipFromReceipt(asset, fps))))
      if (stopped()) return { ...none, status: 'cancelled' }
      if (!unchanged()) return { ...none, status: 'stale' }

      const sequence: { clip: TimelineClip }[] = []
      const skipped: string[] = []
      prepared.forEach((entry, index) => {
        if (entry.status === 'fulfilled' && entry.value) sequence.push({ clip: entry.value })
        else skipped.push(assets[index].inputName ?? assets[index].name)
      })
      if (!sequence.length) return { status: 'empty', placed: 0, skipped }
      const applied = applyAdoption(createWorkbenchAdoptionPorts(), { kind: 'place', sequence, ...drop })
      if (!applied.ok) return { status: 'failed', error: applied.error, recovered: applied.recovered, placed: 0, skipped }
      const state = useWorkbenchStore.getState()
      if (!stopped() && !isLookingBack(state) && state.timelineHistory === timelineHistory && state.timeline === applied.timeline) {
        state.setTimelineSelection(applied.clipIds)
        for (const { clip } of sequence) trackTimelineAdopted(clip.type, 'import')
      }
      return { status: 'placed', placed: applied.clipIds.length, skipped }
    },
  }
}
