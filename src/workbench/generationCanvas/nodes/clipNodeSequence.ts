import { editTimeline, type TimelineOperation } from '../../timeline/kernel/timelineKernel'
import type { TimelineClip, TimelineState } from '../../timeline/timelineTypes'
import { clipNodeTimeline, type ClipNodeMeta, type ClipNodeSource } from './clipNodeModel'

const DEFAULT_FPS = 30

export function clipNodeTimelineFromMeta(meta: ClipNodeMeta, fps = DEFAULT_FPS): TimelineState {
  return clipNodeTimeline(meta, fps)
}

function clipInstanceId(clipId: string): string {
  return clipId.startsWith('clip-') ? clipId.slice('clip-'.length) : clipId
}

function sourceForTimelineClip(meta: ClipNodeMeta, clip: TimelineClip): ClipNodeSource | null {
  const instanceId = clipInstanceId(clip.id)
  const exact = meta.clips.find((source) => source.id === instanceId)
  if (exact) return exact
  return meta.clips.find((source) => source.id === clip.sourceNodeId || source.sourceNodeId === clip.sourceNodeId) ?? null
}

function sourceFromTimelineClip(source: ClipNodeSource, clip: TimelineClip, fps: number, instanceId: string): ClipNodeSource {
  const previousFrameCount = Math.max(1, Math.round(Math.max(0.1, source.durationSeconds) * fps))
  const durationSeconds = clip.type === 'image' || clip.frameCount !== previousFrameCount
    ? Math.max(0.1, clip.frameCount / fps)
    : source.durationSeconds
  const { thumbnailUrl: _oldThumb, ...rest } = source
  return {
    ...rest,
    id: instanceId,
    sourceNodeId: source.sourceNodeId ?? source.id,
    ...(clip.url ? { url: clip.url } : {}),
    ...(clip.thumbnailUrl ? { thumbnailUrl: clip.thumbnailUrl } : {}),
    durationSeconds,
    trimStart: clip.offsetStartFrame / fps,
    trimEnd: (clip.frameCount - clip.offsetEndFrame) / fps,
    timelineStartFrame: clip.startFrame,
    timelineEndFrame: clip.endFrame,
    offsetStartFrame: clip.offsetStartFrame,
    offsetEndFrame: clip.offsetEndFrame,
  }
}

function clipNodeMetaFromTimeline(meta: ClipNodeMeta, timeline: TimelineState, fps = timeline.fps || DEFAULT_FPS): ClipNodeMeta {
  const timelineClips = timeline.tracks.flatMap((track) => track.clips).sort((left, right) => left.startFrame - right.startFrame)
  const nextClips = timelineClips.flatMap((clip) => {
    const source = sourceForTimelineClip(meta, clip)
    if (!source) return []
    return [sourceFromTimelineClip(source, clip, fps, clipInstanceId(clip.id))]
  })
  const nextSelected = meta.selectedClipId && nextClips.some((source) => source.id === meta.selectedClipId)
    ? meta.selectedClipId
    : nextClips[0]?.id
  return {
    ...meta,
    clips: nextClips,
    sourceNodeIds: nextClips.map((source) => source.id),
    ...(nextSelected ? { selectedClipId: nextSelected } : { selectedClipId: undefined }),
  }
}

/** 节点里批量应用内核操作（供统一换版等链路复用，不另写规则）。 */
export function applyClipNodeOperations(
  meta: ClipNodeMeta,
  operations: readonly TimelineOperation[],
  fps = DEFAULT_FPS,
  withSources = meta,
): ClipNodeMeta {
  if (operations.length === 0) return meta
  const timeline = clipNodeTimelineFromMeta(meta, fps)
  const edited = editTimeline(timeline, operations).timeline
  return edited === timeline ? meta : clipNodeMetaFromTimeline(withSources, edited, fps)
}

