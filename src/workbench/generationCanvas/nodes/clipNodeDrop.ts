// 素材拖进剪辑节点轴：认哪些拖放载荷、怎么变成轴上的片段。接收口只有这一处，轴组件只管事件与落点指示。
// 来源两种，载荷格式不动：画布素材节点的「拖到时间轴」把手（TIMELINE_GENERATION_NODE_DRAG_MIME），
// 素材库（ASSET_LIBRARY_DRAG_MIME）。时间轴（timelineDropIn.ts）认的是同一对 MIME。
import { ASSET_LIBRARY_DRAG_MIME, parseAssetLibraryDragItems, type AssetLibraryDragPayload } from '../../assets/assetLibraryDrag'
import { DEFAULT_IMAGE_SECONDS } from '../model/buildClipFromGenerationNode'
import { DEFAULT_DURATION_SECONDS } from '../../timeline/buildClipFromAssetRef'
import { decodeTimelineGenerationNodeDragPayload, TIMELINE_GENERATION_NODE_DRAG_MIME } from '../../timeline/timelineDragPayload'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { readVideoDurationSeconds } from '../../../media/videoDurationProbe'
import type { ClipNodeSource } from './clipNodeModel'

export type ClipDropPayload = {
  assets: AssetLibraryDragPayload[]
  /** 画布素材节点载荷里带的节点（落地时按 id 再读一次活的）。 */
  nodeId: string | null
  node: GenerationCanvasNode | null
}

/** dragover 只能读 types，读不到内容：凡是可能是素材的载荷都先接住并画指示，内容合不合适在 drop 时判。 */
export function acceptsClipDropTypes(types: readonly string[]): boolean {
  return types.includes(TIMELINE_GENERATION_NODE_DRAG_MIME) || types.includes(ASSET_LIBRARY_DRAG_MIME)
}

export function readClipDropPayload(dataTransfer: Pick<DataTransfer, 'getData'>): ClipDropPayload | null {
  const assets = parseAssetLibraryDragItems(dataTransfer.getData(ASSET_LIBRARY_DRAG_MIME))
  const generation = decodeTimelineGenerationNodeDragPayload(dataTransfer.getData(TIMELINE_GENERATION_NODE_DRAG_MIME))
  if (!assets.length && !generation) return null
  return { assets, nodeId: generation?.nodeId ?? null, node: generation?.node ?? null }
}

/**
 * 画布节点的结果 -> 轴上的片段，拖进来和连线灌进来都走这里。
 * 图片默认时长与主时间轴共用 DEFAULT_IMAGE_SECONDS（若分镜标了 imageDurationSec 则沿用）；
 * 视频多长认存文件时量好的；还没有（正在存、老项目）就现读一次，读不出回落 DEFAULT_DURATION_SECONDS.video。
 */
export async function clipNodeSourceFromGenerationNode(node: GenerationCanvasNode): Promise<ClipNodeSource | null> {
  const result = node.result
  if (!result?.url || (result.type !== 'image' && result.type !== 'video')) return null
  const imageDuration = typeof node.meta?.imageDurationSec === 'number' && Number.isFinite(node.meta.imageDurationSec) && node.meta.imageDurationSec > 0
    ? node.meta.imageDurationSec
    : DEFAULT_IMAGE_SECONDS
  const durationSeconds = result.type === 'image'
    ? imageDuration
    : result.durationSeconds || await readVideoDurationSeconds(result.url) || DEFAULT_DURATION_SECONDS.video
  return {
    id: node.id,
    sourceNodeId: node.id,
    type: result.type,
    label: node.title || result.type,
    url: result.url,
    ...(result.thumbnailUrl ? { thumbnailUrl: result.thumbnailUrl } : {}),
    durationSeconds,
    trimStart: 0,
    trimEnd: durationSeconds,
  }
}
