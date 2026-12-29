import React from 'react'
import { create } from 'zustand'
import type { CanvasPreviewFields } from '../../../electron/shared/canvas/canvasMediaPreview'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { clipNodeTimeline, readClipNodeMeta } from '../generationCanvas/nodes/clipNodeModel'
import { resultUrl } from '../generationCanvas/runner/referenceUrl'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { declareStoreLifetime } from '../project/storeLifetime'
import { clipSource, clipSourceNode, clipTake } from './clipSource'
import type { TimelineClip, TimelineState } from './timelineTypes'
import { useClipSourceNode } from './useTimelineClipName'

type SavedMedia = CanvasPreviewFields & { url: string }
export type SavedLinks = ReadonlyMap<string, SavedMedia>
/** 网页链接 → 存好的本机那份（地址、小图、时长）。只是主进程答案的影子：存好一条记一笔，离开项目清空，不落盘。导出不看它：文件可能刚被删掉。 */
export const useSavedLinks = create<{ local: SavedLinks }>(() => ({ local: new Map() }))
declareStoreLifetime({ store: 'useSavedLinks', fields: { local: 'project' }, releaseProject: () => useSavedLinks.setState({ local: new Map() }) })

/** 项目里有哪几条时间轴，只在这里数：主时间轴，加每个剪辑节点自己那条。 */
export function projectTimelines(main: TimelineState, nodes: readonly GenerationCanvasNode[]): TimelineState[] {
  return [main, ...nodes.map((node) => clipNodeTimeline(readClipNodeMeta(node.meta)))]
}

/** 片段用的那一版搬了家就跟过去；说不出是哪一版，只有没地址的片段才用节点当前产物。 */
function sourceMedia(clip: TimelineClip, node: GenerationCanvasNode | undefined): SavedMedia {
  const clipUrl = clip.url?.trim() ?? ''
  const take = node && (clipUrl ? clipTake(clip, node) : node.result)
  const url = resultUrl(take)
  return url ? { url, thumbnailUrl: take?.thumbnailUrl } : { url: clipUrl, thumbnailUrl: clip.thumbnailUrl }
}

function resolveClipWithNode(clip: TimelineClip, node: GenerationCanvasNode | undefined, saved: SavedLinks): TimelineClip {
  const source = sourceMedia(clip, node)
  const { url, thumbnailUrl } = saved.get(source.url) ?? source
  return !url || url === clip.url ? clip : { ...clip, url, thumbnailUrl }
}

export function playableClipWithNode(clip: TimelineClip, node: GenerationCanvasNode | undefined, saved: SavedLinks): TimelineClip {
  return resolveClipWithNode(clip, node, saved)
}

/** 这一段放哪份文件，只从这里出。小图跟着文件一起换：旧小图多半是网页封面，和旧地址一起过期。没搬家就是原来那段。 */
export function playableClip(clip: TimelineClip, nodes: readonly GenerationCanvasNode[], saved: SavedLinks): TimelineClip {
  return resolveClipWithNode(clip, clipSourceNode(clip, nodes), saved)
}

export function resolveTimelinePlaybackUrls(timeline: TimelineState, nodes: readonly GenerationCanvasNode[], saved: SavedLinks): TimelineState {
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  let changed = false
  const tracks = timeline.tracks.map((track) => {
    let trackChanged = false
    const clips = track.clips.map((clip) => {
      const source = clipSource(clip)
      const node = source?.kind === 'canvas-node' ? nodesById.get(source.nodeId) : undefined
      const next = resolveClipWithNode(clip, node, saved)
      if (next !== clip) trackChanged = changed = true
      return next
    })
    return trackChanged ? { ...track, clips } : track
  })
  return changed ? { ...timeline, tracks } : timeline
}

/** 要放的时间轴：每一段都已经换成该放的地址。只读节点结果、不读位置，画布拖动不会让预览跟着重渲。 */
export function usePlayableTimeline(timeline: TimelineState): TimelineState {
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const saved = useSavedLinks((state) => state.local)
  return React.useMemo(() => resolveTimelinePlaybackUrls(timeline, nodes, saved), [timeline, nodes, saved])
}

/** 时间轴上的一段：同一个答案，只跟着自己那个节点重画。 */
export function usePlayableClip<Clip extends TimelineClip | undefined>(clip: Clip): Clip | TimelineClip {
  const node = useClipSourceNode(clip)
  const saved = useSavedLinks((state) => state.local)
  return React.useMemo(() => clip && playableClip(clip, node ? [node] : [], saved), [clip, node, saved])
}
