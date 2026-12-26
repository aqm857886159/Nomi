import React from 'react'
import pLimit from 'p-limit'
import { getDesktopBridge } from '../desktop/bridge'
import { parseNomiLocalAssetUrl } from './nomiLocalAssetUrl'

const viewers = new Map<string, Set<() => boolean>>()

/** 同一份素材可能剪成了几段。任何一段看得见，共用的请求就排到前面。 */
export function watchMediaVisibility(url: string, visible: () => boolean): () => void {
  const reads = viewers.get(url) ?? new Set<() => boolean>()
  viewers.set(url, reads)
  reads.add(visible)
  return () => {
    reads.delete(visible)
    if (!reads.size) viewers.delete(url)
  }
}

function visibleNow(url: string): boolean {
  for (const read of viewers.get(url) ?? []) {
    try {
      if (read()) return true
    } catch {
      // 单个视口失效不应阻断其他片段或请求。
    }
  }
  return false
}

/** 名额到手才看视口，滚动不用重新排队。同一档按到达次序，画面与声音各有自己的名额。 */
export function visibleMediaQueue(concurrency: number) {
  const limit = pLimit(concurrency)
  const pending: Array<{ url: string; serial: boolean; run: () => Promise<void> }> = []
  let serialRunning = false

  async function dispatch() {
    const ready = serialRunning ? pending.filter((job) => !job.serial) : pending
    const next = ready.find((job) => visibleNow(job.url)) ?? ready[0]
    if (!next) return
    pending.splice(pending.indexOf(next), 1)
    if (next.serial) serialRunning = true
    await next.run()
    if (next.serial) {
      serialRunning = false
      // 只剩串行任务时，空闲名额已归还，串行解锁后要重新调度。
      if (pending.length) void limit(dispatch)
    }
  }

  return function schedule<T>(url: string, load: () => Promise<T>, serial = false): Promise<T> {
    return new Promise((resolve, reject) => {
      const run = () => Promise.resolve().then(load).then(resolve, reject)
      pending.push({ url, serial, run })
      void limit(dispatch)
    })
  }
}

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
const extractQueue = visibleMediaQueue(2)

function notify(): void {
  for (const listener of listeners) listener()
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
  // 名额只管主进程那边的抽条：条一到手就让给下一条，量宽高不占着它。
  extractQueue(videoUrl, () => extract({ videoUrl, projectId }))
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

  React.useLayoutEffect(() => {
    if (!key) return
    request(key, url, projectId)
  }, [key, url, projectId])

  return entry
}
