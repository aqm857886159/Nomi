import React from 'react'
import { getDesktopBridge } from '../desktop/bridge'
import { parseNomiLocalAssetUrl } from './nomiLocalAssetUrl'

/**
 * 视频胶片条（16 帧横向拼图）懒加载，跨面共享的媒体基建。
 * 用处：时间轴 clip 全条真帧；素材库视频卡取第一格当封面（同一份缓存，不重复抽）。
 * 同源共享一份（key=projectId::url），失败落 failed 由调用方回退占位——绝不冒充。
 * 并发闸 2：几十个视频同屏时不并发拉起几十个 ffmpeg。
 * 产物落项目缓存区（.nomi/cache/），不进素材库（见 electron/assets/projectCacheFile.ts）。
 */
type FilmstripEntry =
  | { status: 'ready'; url: string; tiles: number; /** 一格画面的宽高比 */ tileAspect: number }
  | { status: 'pending' }
  | { status: 'failed' }

const cache = new Map<string, FilmstripEntry>()
const listeners = new Set<() => void>()
const queue: Array<() => void> = []
let running = 0
const MAX_CONCURRENT = 2

function notify(): void {
  for (const listener of listeners) listener()
}

function pump(): void {
  while (running < MAX_CONCURRENT && queue.length > 0) {
    const job = queue.shift()
    if (job) job()
  }
}

function request(key: string, videoUrl: string, projectId: string): void {
  if (cache.has(key)) return
  cache.set(key, { status: 'pending' })
  const bridge = getDesktopBridge()
  const extract = bridge?.video?.extractFilmstrip
  if (!extract) {
    cache.set(key, { status: 'failed' })
    return
  }
  queue.push(() => {
    running += 1
    extract({ videoUrl, projectId })
      // 名额只管主进程那边的抽条：条一到手就让给下一条，量宽高不占着它。
      .finally(() => {
        running -= 1
        pump()
      })
      .then(async (result) => {
        const strip = new Image()
        strip.src = result.url
        await strip.decode()
        cache.set(key, { status: 'ready', url: result.url, tiles: result.tiles, tileAspect: strip.naturalWidth / result.tiles / strip.naturalHeight })
      })
      .catch(() => {
        cache.set(key, { status: 'failed' })
      })
      .finally(notify)
  })
  pump()
}

/** 文件放回来了：之前没抽出来的那几条不算数，下次用到时重抽。 */
export function forgetFailedFilmstrips(videoUrls: readonly string[]): void {
  for (const [key, entry] of cache) if (entry.status === 'failed' && videoUrls.some((url) => key.endsWith(`::${url}`))) cache.delete(key)
}

type FilmstripRequest = {
  videoUrl: string
  projectId: string
  key: string
}

/**
 * 只抽本机素材，归哪个项目从地址里读（「全部素材」里看的可能是别的项目的视频）。
 * 还是网页链接的不抽：那要主进程把整段视频再下一遍；后台存到本机后地址一换就抽。
 */
export function resolveFilmstripRequest(videoUrl: string | null | undefined): FilmstripRequest | null {
  const url = typeof videoUrl === 'string' ? videoUrl.trim() : ''
  const projectId = parseNomiLocalAssetUrl(url)?.projectId
  return projectId ? { videoUrl: url, projectId, key: `${projectId}::${url}` } : null
}

export function useFilmstrip(videoUrl: string | null | undefined): FilmstripEntry | null {
  const resolved = resolveFilmstripRequest(videoUrl)
  const url = resolved?.videoUrl ?? ''
  const projectId = resolved?.projectId ?? ''
  const key = resolved?.key ?? ''

  const subscribe = React.useCallback((onStoreChange: () => void) => {
    listeners.add(onStoreChange)
    return () => {
      listeners.delete(onStoreChange)
    }
  }, [])
  const getSnapshot = React.useCallback((): FilmstripEntry | null => (key ? (cache.get(key) ?? null) : null), [key])
  const entry = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  React.useEffect(() => {
    if (!key) return
    request(key, url, projectId)
  }, [key, url, projectId])

  return entry
}
