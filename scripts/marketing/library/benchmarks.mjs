// 公开评测榜单登记表与快照读取器：唯一真相源（id、显示名、唯一网址、样本单位、2026-12-12 全量快照）。
// 模型介绍（marketing/content/models/*.md）里的榜单评测只写 benchmark / status / variant / summary（不写任何数字）；
// 图、表、首屏名次、对比页文字全部从 marketing/content/benchmarks/<id>.json 快照读取。
import { existsSync, readFileSync } from 'node:fs'
import { resolveDisplayModelName, resolveFactOwner } from './works.mjs'

export { resolveFactOwner }

export const BENCHMARKS_DIR = new URL('../../../marketing/content/benchmarks/', import.meta.url)

export const BENCHMARKS = Object.freeze([
  Object.freeze({
    id: 'aa-video-t2v',
    kind: 'video',
    name: 'Artificial Analysis AA-Video-T2V v2.1',
    shortName: 'AA-Video-T2V v2.1',
    displayTitle: Object.freeze({ 'zh-CN': 'AA 文生视频榜', en: 'AA Text-to-Video' }),
    url: 'https://artificialanalysis.ai/video/leaderboard/text-to-video',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'aa-video-i2v',
    kind: 'video',
    name: 'Artificial Analysis AA-Video-I2V v2.1',
    shortName: 'AA-Video-I2V v2.1',
    displayTitle: Object.freeze({ 'zh-CN': 'AA 图生视频榜', en: 'AA Image-to-Video' }),
    url: 'https://artificialanalysis.ai/video/leaderboard/image-to-video',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'aa-video-editing',
    kind: 'video',
    name: 'Artificial Analysis AA-Video-Editing v1.2',
    shortName: 'AA-Video-Editing v1.2',
    displayTitle: Object.freeze({ 'zh-CN': 'AA 视频编辑榜', en: 'AA Video Editing' }),
    url: 'https://artificialanalysis.ai/video/leaderboard/video-editing',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'aa-image-t2i',
    kind: 'image',
    name: 'Artificial Analysis AA-Image-T2I v2.1',
    shortName: 'AA-Image-T2I v2.1',
    displayTitle: Object.freeze({ 'zh-CN': 'AA 文生图榜', en: 'AA Text-to-Image' }),
    url: 'https://artificialanalysis.ai/image/leaderboard/text-to-image',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'aa-image-editing',
    kind: 'image',
    name: 'Artificial Analysis AA-Image-Editing v2.1',
    shortName: 'AA-Image-Editing v2.1',
    displayTitle: Object.freeze({ 'zh-CN': 'AA 图像编辑榜', en: 'AA Image Editing' }),
    url: 'https://artificialanalysis.ai/image/leaderboard/editing',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'higgsfield-video',
    kind: 'video',
    name: 'Higgsfield Video Arena',
    shortName: 'Higgsfield Video Arena',
    displayTitle: Object.freeze({ 'zh-CN': 'Higgsfield 视频盲测总榜', en: 'Higgsfield Video Arena' }),
    url: 'https://higgsfield.ai/arena/video',
    sampleUnit: Object.freeze({ 'zh-CN': '票', en: 'votes' }),
  }),
  Object.freeze({
    id: 'higgsfield-image',
    kind: 'image',
    name: 'Higgsfield Image Arena',
    shortName: 'Higgsfield Image Arena',
    displayTitle: Object.freeze({ 'zh-CN': 'Higgsfield 图片盲测总榜', en: 'Higgsfield Image Arena' }),
    url: 'https://higgsfield.ai/arena/image',
    sampleUnit: Object.freeze({ 'zh-CN': '票', en: 'votes' }),
  }),
])

export const BENCHMARK_BY_ID = new Map()
export const BENCHMARK_URLS = new Set()
export const BENCHMARK_SNAPSHOT_BY_ID = new Map()

for (const entry of BENCHMARKS) {
  if (BENCHMARK_BY_ID.has(entry.id)) throw new Error(`重复的榜单 id：${entry.id}`)
  if (BENCHMARK_URLS.has(entry.url)) throw new Error(`重复的榜单网址：${entry.url}`)
  BENCHMARK_BY_ID.set(entry.id, entry)
  BENCHMARK_URLS.add(entry.url)

  const snapshotUrl = new URL(`${entry.id}.json`, BENCHMARKS_DIR)
  if (!existsSync(snapshotUrl)) {
    throw new Error(`缺少榜单快照文件：marketing/content/benchmarks/${entry.id}.json`)
  }
  const snap = JSON.parse(readFileSync(snapshotUrl, 'utf8'))
  if (snap.id !== entry.id || snap.url !== entry.url || !/^\d{4}-\d{2}-\d{2}$/.test(snap.checkedAt || '')) {
    throw new Error(`榜单快照元数据不匹配：${entry.id}.json`)
  }
  if (!Array.isArray(snap.rows) || snap.rows.length === 0) {
    throw new Error(`榜单快照 rows 不能为空：${entry.id}.json`)
  }
  BENCHMARK_SNAPSHOT_BY_ID.set(entry.id, Object.freeze(snap))
}

