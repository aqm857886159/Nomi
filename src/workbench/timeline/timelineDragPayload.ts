import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { AssetRef } from '../assets/assetTypes'
import { buildClipFromGenerationNode } from '../generationCanvas/model/buildClipFromGenerationNode'
import { DEFAULT_DURATION_SECONDS } from './buildClipFromAssetRef'
import type { TimelineClipType } from './timelineTypes'

export const TIMELINE_GENERATION_NODE_DRAG_MIME = 'application/x-tapcanvas-generation-node'

export type TimelineGenerationNodeDragPayload = {
  kind: 'generationNode'
  nodeId: string
  node: GenerationCanvasNode
  resultId?: string
}

/** 正拖着的是哪种素材、多长（不知道多长就没有）。 */
export type TimelineIncoming = { kind: TimelineClipType; seconds?: number }

const INCOMING_MIME = /^application\/x-nomi-timeline-(image|video|audio)-(\d+)$/

/** 拖着的时候浏览器只让看「有哪几种数据」，看不到内容；把种类和时长写进数据种类的名字里，时间轴才能先亮出收它的那一行。 */
function markTimelineIncoming(data: DataTransfer, { kind, seconds = 0 }: TimelineIncoming): void {
  data.setData(`application/x-nomi-timeline-${kind}-${Math.round(seconds * 100)}`, '')
}

export function readTimelineIncoming(types: readonly string[]): TimelineIncoming | null {
  for (const type of types) {
    const match = INCOMING_MIME.exec(type)
    if (match) return { kind: match[1] as TimelineClipType, ...(Number(match[2]) > 0 ? { seconds: Number(match[2]) / 100 } : {}) }
  }
  return null
}

/** 从桌面拖进来的文件：松手前只看得到种类，看不到名字和多长。说不出种类的（HEIC 常这样）就不预告落在哪。 */
export function readIncomingFile(items: Iterable<Pick<DataTransferItem, 'kind' | 'type'>>): TimelineIncoming | null {
  const [first] = items
  const kind = first?.kind === 'file' ? /^(image|video|audio)\//.exec(first.type)?.[1] as TimelineClipType | undefined : undefined
  return kind ? { kind, ...(kind === 'image' ? { seconds: DEFAULT_DURATION_SECONDS.image } : {}) } : null
}

/** 从素材库拖出去：图片铺多长是定好的；视频和配乐存着时长就用它，没存的要松手后读文件才知道。 */
export function markTimelineIncomingAsset(data: DataTransfer, { kind, durationSeconds }: Pick<AssetRef, 'kind' | 'durationSeconds'>): void {
  if (kind === 'model3d') return
  markTimelineIncoming(data, { kind, seconds: kind === 'image' ? DEFAULT_DURATION_SECONDS.image : durationSeconds })
}

/** 把一个生成好的镜头拖出去：发起这种拖拽都走这里。 */
export function startGenerationNodeDrag(data: DataTransfer, node: GenerationCanvasNode): void {
  data.effectAllowed = 'copy'
  data.setData(TIMELINE_GENERATION_NODE_DRAG_MIME, encodeTimelineGenerationNodeDragPayload(node))
  const clip = buildClipFromGenerationNode(node, { fps: 100 })
  if (clip) markTimelineIncoming(data, { kind: clip.type, seconds: clip.frameCount / 100 })
}

function parseJsonPayload(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

export function encodeTimelineGenerationNodeDragPayload(node: GenerationCanvasNode, resultId?: string): string {
  const nodeId = String(node.id || '').trim()
  return JSON.stringify({
    kind: 'generationNode',
    nodeId,
    node,
    ...(resultId ? { resultId } : {}),
  } satisfies TimelineGenerationNodeDragPayload)
}

export function decodeTimelineGenerationNodeDragPayload(value: string): TimelineGenerationNodeDragPayload | null {
  const parsed = parseJsonPayload(value)
  if (!parsed || typeof parsed !== 'object') return null
  const payload = parsed as { kind?: unknown; nodeId?: unknown; node?: unknown; resultId?: unknown }
  if (payload.kind !== 'generationNode' || !payload.node || typeof payload.node !== 'object') return null
  const node = payload.node as GenerationCanvasNode
  const id = typeof payload.nodeId === 'string' && payload.nodeId.trim()
    ? payload.nodeId.trim()
    : typeof node.id === 'string'
      ? node.id.trim()
      : ''
  if (!id) return null
  return {
    kind: 'generationNode',
    nodeId: id,
    node: {
      ...node,
      id,
    },
    ...(typeof payload.resultId === 'string' && payload.resultId.trim() ? { resultId: payload.resultId.trim() } : {}),
  }
}
