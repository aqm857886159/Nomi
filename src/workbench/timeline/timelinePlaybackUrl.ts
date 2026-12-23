import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { resultUrl } from '../generationCanvas/runner/referenceUrl'
import { clipSourceNode, clipTake } from './clipSource'
import type { TimelineClip, TimelineState } from './timelineTypes'

/** 片段此刻该放哪个地址：它用的那一版搬了家就跟过去；说不出是哪一版，只有没地址的片段才用节点当前产物。 */
export function resolveTimelineClipPlaybackUrl(
  clip: TimelineClip | null | undefined,
  nodes: readonly GenerationCanvasNode[],
): string {
  if (!clip) return ''
  const clipUrl = clip.url?.trim() ?? ''
  const node = clipSourceNode(clip, nodes)
  if (!node) return clipUrl
  return resultUrl(clipUrl ? clipTake(clip, node) : node.result) || clipUrl
}

export function resolveTimelinePlaybackUrls(timeline: TimelineState, nodes: readonly GenerationCanvasNode[]): TimelineState {
  let changed = false
  const tracks = timeline.tracks.map((track) => {
    let trackChanged = false
    const clips = track.clips.map((clip) => {
      const nextUrl = resolveTimelineClipPlaybackUrl(clip, nodes)
      if (!nextUrl || nextUrl === clip.url) return clip
      trackChanged = true
      changed = true
      return { ...clip, url: nextUrl }
    })
    return trackChanged ? { ...track, clips } : track
  })
  return changed ? { ...timeline, tracks } : timeline
}
