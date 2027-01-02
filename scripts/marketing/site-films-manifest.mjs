// 官网自带影片（首页宣传片 + 九条单片循环与整片）的 R2 清单唯一读写口。
// 清单 marketing/content/site-films.json 只记名字、大小、sha256、宽高、秒数；
// 页面生成器、链接门岗、结构化数据门岗、上传脚本全部读这一份，不各写一份。
// 同一份里的 downloads 是放出来给人下载的整包（id、存下来叫什么、大小、sha256）；worker 只放行这几个。
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLIP_ID_RE } from './library/clips.mjs'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const SITE_FILMS_MANIFEST_REL = 'marketing/content/site-films.json'
const SITE_FILM_PATH_RE = /^\/clips\/([a-z0-9][a-z0-9_-]{2,80})\.mp4$/

export const siteFilmKey = (id) => `clips/${id}.mp4`
export const siteFilmSrc = (id) => `/${siteFilmKey(id)}`

export function readSiteFilmsManifest(root = DEFAULT_ROOT) {
  const file = path.join(root, SITE_FILMS_MANIFEST_REL)
  if (!existsSync(file)) return { bucket: 'nomi-site-clips', prefix: 'clips/', items: [] }
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function siteFilmIds(root = DEFAULT_ROOT) {
  return new Set((readSiteFilmsManifest(root).items ?? []).map((item) => item.id))
}

export function siteFilmById(root = DEFAULT_ROOT) {
  return new Map((readSiteFilmsManifest(root).items ?? []).map((item) => [item.id, item]))
}

export const siteDownloadKey = (id) => `clips/${id}.zip`
export const siteDownloadSrc = (id) => `/${siteDownloadKey(id)}`

export function siteDownloads(root = DEFAULT_ROOT) {
  return readSiteFilmsManifest(root).downloads ?? []
}

export function isRegisteredSiteFilmPath(publicPath, root = DEFAULT_ROOT) {
  const match = SITE_FILM_PATH_RE.exec(String(publicPath ?? ''))
  return Boolean(match && siteFilmIds(root).has(match[1]))
}

export function formatIsoDuration(seconds) {
  const total = Math.round(seconds)
  const minutes = Math.floor(total / 60)
  const rem = total % 60
  return minutes ? `PT${minutes}M${rem ? `${rem}S` : ''}` : `PT${rem}S`
}

export function siteFilmDurationIso(publicPath, root = DEFAULT_ROOT) {
  const match = SITE_FILM_PATH_RE.exec(String(publicPath ?? ''))
  const entry = match ? siteFilmById(root).get(match[1]) : null
  if (!entry) throw new Error(`Unregistered site film path: ${publicPath}`)
  return formatIsoDuration(entry.durationSec)
}

export function validateSiteDownloadEntry(item, at) {
  const errors = []
  const bad = (msg) => errors.push(`${at}: ${msg}`)
  validateStoredFile(item, bad)
  if (typeof item?.name !== 'string' || !/^[^/\\"]+\.zip$/.test(item.name)) bad(`name 必须是以 .zip 结尾的文件名：${item?.name}`)
  return errors
}

function validateStoredFile(item, bad) {
  if (typeof item?.id !== 'string' || !CLIP_ID_RE.test(item.id)) bad(`id 不合规范：${item?.id}`)
  if (!Number.isInteger(item?.bytes) || item.bytes <= 0) bad(`bytes 必须是正整数：${item?.bytes}`)
  if (!/^[0-9a-f]{64}$/.test(item?.sha256 ?? '')) bad(`sha256 必须是 64 位小写十六进制：${item?.sha256}`)
}

export function validateSiteFilmEntry(item, at) {
  const errors = []
  const bad = (msg) => errors.push(`${at}: ${msg}`)
  validateStoredFile(item, bad)
  if (!Number.isInteger(item?.width) || item.width < 1) bad(`width 必须是正整数：${item?.width}`)
  if (!Number.isInteger(item?.height) || item.height < 1) bad(`height 必须是正整数：${item?.height}`)
  if (typeof item?.durationSec !== 'number' || !Number.isFinite(item.durationSec) || item.durationSec <= 0) {
    bad(`durationSec 必须是正数：${item?.durationSec}`)
  }
  return errors
}
