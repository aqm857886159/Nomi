import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { resultUrl } from '../generationCanvas/runner/referenceUrl'
import { findClip } from './kernel/timelineClips'
import type { TimelineClip, TimelineState } from './timelineTypes'

const ASSET_PREFIX = 'asset:'

type SourcedClip = Pick<TimelineClip, 'sourceNodeId' | 'url'>

/** 片段从哪来：画布上的一个节点，或素材库里的一份素材（素材编号）。 */
export type ClipSource = { kind: 'canvas-node'; nodeId: string } | { kind: 'asset'; assetId: string }

/** 素材库里的一份素材，写进片段来源字段的样子。 */
export const assetSourceId = (assetId: string): string => `${ASSET_PREFIX}${assetId}`

/** 存盘的来源字段只有一个字符串，拆它只在这里。没有来源的老片段返回 null。 */
export function clipSource(clip: Pick<TimelineClip, 'sourceNodeId'>): ClipSource | null {
  const saved = clip.sourceNodeId
  if (!saved) return null
  return saved.startsWith(ASSET_PREFIX) ? { kind: 'asset', assetId: saved.slice(ASSET_PREFIX.length) } : { kind: 'canvas-node', nodeId: saved }
}

/** 素材库引用和画布上的导入卡都可以原位换文件。不要由地址推断付费生成能力。 */
export function isFileClip(clip: Pick<TimelineClip, 'sourceNodeId'>, node?: Pick<GenerationCanvasNode, 'kind'>): boolean {
  return clipSource(clip)?.kind === 'asset' || node?.kind === 'asset'
}

export function matchesFileTarget(timeline: TimelineState, clip: TimelineClip, trackId: string, fps: number): boolean {
  const at = findClip(timeline, clip.id)
  return timeline.fps === fps && at?.track.id === trackId && at.clip === clip
}

/** 片段背后的画布节点；来自素材库、或节点已经删掉的没有。 */
export function clipSourceNode(clip: Pick<TimelineClip, 'sourceNodeId'>, nodes: readonly GenerationCanvasNode[]): GenerationCanvasNode | undefined {
  const source = clipSource(clip)
  return source?.kind === 'canvas-node' ? nodes.find((node) => node.id === source.nodeId) : undefined
}

/** 片段用的是节点的哪一版：拿文件地址去历次产物里比。比不到就是不知道，返回 undefined，不猜最新那版。 */
export function clipTake(clip: SourcedClip, node: GenerationCanvasNode): GenerationNodeResult | undefined {
  const url = clip.url?.trim()
  if (!url) return undefined
  const takes = [...(node.history ?? []), ...(node.result ? [node.result] : [])]
  return takes.find((take) => resultUrl(take) && [take.url, take.providerUrl, take.thumbnailUrl].some((address) => address?.trim() === url))
}
