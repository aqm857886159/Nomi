// 桌面项目列表、浏览器列表和保存后卡片读同一份封面。只看展示需要的字段，不打开项目。
import { documentPlainText, storedDocuments } from '../document/documentContent'
import { isLostAddress } from './canvasLogDamage'
import { isShotNumberedNode, isValidShotIndex } from './shotNumbering'

export type ProjectCover = {
  imageUrls: string[]
  videoUrl?: string
  /** 当封面的那一件自己的宽高比，量过才有。卡片照它摆，不裁。 */
  aspectRatio?: number
}

/** 项目库卡片上那一格要的全部：每次读列表时现算，不存盘。 */
export type ProjectCardCover = {
  thumbnail?: string
  thumbnailUrls?: string[]
  coverVideoUrl?: string
  coverAspectRatio?: number
  /** 一张画面都没有时放剧本开头，好认出是哪一个。 */
  scriptOpening?: string
}

/** 卡片上放得下的字数，多了也看不见。 */
const SCRIPT_OPENING_LENGTH = 160

type Row = Record<string, unknown>
const row = (value: unknown): Row | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter(item => row(item)) : []
// 已确认找不回来的媒体不能盖住下一张可用的封面。尚待修复的地址仍交给 coverWithoutDamage。
const address = (value: unknown) => typeof value === 'string' && value.trim().length > 4 && !isLostAddress(value) ? value.trim() : ''

function measuredRatio(meta: Row | undefined, type: unknown): { aspectRatio?: number } {
  const ratio = type === 'video' ? Number(meta?.videoWidth) / Number(meta?.videoHeight) : Number(meta?.imageWidth) / Number(meta?.imageHeight)
  return Number.isFinite(ratio) && ratio > 0 ? { aspectRatio: ratio } : {}
}

/** 视频地址绝不交给 img。缺类型的旧图片沿用原有语义。`meta` 只传这份媒体自己的。 */
function media(result: Row | undefined, type: unknown, meta: Row | undefined): ProjectCover | undefined {
  if (!result || type === 'audio' || type === 'text') return
  const url = address(result.url)
  const poster = result.thumbnailUrl === result.url ? '' : address(result.thumbnailUrl)
  const image = type === 'video' || type === 'model3d' ? poster : url || poster
  if (image) return { imageUrls: [image], ...measuredRatio(meta, type) }
  if (type === 'video' && url) return { imageUrls: [], videoUrl: url, ...measuredRatio(meta, type) }
}

function firstClip(timeline: unknown, nodes: Row[]): ProjectCover | undefined {
  let earliest = Infinity
  let foreground = false
  let cover: ProjectCover | undefined
  let byId: Map<unknown, Row> | undefined
  for (const track of rows(row(timeline)?.tracks)) {
    if (track.type === 'audio' || track.id === 'audioTrack') continue
    for (const clip of rows(track.clips)) {
      const type = clip.type ?? track.type
      if (type !== 'video' && type !== 'image') continue
      const start = Number(clip.startFrame ?? 0)
      const end = Number(clip.endFrame ?? (clip.frameCount == null ? Infinity : start + Number(clip.frameCount)))
      if (!Number.isFinite(start) || start < 0 || !(end > start) || start > earliest) continue
      const main = track.id === 'videoTrack' || track.type === 'video' || (track.type === 'visual' && type === 'video')
      if (start === earliest && (foreground || !main)) continue
      // 有片段地址就以剪进去的版本为准。仅缺媒体地址的旧片段才跟随来源节点。
      byId ??= new Map(nodes.map(node => [node.id, node]))
      const source = clip.sourceNodeId ? byId.get(clip.sourceNodeId) : undefined
      const result = row(source?.result)
      const candidate = media(clip, type, result?.url === clip.url ? row(source?.meta) : undefined)
        ?? (!clip.url && result?.type === type ? media(result, type, row(source?.meta)) : undefined)
      if (!candidate) continue
      earliest = start
      foreground = main
      cover = candidate
    }
  }
  return cover
}

function canvasCover(nodes: Row[], max: number): ProjectCover {
  const imageUrls: string[] = []
  if (max <= 0) return { imageUrls }
  let videoUrl: string | undefined
  let aspectRatio: number | undefined
  let shot: ProjectCover | undefined
  let firstIndex = Infinity
  for (const node of nodes) {
    const result = row(node.result)
    const candidate = media(result, result?.type, row(node.meta))
    if (!candidate) continue
    if ((result?.type === 'image' || result?.type === 'video') &&
      typeof node.kind === 'string' && (node.categoryId === undefined || typeof node.categoryId === 'string') &&
      isShotNumberedNode({ kind: node.kind, categoryId: node.categoryId, meta: row(node.meta) })) {
      const index = isValidShotIndex(node.shotIndex) ? node.shotIndex : Infinity
      if (!shot || index < firstIndex) {
        firstIndex = index
        shot = candidate
      }
    }
    // 无镜头的旧项目、定妆图和纯导入素材保留原有图片数量上限及视频兜底。
    if (imageUrls.length < max) {
      // 有图就用图，没有才用视频：宽高比跟着真正当封面的那一件。
      if (!imageUrls.length && (candidate.imageUrls.length || !videoUrl)) aspectRatio = candidate.aspectRatio
      if (candidate.imageUrls.length) imageUrls.push(candidate.imageUrls[0])
      else videoUrl ??= candidate.videoUrl
    }
  }
  return shot ?? { imageUrls, ...(videoUrl ? { videoUrl } : {}), ...(aspectRatio ? { aspectRatio } : {}) }
}

export function deriveProjectCoverFromRaw(raw: unknown, max = 4): ProjectCover {
  if (max <= 0) return { imageUrls: [] }
  const record = row(raw)
  const payload = row(record?.payload)
  const nodes = rows(row(payload?.generationCanvas ?? record?.generationCanvas)?.nodes)
  return firstClip(payload?.timeline ?? record?.timeline, nodes) ?? canvasCover(nodes, max)
}

function scriptOpening(raw: unknown): string {
  const payload = row(row(raw)?.payload)
  if (!payload) return ''
  for (const document of storedDocuments(payload)) {
    const opening = documentPlainText(row(document)?.contentJson)
    if (opening) return opening.slice(0, SCRIPT_OPENING_LENGTH)
  }
  return ''
}

/** `cover` 只在调用方已经算过（还剔掉了丢失的地址）时才传。 */
export function projectCardCover(raw: unknown, cover: ProjectCover = deriveProjectCoverFromRaw(raw)): ProjectCardCover {
  const { imageUrls, videoUrl, aspectRatio } = cover
  const opening = imageUrls.length || videoUrl ? '' : scriptOpening(raw)
  return {
    ...(imageUrls.length ? { thumbnail: imageUrls[0], thumbnailUrls: imageUrls } : {}),
    ...(videoUrl ? { coverVideoUrl: videoUrl } : {}),
    ...(aspectRatio ? { coverAspectRatio: aspectRatio } : {}),
    ...(opening ? { scriptOpening: opening } : {}),
  }
}