export const BENCHMARK_IDS = Object.freeze(BENCHMARKS.map((entry) => entry.id))

export function getBenchmark(id) {
  return BENCHMARK_BY_ID.get(id) ?? null
}

export function getBenchmarkSnapshot(id) {
  return BENCHMARK_SNAPSHOT_BY_ID.get(id) ?? null
}

export function findBenchmarkRow(benchmarkId, slug, options = {}) {
  if (!benchmarkId || !slug) return null
  const { locale = 'zh-CN', worksDir } = typeof options === 'string' ? { locale: options } : options
  const snap = getBenchmarkSnapshot(benchmarkId)
  if (!snap) return null
  const direct = snap.rows.find((row) => row.slug === slug)
  if (direct) {
    return {
      ...direct,
      ownerSlug: slug,
      ownerName: resolveDisplayModelName(slug, locale) ?? direct.model,
      borrowed: false,
    }
  }
  const owner = resolveFactOwner(slug, { locale, worksDir })
  if (!owner.borrowed) return null
  const borrowedRow = snap.rows.find((row) => row.slug === owner.ownerSlug)
  if (!borrowedRow) return null
  return {
    ...borrowedRow,
    ownerSlug: borrowedRow.slug,
    ownerName: resolveDisplayModelName(borrowedRow.slug, locale) ?? borrowedRow.model,
    borrowed: true,
  }
}

export function resolveBenchmarkEntry(item, slug, options = {}) {
  if (!item || typeof item !== 'object') return null
  if (!('benchmark' in item)) return item
  const bench = getBenchmark(item.benchmark)
  const snapshot = getBenchmarkSnapshot(item.benchmark)
  if (!bench || !snapshot) return null
  if (item.status === 'unlisted') {
    return {
      ...item,
      date: snapshot.checkedAt,
      bench,
      snapshot,
    }
  }
  const row = slug ? findBenchmarkRow(item.benchmark, slug, options) : null
  if (!row) return null
  return {
    ...row,
    ...item,
    ownerSlug: row.ownerSlug,
    ownerName: row.ownerName,
    borrowed: row.borrowed,
    date: snapshot.checkedAt,
    bench,
    snapshot,
  }
}

export function resolveModelEvaluations(evaluation, slug, options = {}) {
  const explicit = Array.isArray(evaluation)
    ? evaluation.map((item) => resolveBenchmarkEntry(item, slug, options)).filter(Boolean)
    : []
  if (!slug) return explicit
  const seen = new Set(explicit.map((item) => item.benchmark).filter(Boolean))
  for (const bench of BENCHMARKS) {
    if (seen.has(bench.id)) continue
    const row = findBenchmarkRow(bench.id, slug, options)
    if (!row) continue
    const snapshot = getBenchmarkSnapshot(bench.id)
    explicit.push({
      ...row,
      benchmark: bench.id,
      date: snapshot.checkedAt,
      bench,
      snapshot,
    })
  }
  return explicit
}

export function isRegisteredBenchmarkUrl(url) {
  return typeof url === 'string' && BENCHMARK_URLS.has(url)
}

/**
 * 判断一条 URL 是否指向已登记榜单站点的榜单路径或裸首页（例如 artificialanalysis.ai 全站、
 * higgsfield.ai 首页或 /arena*）。Higgsfield 自身模型文档（/blog/...、/soul-intro 等）不算榜单。
 */
export function isBenchmarkLeaderboardUrl(url) {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/'
    if (host === 'artificialanalysis.ai' || host.endsWith('.artificialanalysis.ai')) return true
    if (host === 'higgsfield.ai' || host === 'www.higgsfield.ai') {
      return pathname === '/' || pathname === '/arena' || pathname.startsWith('/arena/')
    }
    return false
  } catch {
    return false
  }
}

const INT_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const DEC1_FORMAT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export function formatScoreNumber(value) {
  return Number.isInteger(value) ? INT_FORMAT.format(value) : DEC1_FORMAT.format(value)
}

export function formatRoundedScore(value) {
  return INT_FORMAT.format(Math.round(value))
}

export function formatInteger(value) {
  return INT_FORMAT.format(value)
}

