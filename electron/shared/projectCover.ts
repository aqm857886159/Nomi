import { documentPlainText, storedDocuments } from './document/documentContent'

/**
 * 项目库卡片上那一格画什么：主进程的列表和窗口用同一份算法。每次从项目内容现场算，不存盘——
 * 封面地址存下来会随换电脑、换目录失效，再钉死在列表里。
 *
 * 按 `result.type` 分：视频、音频的地址塞进 <img> 必然加载失败，所以 imageUrls 只收能当图显示的
 * （图片、视频和 3D 的预览图）；一张都没有时才用第一条视频，卡片放它的第一帧。没写 type 的旧数据按图取。
 */
export type ProjectCover = {
  imageUrls: string[]
  /** imageUrls 为空时才有意义：第一条视频。 */
  videoUrl?: string
  /** 当封面的那一件自己的宽高比；量过才有。卡片照它摆，不裁。 */
  aspectRatio?: number
}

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

type CoverNode = { result?: { type?: unknown; url?: unknown; thumbnailUrl?: unknown }; meta?: Record<string, unknown> }

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

function measuredRatio(meta: unknown, video: boolean): number | undefined {
  if (!meta || typeof meta !== 'object') return undefined
  const { imageWidth, imageHeight, videoWidth, videoHeight } = meta as Record<string, unknown>
  const ratio = Number(video ? videoWidth : imageWidth) / Number(video ? videoHeight : imageHeight)
  return Number.isFinite(ratio) && ratio > 0 ? ratio : undefined
}

export function deriveProjectCover(record: unknown, max = 4): ProjectCover {
  const source = record as { payload?: { generationCanvas?: unknown } | null; generationCanvas?: unknown } | null | undefined
  const nodes = ((source?.payload?.generationCanvas ?? source?.generationCanvas) as { nodes?: unknown } | null | undefined)?.nodes
  const imageUrls: string[] = []
  let videoUrl: string | undefined
  let imageRatio: number | undefined
  let videoRatio: number | undefined
  for (const node of (Array.isArray(nodes) ? nodes : []) as Array<CoverNode | null | undefined>) {
    if (imageUrls.length >= max) break
    const result = node?.result
    if (!result || typeof result !== 'object') continue
    const type = text(result.type)
    if (type === 'text' || type === 'audio') continue
    const video = type === 'video'
    const image = (video || type === 'model3d' ? '' : text(result.url)) || text(result.thumbnailUrl)
    // 四个字以内的不是地址，是脏值。
    if (image.length > 4) {
      if (!imageUrls.length) imageRatio = measuredRatio(node?.meta, video)
      imageUrls.push(image)
    } else if (video && !videoUrl && text(result.url).length > 4) {
      videoUrl = text(result.url)
      videoRatio = measuredRatio(node?.meta, true)
    }
  }
  const aspectRatio = imageUrls.length ? imageRatio : videoRatio
  return { imageUrls, ...(videoUrl ? { videoUrl } : {}), ...(aspectRatio ? { aspectRatio } : {}) }
}

function scriptOpening(record: unknown): string {
  const payload = (record as { payload?: unknown } | null | undefined)?.payload
  if (!payload || typeof payload !== 'object') return ''
  for (const document of storedDocuments(payload)) {
    const opening = documentPlainText((document as { contentJson?: unknown } | null)?.contentJson)
    if (opening) return opening.slice(0, SCRIPT_OPENING_LENGTH)
  }
  return ''
}

/** 列表摘要里封面那几格。`cover` 只在调用方已经算过（还剔掉了丢失的地址）时才传。 */
export function projectCardCover(record: unknown, cover: ProjectCover = deriveProjectCover(record)): ProjectCardCover {
  const { imageUrls, videoUrl, aspectRatio } = cover
  const opening = imageUrls.length || videoUrl ? '' : scriptOpening(record)
  return {
    ...(imageUrls.length ? { thumbnail: imageUrls[0], thumbnailUrls: imageUrls } : {}),
    ...(videoUrl ? { coverVideoUrl: videoUrl } : {}),
    ...(aspectRatio ? { coverAspectRatio: aspectRatio } : {}),
    ...(opening ? { scriptOpening: opening } : {}),
  }
}
