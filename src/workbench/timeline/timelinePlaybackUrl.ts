import React from 'react'
import { create } from 'zustand'
import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { clipNodeTimeline, readClipNodeMeta } from '../generationCanvas/nodes/clipNodeModel'
import { resultUrl } from '../generationCanvas/runner/referenceUrl'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { declareStoreLifetime } from '../project/storeLifetime'
import type { TimelineClip, TimelineState } from './timelineTypes'

type SavedLinks = ReadonlyMap<string, string>
/** 网页链接 → 存好的本机那份。只是主进程答案的影子：存好一条记一笔，离开项目清空，不落盘。导出不看它：文件可能刚被删掉。 */
export const useSavedLinks = create<{ local: SavedLinks }>(() => ({ local: new Map() }))
declareStoreLifetime({ store: 'useSavedLinks', fields: { local: 'project' }, releaseProject: () => useSavedLinks.setState({ local: new Map() }) })

/** 项目里有哪几条时间轴，只在这里数：主时间轴，加每个剪辑节点自己那条。 */
export function projectTimelines(main: TimelineState, nodes: readonly GenerationCanvasNode[]): TimelineState[] {
  return [main, ...nodes.map((node) => clipNodeTimeline(readClipNodeMeta(node.meta)))]
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function resultUrlCandidates(result: GenerationNodeResult | null | undefined): string[] {
  return [readString(result?.url), readString(result?.providerUrl), readString(result?.thumbnailUrl)].filter(Boolean)
}

function findSourceNode(nodes: readonly GenerationCanvasNode[], clip: TimelineClip): GenerationCanvasNode | null {
  if (!clip.sourceNodeId) return null
  return nodes.find((node) => node.id === clip.sourceNodeId) || null
}

function sourceUrl(clip: TimelineClip, nodes: readonly GenerationCanvasNode[]): string {
  const clipUrl = readString(clip.url)
  const sourceNode = findSourceNode(nodes, clip)
  if (!sourceNode) return clipUrl

  const matchingHistory = (sourceNode.history || []).find((result) => resultUrlCandidates(result).includes(clipUrl))
  const historicalUrl = resultUrl(matchingHistory)
  if (historicalUrl) return historicalUrl

  const currentUrl = resultUrl(sourceNode.result)
  if (currentUrl && (!clipUrl || resultUrlCandidates(sourceNode.result).includes(clipUrl))) return currentUrl

  return clipUrl
}

/** 这一段放什么地址，只从这里出。 */
export function resolveTimelineClipPlaybackUrl(clip: TimelineClip, nodes: readonly GenerationCanvasNode[], saved: SavedLinks): string {
  const url = sourceUrl(clip, nodes)
  return saved.get(url) ?? url
}

export function resolveTimelinePlaybackUrls(timeline: TimelineState, nodes: readonly GenerationCanvasNode[], saved: SavedLinks): TimelineState {
  let changed = false
  const tracks = timeline.tracks.map((track) => {
    let trackChanged = false
    const clips = track.clips.map((clip) => {
      const nextUrl = resolveTimelineClipPlaybackUrl(clip, nodes, saved)
      if (!nextUrl || nextUrl === clip.url) return clip
      trackChanged = true
      changed = true
      return { ...clip, url: nextUrl }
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
