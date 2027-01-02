import { existsSync, readFileSync } from 'node:fs'
import { CLIPS_DIR, orderClips, readClipsDoc } from './clips.mjs'
import { loadSiteData, modelEditorial } from './data.mjs'

export const WORKS_DIR = new URL('../../../marketing/content/works/', import.meta.url)

// 唯一排除名单常量：作品排序加载器与 check-site-works 门岗共用同一份真源。
// 只对作品原帖作者本人（work.author）生效，不检查原帖标题或整理合集的策展方（work.via）。
export const EXCLUDED_WORK_AUTHORS =
  /tapnow|higgsfield|libtv|krea|krene|freepik|openart|leonardo|pollo|invideo|imagine\.art|flora|flova|weavy|artlist|hedra|lovart|scenario|topmediai|runninghub|rhtv/i

// 搬运厂商官方发布片的非官方账号帖子
export const EXCLUDED_WORK_URLS = new Set([
  'https://www.bilibili.com/video/BV1dACazkEEg',
])

export const WORK_URL_SHAPES = {
  bilibili: /^https:\/\/www\.bilibili\.com\/video\/(BV[0-9A-Za-z]{10})$/,
  youtube: /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})$/,
  x: /^https:\/\/x\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{6,25})$/,
  github: /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)$/,
}

export const ALLOWED_REPO_MEDIA_LICENSES = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-4.0',
  'CC0-1.0',
])

export const JSDELIVR_PINNED_MEDIA_RE =
  /^https:\/\/cdn\.jsdelivr\.net\/gh\/([\w.-]+\/[\w.-]+)@([0-9a-f]{40})\/(\S+\.(mp4|gif|webm))$/i

export const PLATFORM_ORDER_BY_LOCALE = {
  'zh-CN': ['bilibili', 'youtube', 'x', 'github'],
  en: ['youtube', 'bilibili', 'x', 'github'],
}

export function isExcludedWorkAuthor(author) {
  return EXCLUDED_WORK_AUTHORS.test(String(author ?? ''))
}

export function isExcludedWorkUrl(url) {
  return EXCLUDED_WORK_URLS.has(String(url ?? ''))
}

export function extractWorkPlatformId(work) {
  const match = WORK_URL_SHAPES[work?.platform]?.exec(String(work?.url ?? ''))
  if (!match) return null
  if (work.platform === 'bilibili') return { bvid: match[1] }
  if (work.platform === 'youtube') return { videoId: match[1] }
  if (work.platform === 'x') return { handle: match[1], statusId: match[2] }
  if (work.platform === 'github') return { repo: match[1] }
  return null
}

export function validateRepoMedia(work) {
  if (!work || work.platform !== 'github' || !work.media || typeof work.media !== 'object') {
    return { ok: false, reason: 'missing_media' }
  }
  const repoId = extractWorkPlatformId(work)?.repo
  const mediaMatch = JSDELIVR_PINNED_MEDIA_RE.exec(String(work.media.url ?? ''))
  if (!mediaMatch) return { ok: false, reason: 'media_url_must_be_commit_pinned_jsdelivr' }
  if (!repoId || mediaMatch[1].toLowerCase() !== repoId.toLowerCase()) {
    return { ok: false, reason: 'media_repo_mismatch' }
  }
  const ext = mediaMatch[4].toLowerCase()
  const expectedType = ext === 'gif' ? 'image' : 'video'
  if (work.media.type !== expectedType) {
    return { ok: false, reason: 'media_type_mismatch' }
  }
  if (!ALLOWED_REPO_MEDIA_LICENSES.has(work.media.license)) {
    return { ok: false, reason: 'media_license_not_whitelisted' }
  }
  if (work.license && work.license !== work.media.license) {
    return { ok: false, reason: 'work_and_media_license_mismatch' }
  }
  if (work.media.excludedFromLicense === true) {
    return { ok: false, reason: 'media_excluded_from_license' }
  }
  return { ok: true }
}

