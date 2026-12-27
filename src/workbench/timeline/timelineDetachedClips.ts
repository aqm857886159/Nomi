import { layerOf } from './kernel/timelineClips'
import type { TimelineClip, TimelineState, TimelineTransition } from './timelineTypes'

/** 画布节点被删时从时间轴摘下的那一批：连同所在的行与被牵连的转场，供撤销原样放回。摘空的那一行会收掉，所以还记着它是第几层。 */
export type DetachedClips = {
  clips: Array<{ trackId: string; layer: number | undefined; clip: TimelineClip }>
  transitions: TimelineTransition[]
}

// 摘下待放回的 clip 按节点封顶（够一次大批量删除 + 撤销；超出丢最早的）。
const DETACHED_CLIPS_LIMIT = 500

/** 这些画布节点在时间轴上的全部片段（跨轨、含同节点的多个产物）和挂在它们身上的转场；没有就返回 null。 */
export function clipsOfNodes(timeline: TimelineState, nodeIds: readonly string[]): DetachedClips | null {
  const wanted = new Set(nodeIds.map((id) => String(id || '').trim()).filter(Boolean))
  const clips = timeline.tracks.flatMap((track) => track.clips.filter((clip) => wanted.has(clip.sourceNodeId)).map((clip) => ({ trackId: track.id, layer: layerOf(timeline, track.id), clip })))
  if (clips.length === 0) return null
  const ids = new Set(clips.map(({ clip }) => clip.id))
  return { clips, transitions: (timeline.transitions ?? []).filter((item) => ids.has(item.fromClipId) || ids.has(item.toClipId)) }
}

/** 把刚摘下的一批按 sourceNodeId 记进暂存（撤销放回节点时按节点取回）。同一段又摘一次就换成新的那份，暂存里一段只有一份。 */
export function stashDetachedClips(stash: Record<string, DetachedClips>, detached: DetachedClips): Record<string, DetachedClips> {
  const next = { ...stash }
  for (const piece of detached.clips) {
    const id = piece.clip.sourceNodeId
    const earlier = (next[id]?.clips ?? []).filter(({ clip }) => clip.id !== piece.clip.id)
    next[id] = { clips: [...earlier, piece], transitions: detached.transitions }
  }
  return Object.fromEntries(Object.entries(next).slice(-DETACHED_CLIPS_LIMIT))
}

/** 取出这些节点名下暂存的一批（合并成一份）并从暂存里移除；没有就返回 null。 */
export function takeDetachedClips(
  stash: Record<string, DetachedClips>,
  nodeIds: readonly string[],
): { detached: DetachedClips; remaining: Record<string, DetachedClips> } | null {
  const taken = nodeIds.filter((id) => stash[id])
  if (taken.length === 0) return null
  return {
    detached: { clips: taken.flatMap((id) => stash[id].clips), transitions: taken.flatMap((id) => stash[id].transitions) },
    remaining: Object.fromEntries(Object.entries(stash).filter(([id]) => !taken.includes(id))),
  }
}
