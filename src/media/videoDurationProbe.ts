import { parseNomiLocalAssetUrl } from './nomiLocalAssetUrl'
import { visibleMediaQueue } from './useFilmstrip'
import { buildVideoPlaybackUrl } from './videoPlaybackUrl'

// 本机只预读少量文件头；远程链接仍独立等待，不能堵住后面的素材。
const probeLocal = visibleMediaQueue(3)

/**
 * 离屏测一个视频地址的真实时长（秒）。仿 assetImportAdapter.readBrowserImageDimensions：
 * 建一个不挂进 DOM 的 <video preload=metadata>，loadedmetadata 即拿 duration。
 * 失败 / 非有限值 / 超时 → null（调用方回退默认时长，绝不把坏地址挂死入轨链路）。
 *
 * 用途：拖入/上传的视频没有「生成参数时长」，clip 不能再钉死 5 秒——这里给出文件真实时长，
 * 写进 node.meta.videoDuration（buildClipFromGenerationNode 的时长真相键）。
 */
export type VideoMetadata = { durationSeconds: number | null; aspectRatio: number | undefined; dimensions?: { width: number; height: number } }

export const readVideoMetadata = (url: string): Promise<VideoMetadata | null> => probeVideo(url, (video) => ({
  durationSeconds: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null,
  aspectRatio: video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : undefined,
  ...(video.videoWidth > 0 && video.videoHeight > 0 ? { dimensions: { width: video.videoWidth, height: video.videoHeight } } : {}),
}))

/** 这个视频播起来有没有声音。波形读不出来时用它分清「没有声轨」和「有声音但画不出来」；问不出来是 null。 */
export const readVideoHasSound = (url: string): Promise<boolean | null> => {
  const read = () => probeVideo(url, (video) => (
    (video as HTMLVideoElement & { captureStream(): MediaStream }).captureStream().getAudioTracks().length > 0
  ), 'anonymous')
  return parseNomiLocalAssetUrl(url) ? probeLocal(url, read) : read()
}

/**
 * 离屏打开一个视频，头信息一到就读；失败、超时、读的时候出错都是 null。
 * crossOrigin 只有要看里面的内容时才带：有没有声轨算内容，不带的话连项目里自己存的那份都不让看；
 * 长度和宽高用不着，带上反而可能被没给许可的链接拦下，量不出来。
 */
function probeVideo<T>(url: string, read: (video: HTMLVideoElement) => T, crossOrigin: 'anonymous' | null = null): Promise<T | null> {
  if (typeof document === 'undefined' || !url.trim()) return Promise.resolve(null)
  return new Promise((resolve) => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    video.crossOrigin = crossOrigin
    let settled = false
    const finish = (value: T | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      video.removeAttribute('src')
      video.load()
      resolve(value)
    }
    const timer = window.setTimeout(() => finish(null), 8000)
    video.onloadedmetadata = () => {
      try {
        finish(read(video))
      } catch {
        finish(null)
      }
    }
    video.onerror = () => finish(null)
    video.src = buildVideoPlaybackUrl(url)
  })
}

export async function readVideoDurationSeconds(url: string): Promise<number | null> {
  return (await readVideoMetadata(url))?.durationSeconds ?? null
}

/** Read the decoded image size without mounting a view or holding an insertion indefinitely. */
export function readImagePixelSize(url: string): Promise<{ width: number; height: number } | null> {
  if (typeof Image === 'undefined' || !url.trim()) return Promise.resolve(null)
  return new Promise((resolve) => {
    const image = new Image()
    const finish = (size: { width: number; height: number } | null) => {
      clearTimeout(timer)
      image.onload = null
      image.onerror = null
      image.removeAttribute('src')
      resolve(size)
    }
    const timer = setTimeout(() => finish(null), 8000)
    image.onload = () => {
      const width = image.naturalWidth || image.width
      const height = image.naturalHeight || image.height
      finish(width && height ? { width, height } : null)
    }
    image.onerror = () => finish(null)
    image.src = url
  })
}

export async function readImageAspectRatio(url: string): Promise<number | undefined> {
  const size = await readImagePixelSize(url)
  return size ? size.width / size.height : undefined
}
