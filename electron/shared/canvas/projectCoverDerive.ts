// 桌面项目列表、浏览器列表和保存后卡片读同一份封面。只看展示需要的字段，不打开项目。
import { isLostAddress } from './canvasLogDamage'
import { isShotNumberedNode, isValidShotIndex } from './shotNumbering'

export type ProjectCover = { imageUrls: string[]; videoUrl?: string }

type Row = Record<string, unknown>
const row = (value: unknown): Row | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter(item => row(item)) : []
// 已确认找不回来的媒体不能盖住下一张可用的封面。尚待修复的地址仍交给 coverWithoutDamage。
const address = (value: unknown) => typeof value === 'string' && value.trim().length > 4 && !isLostAddress(value) ? value.trim() : ''

/** 视频地址绝不交给 img。缺类型的旧图片沿用原有语义。 */
function media(result: Row | undefined, type = result?.type): ProjectCover | undefined {
  if (!result || type === 'audio' || type === 'text') return
  const url = address(result.url)
  const poster = result.thumbnailUrl === result.url ? '' : address(result.thumbnailUrl)
  const image = type === 'video' || type === 'model3d' ? poster : url || poster
  if (image) return { imageUrls: [image] }
  if (type === 'video' && url) return { imageUrls: [], videoUrl: url }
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
      let candidate = media(clip, type)
      if (!candidate && !clip.url && typeof clip.sourceNodeId === 'string' && clip.sourceNodeId) {
        byId ??= new Map(nodes.map(node => [node.id, node]))
        const result = row(byId.get(clip.sourceNodeId)?.result)
        if (result?.type === type) candidate = media(result)
      }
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
  let shot: ProjectCover | undefined
  let firstIndex = Infinity
  for (const node of nodes) {
    const result = row(node.result)
    const candidate = media(result)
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
      if (candidate.imageUrls.length) imageUrls.push(candidate.imageUrls[0])
      else videoUrl ??= candidate.videoUrl
    }
  }
  return shot ?? (videoUrl ? { imageUrls, videoUrl } : { imageUrls })
}

export function deriveProjectCoverFromNodes(nodes: unknown, max = 4): ProjectCover {
  return canvasCover(rows(nodes), max)
}

export function deriveProjectCoverFromRaw(raw: unknown, max = 4): ProjectCover {
  if (max <= 0) return { imageUrls: [] }
  const record = row(raw)
  const payload = row(record?.payload)
  const nodes = rows(row(payload?.generationCanvas ?? record?.generationCanvas)?.nodes)
  return firstClip(payload?.timeline ?? record?.timeline, nodes) ?? canvasCover(nodes, max)
}