/** 节点里改片段：递操作给内核。被拒绝或没变化就把原来那份 meta 还回去。withSources：操作要放进新素材时，带着新素材的那份 meta。 */
function editClipNode(meta: ClipNodeMeta, operation: TimelineOperation, fps: number, withSources = meta): ClipNodeMeta {
  return applyClipNodeOperations(meta, [operation], fps, withSources)
}

export function moveClipNode(meta: ClipNodeMeta, clipId: string, startFrame: number, fps = DEFAULT_FPS): ClipNodeMeta {
  return editClipNode(meta, { kind: 'move', clipId, startFrame }, fps)
}

export function splitClipNode(meta: ClipNodeMeta, clipId: string, frame: number, fps = DEFAULT_FPS): ClipNodeMeta {
  return editClipNode(meta, { kind: 'split', clipId, atFrame: frame }, fps)
}

export function resizeClipNode(meta: ClipNodeMeta, clipId: string, edge: 'left' | 'right', deltaFrame: number, ripple = false, fps = DEFAULT_FPS): ClipNodeMeta {
  return editClipNode(meta, { kind: 'trim', clipId, edge, deltaFrame, ripple }, fps)
}

export function removeClipNode(meta: ClipNodeMeta, clipId: string, fps = DEFAULT_FPS): ClipNodeMeta {
  const removed = meta.clips.find((source) => `clip-${source.id}` === clipId || source.id === clipId)
  const next = editClipNode(meta, { kind: 'remove', clipId, closeAllGaps: true }, fps)
  if (!removed) return next
  const sourceNodeId = removed.sourceNodeId ?? removed.id
  const sourceStillPresent = next.clips.some((source) => (source.sourceNodeId ?? source.id) === sourceNodeId)
  if (sourceStillPresent) return next
  const excludedSourceNodeIds = Array.from(new Set([...(next.excludedSourceNodeIds ?? []), sourceNodeId]))
  return { ...next, excludedSourceNodeIds }
}

export function duplicateClipNode(meta: ClipNodeMeta, clipId: string, fps = DEFAULT_FPS): ClipNodeMeta {
  const next = editClipNode(meta, { kind: 'duplicate', clipId }, fps)
  const existing = new Set(meta.clips.map((clip) => clip.id))
  const copy = next.clips.find((clip) => !existing.has(clip.id))
  return copy ? { ...next, selectedClipId: copy.id } : next
}

export function nudgeClipNode(meta: ClipNodeMeta, clipId: string, deltaFrame: number, fps = DEFAULT_FPS): ClipNodeMeta {
  const clip = clipNodeTimelineFromMeta(meta, fps).tracks[0].clips.find((item) => item.id === clipId)
  return clip ? moveClipNode(meta, clipId, Math.max(0, clip.startFrame + deltaFrame), fps) : meta
}

/**
 * 在 boundaryFrame 处插入一个新片段（素材拖进剪辑节点），后面的片段只在会重叠时整体后推。
 * 同一份素材可以多次拖入：已有同 id 时给实例起新 id，sourceNodeId 仍指向原素材。
 */
export function insertClipNodeSourceAt(meta: ClipNodeMeta, source: ClipNodeSource, boundaryFrame: number, fps = DEFAULT_FPS): ClipNodeMeta {
  const taken = new Set(meta.clips.map((clip) => clip.id))
  let id = source.id
  for (let n = 2; taken.has(id); n += 1) id = `${source.id}~${n}`
  const instance: ClipNodeSource = { ...source, id, sourceNodeId: source.sourceNodeId ?? source.id }
  const [clip] = clipNodeTimelineFromMeta({ ...meta, clips: [instance] }, fps).tracks[0].clips
  const startFrame = Math.max(0, Math.round(boundaryFrame))
  return editClipNode(meta, { kind: 'place', sequence: [{ clip }], startFrame, layer: 0 }, fps, {
    ...meta,
    clips: [...meta.clips, instance],
    excludedSourceNodeIds: (meta.excludedSourceNodeIds ?? []).filter((excluded) => excluded !== source.id && excluded !== source.sourceNodeId),
    selectedClipId: id,
  })
}