/** 由榜单快照拼出公开指标文字，源头杜绝手写数字、波浪号和「约」。 */
export function formatBenchmarkMetric(rawItem, locale, slug = null) {
  const item = rawItem?.elo != null || rawItem?.status === 'unlisted' ? rawItem : resolveBenchmarkEntry(rawItem, slug, { locale })
  if (!item) throw new Error(`无法从榜单快照解析评测条目：${rawItem?.benchmark ?? 'unknown'} (${slug ?? ''})`)
  const bench = getBenchmark(item.benchmark)
  if (!bench) throw new Error(`未登记的榜单 id：${item.benchmark}`)
  const date = item.date ?? getBenchmarkSnapshot(item.benchmark)?.checkedAt ?? ''
  const isZh = locale === 'zh-CN'
  if (item.status === 'unlisted') {
    return isZh ? `截至 ${date} 暂无收录` : `Not listed as of ${date}`
  }

  const parts = []
  const rankRange = Array.isArray(item.rankRange) && item.rankRange[0] !== item.rankRange[1]
    ? (isZh ? `（区间 ${item.rankRange[0]}–${item.rankRange[1]}）` : ` (range ${item.rankRange[0]}–${item.rankRange[1]})`)
    : ''
  parts.push(`#${item.rank}${rankRange}`)

  const eloStr = formatScoreNumber(item.elo)
  if (item.anchor === true) {
    parts.push(isZh ? `${eloStr} Elo（基准锚点）` : `${eloStr} Elo (anchor)`)
  } else if (item.ci != null) {
    const low = formatScoreNumber(item.elo - item.ci)
    const high = formatScoreNumber(item.elo + item.ci)
    const ciStr = formatScoreNumber(item.ci)
    parts.push(isZh ? `${eloStr} ± ${ciStr} Elo（95% CI ${low}–${high}）` : `${eloStr} ± ${ciStr} Elo (95% CI ${low}–${high})`)
  } else {
    const useDecimal = !Number.isInteger(item.elo) || !Number.isInteger(item.ciLow) || !Number.isInteger(item.ciHigh)
    const fmtBound = useDecimal ? (v) => DEC1_FORMAT.format(v) : formatScoreNumber
    const low = fmtBound(item.ciLow)
    const high = fmtBound(item.ciHigh)
    parts.push(isZh ? `${eloStr} Elo（95% CI ${low}–${high}）` : `${eloStr} Elo (95% CI ${low}–${high})`)
  }

  if (item.winRate != null) {
    const winStr = item.winRate.toFixed(2)
    parts.push(isZh ? `胜率 ${winStr}%` : `${winStr}% win rate`)
  }

  const unit = bench.sampleUnit[locale] ?? bench.sampleUnit.en
  parts.push(isZh ? `${formatInteger(item.votes)} ${unit}` : `${formatInteger(item.votes)} ${unit}`)
  return parts.join(' · ')
}

/** 对比页（/models/compare）单格评测摘要：直接从榜单快照派生，杜绝双源漂移。 */
export function formatCompareBenchmarks(evaluation, locale, slug = null) {
  const resolved = Array.isArray(evaluation) && evaluation.length > 0
    ? evaluation
        .map((item) => (item?.elo != null || item?.status === 'unlisted' || !item?.benchmark ? item : resolveBenchmarkEntry(item, slug, { locale })))
        .filter(Boolean)
    : (slug ? resolveModelEvaluations([], slug, { locale }) : [])
  if (resolved.length === 0) return null

  const isZh = locale === 'zh-CN'
  const ranked = resolved.filter((item) => item.benchmark && item.status !== 'unlisted')
  const unlisted = resolved.filter((item) => item.benchmark && item.status === 'unlisted')
  const official = resolved.filter((item) => !item.benchmark && item.source)

  const segments = []
  for (const item of ranked.slice(0, 3)) {
    const bench = getBenchmark(item.benchmark)
    if (!bench) continue
    const eloStr = formatScoreNumber(item.elo)
    let scoreText
    if (item.anchor === true) {
      scoreText = isZh ? `${eloStr} Elo 基准锚点` : `${eloStr} Elo anchor`
    } else if (item.ci != null) {
      scoreText = `${eloStr} ± ${formatScoreNumber(item.ci)} Elo`
    } else {
      scoreText = `${eloStr} Elo`
    }
    const extra = item.winRate != null
      ? (isZh ? `，胜率 ${item.winRate.toFixed(2)}%` : `, ${item.winRate.toFixed(2)}% win rate`)
      : ''
    const rankLabel = item.borrowed && item.ownerName ? `${item.ownerName} #${item.rank}` : `#${item.rank}`
    segments.push(isZh ? `${bench.shortName} ${rankLabel}（${scoreText}${extra}）` : `${bench.shortName} ${rankLabel} (${scoreText}${extra})`)
  }

  if (unlisted.length > 0 && segments.length < 3) {
    const names = unlisted.map((item) => getBenchmark(item.benchmark)?.shortName).filter(Boolean).join(' / ')
    if (names) segments.push(isZh ? `${names} 暂无收录` : `Not listed on ${names}`)
  }

  for (const item of official) {
    segments.push(`${item.source}: ${item.claim}`)
  }

  const dates = [...new Set(resolved.map((item) => item.date ?? (item.benchmark ? getBenchmarkSnapshot(item.benchmark)?.checkedAt : null)).filter(Boolean))].sort()
  const latest = dates.at(-1)
  const sep = isZh ? '；' : '; '
  const joined = segments.join(sep)
  if (!latest) return joined
  return isZh ? `${joined}（${latest} 核）` : `${joined} (checked ${latest})`
}
