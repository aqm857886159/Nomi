import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { AssetRef } from '../assets/assetTypes'
import { generationTimelineIncoming } from '../generationCanvas/model/buildClipFromGenerationNode'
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

/**
 * 从素材库拖出去：图片铺多长是定好的；视频和配乐存着时长就用它，没存的要松手后读文件才知道。
 * 拖好几份时画面接画面、声音接声音，说的是第一份那一类连起来多长。
 */
export function markTimelineIncomingAssets(data: DataTransfer, assets: readonly Pick<AssetRef, 'kind' | 'durationSeconds'>[]): void {
  const kind = assets[0]?.kind
  if (!kind || kind === 'model3d') return
  const seconds = assets.filter((asset) => (asset.kind === 'audio') === (kind === 'audio')).map((asset) => asset.kind === 'image' ? DEFAULT_DURATION_SECONDS.image : asset.durationSeconds)
  const measured = seconds.every(
    (each): each is number => typeof each === 'number' && Number.isFinite(each) && each > 0,
  )
  markTimelineIncoming(data, {
    kind,
    ...(measured ? { seconds: seconds.reduce((sum, each) => sum + each, 0) } : {}),
  })
}

/** 这个镜头放到时间轴上是哪种素材、多长。还没出片就是 null。 */
export function timelineIncomingOf(node: GenerationCanvasNode): TimelineIncoming | null {
  return generationTimelineIncoming(node)
}

/** 把一个生成好的镜头拖出去：发起这种拖拽都走这里。 */
export function startGenerationNodeDrag(data: DataTransfer, node: GenerationCanvasNode): void {
  data.effectAllowed = 'copy'
  data.setData(TIMELINE_GENERATION_NODE_DRAG_MIME, encodeTimelineGenerationNodeDragPayload(node))
  const incoming = timelineIncomingOf(node)
  if (incoming) markTimelineIncoming(data, incoming)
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