export function isValidRepoMedia(work) {
  return validateRepoMedia(work).ok
}

export function formatWorkHeat(work, locale) {
  const m = work?.metrics ?? {}
  if (work?.platform === 'bilibili' || work?.platform === 'youtube') {
    const views = m.views
    if (!Number.isFinite(views) || views < 0) return ''
    if (locale === 'en') {
      if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1)}M views`
      if (views >= 1_000) return `${Math.round(views / 1_000)}K views`
      return `${views.toLocaleString('en-US')} views`
    }
    if (views >= 10_000) return `${(views / 10_000).toFixed(1)} 万播放`
    return `${views.toLocaleString('en-US')} 播放`
  }
  if (work?.platform === 'x') {
    const likes = m.likes
    if (!Number.isFinite(likes) || likes <= 0) return ''
    return locale === 'en'
      ? `${likes.toLocaleString('en-US')} likes`
      : `${likes.toLocaleString('en-US')} 赞`
  }
  if (work?.platform === 'github') {
    const stars = m.stars
    if (!Number.isFinite(stars) || stars <= 0) return ''
    return locale === 'en'
      ? `${stars.toLocaleString('en-US')} stars`
      : `${stars.toLocaleString('en-US')} ★`
  }
  return ''
}

export function formatWorkPlatformLabel(platform, locale) {
  if (platform === 'bilibili') return locale === 'en' ? 'Bilibili' : 'B站'
  if (platform === 'youtube') return 'YouTube'
  if (platform === 'x') return 'X'
  if (platform === 'github') return 'GitHub'
  return String(platform ?? '')
}

export function formatWorkAuthorShort(work) {
  const raw = String(work?.author ?? '').trim()
  if (!raw) return ''
  if (work?.platform === 'x') {
    const match = /\(@([A-Za-z0-9_]{1,15})\)/.exec(raw)
    if (match) return `@${match[1]}`
    const id = extractWorkPlatformId(work)
    if (id?.handle) return `@${id.handle}`
  }
  return raw.split(' (@')[0].trim()
}

function primaryMetric(work) {
  const m = work?.metrics ?? {}
  if (work?.platform === 'bilibili' || work?.platform === 'youtube') {
    return Number.isFinite(m.views) ? m.views : 0
  }
  if (work?.platform === 'x') {
    return Number.isFinite(m.likes) ? m.likes : 0
  }
  if (work?.platform === 'github') {
    return Number.isFinite(m.stars) ? m.stars : 0
  }
  return 0
}

export function rankWorksForLocale(rawWorks, locale = 'zh-CN') {
  const order = PLATFORM_ORDER_BY_LOCALE[locale] ?? PLATFORM_ORDER_BY_LOCALE['zh-CN']
  const seenUrls = new Set()
  const eligible = []

  for (const work of Array.isArray(rawWorks) ? rawWorks : []) {
    if (!work || !order.includes(work.platform)) continue
    const id = extractWorkPlatformId(work)
    if (!id) continue
    if (!work.author || isExcludedWorkAuthor(work.author)) continue
    if (isExcludedWorkUrl(work.url)) continue
    if (work.platform === 'github' && !isValidRepoMedia(work)) continue
    if (seenUrls.has(work.url)) continue
    seenUrls.add(work.url)
    eligible.push({ ...work, platformId: id })
  }

  eligible.sort((a, b) => {
    const pa = order.indexOf(a.platform)
    const pb = order.indexOf(b.platform)
    if (pa !== pb) return pa - pb
    return primaryMetric(b) - primaryMetric(a)
  })

  return eligible.map((work) => ({
    ...work,
    heatLabel: formatWorkHeat(work, locale),
    platformLabel: formatWorkPlatformLabel(work.platform, locale),
    authorDisplay: formatWorkAuthorShort(work),
    shortDate: /^\d{4}-\d{2}-\d{2}$/.test(work.publishedAt ?? '') ? work.publishedAt.slice(5) : (work.publishedAt ?? ''),
  }))
}

let cachedCatalogLabelBySlug = null
function catalogLabelMap() {
  if (!cachedCatalogLabelBySlug) {
    const data = loadSiteData()
    cachedCatalogLabelBySlug = new Map(data.models.map((m) => [m.slug, m.label]))
  }
  return cachedCatalogLabelBySlug
}

const cachedDisplayName = new Map()
export function resolveDisplayModelName(slug, locale = 'zh-CN') {
  if (!slug) return null
  const key = `${slug}|${locale}`
  if (cachedDisplayName.has(key)) return cachedDisplayName.get(key)
  const name = modelEditorial(slug, locale)?.name ?? catalogLabelMap().get(slug) ?? null
  cachedDisplayName.set(key, name)
  return name
}

export function readRawWorksDoc(slug, worksDir = WORKS_DIR) {
  const fileUrl = new URL(`${slug}.json`, worksDir)
  if (!existsSync(fileUrl)) return null
  return JSON.parse(readFileSync(fileUrl, 'utf8'))
}

/**
 * 官网模型页「借来的事实（名次、作品、对比同族）」唯一归属解析器：
 * 关系只认 marketing/content/works/<slug>.json 的 sameModelAs。
 */
export function resolveFactOwner(slug, options = {}) {
  const { locale = 'zh-CN', worksDir = WORKS_DIR, fallbackName = null } =
    typeof options === 'string' ? { locale: options } : options
  if (!slug) {
    return { ownerSlug: '', ownerName: fallbackName ?? '', borrowed: false }
  }
  const doc = readRawWorksDoc(slug, worksDir)
  const parentSlug =
    typeof doc?.sameModelAs === 'string' && doc.sameModelAs.trim() ? doc.sameModelAs.trim() : null
  const ownerSlug = parentSlug ?? slug
  const borrowed = Boolean(parentSlug && parentSlug !== slug)
  const ownerName = resolveDisplayModelName(ownerSlug, locale) ?? fallbackName ?? ownerSlug
  return { ownerSlug, ownerName, borrowed }
}

export function selectWorksForLocale(slug, locale = 'zh-CN', worksDir = WORKS_DIR, clipsDir = CLIPS_DIR) {
  const { ownerSlug, ownerName, borrowed } = resolveFactOwner(slug, { locale, worksDir })
  const doc = ownerSlug ? readRawWorksDoc(ownerSlug, worksDir) : null
  const empty = { items: [], clips: [], vias: [], checkedAt: null, collection: null, ownerSlug, ownerName, borrowed }
  if (!doc || !Array.isArray(doc.works)) return empty

  const items = rankWorksForLocale(doc.works, locale)

  // 作品墙只放转存成功的片段：清单（clips/<owner>.json）里的条目按原帖地址接回作者、平台、播放量。
  const clipsDoc = readClipsDoc(ownerSlug, clipsDir)
  const byUrl = new Map(items.map((w) => [w.url, w]))
  const clips = orderClips(
    (clipsDoc?.clips ?? []).flatMap((clip) => {
      const work = byUrl.get(clip.workUrl)
      return work ? [{ clip, work }] : []
    }),
  )

  const viaMap = new Map()
  if (doc.collection?.name && doc.collection?.url) {
    viaMap.set(doc.collection.url, { name: doc.collection.name, url: doc.collection.url })
  }
  for (const w of items) {
    if (w.via?.name && w.via?.url && !viaMap.has(w.via.url)) {
      viaMap.set(w.via.url, { name: w.via.name, url: w.via.url })
    }
  }

  const checkedDates = items
    .map((w) => w.checkedAt)
    .filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
  const checkedAt = checkedDates.at(-1) ?? null

  return { items, clips, vias: clips.length ? [...viaMap.values()] : [], checkedAt, collection: doc.collection ?? null, ownerSlug, ownerName, borrowed }
}
