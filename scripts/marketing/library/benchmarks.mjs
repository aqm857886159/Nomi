// 公开评测榜单登记表：唯一真相源（id、显示名、唯一网址、样本单位）。
// 模型介绍（marketing/content/models/*.md）里的榜单评测只能引用这里的 id，不许手写榜单网址或自由文字分数；
// 模型页（models-pages.mjs）、对比页（compare-page.mjs）、介绍门岗（editorial.mjs）和外链门岗（check-site-external-links.mjs）共用这一份。

export const BENCHMARKS = Object.freeze([
  Object.freeze({
    id: 'aa-video-t2v',
    name: 'Artificial Analysis AA-Video-T2V v2.1',
    shortName: 'AA-Video-T2V v2.1',
    url: 'https://artificialanalysis.ai/video/leaderboard/text-to-video',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'aa-video-i2v',
    name: 'Artificial Analysis AA-Video-I2V v2.1',
    shortName: 'AA-Video-I2V v2.1',
    url: 'https://artificialanalysis.ai/video/leaderboard/image-to-video',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'aa-video-editing',
    name: 'Artificial Analysis AA-Video-Editing v1.2',
    shortName: 'AA-Video-Editing v1.2',
    url: 'https://artificialanalysis.ai/video/leaderboard/video-editing',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'aa-image-t2i',
    name: 'Artificial Analysis AA-Image-T2I v2.1',
    shortName: 'AA-Image-T2I v2.1',
    url: 'https://artificialanalysis.ai/image/leaderboard/text-to-image',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'aa-image-editing',
    name: 'Artificial Analysis AA-Image-Editing v2.1',
    shortName: 'AA-Image-Editing v2.1',
    url: 'https://artificialanalysis.ai/image/leaderboard/editing',
    sampleUnit: Object.freeze({ 'zh-CN': '样本', en: 'samples' }),
  }),
  Object.freeze({
    id: 'higgsfield-video',
    name: 'Higgsfield Video Arena',
    shortName: 'Higgsfield Video Arena',
    url: 'https://higgsfield.ai/arena/video',
    sampleUnit: Object.freeze({ 'zh-CN': '票', en: 'votes' }),
  }),
  Object.freeze({
    id: 'higgsfield-image',
    name: 'Higgsfield Image Arena',
    shortName: 'Higgsfield Image Arena',
    url: 'https://higgsfield.ai/arena/image',
    sampleUnit: Object.freeze({ 'zh-CN': '票', en: 'votes' }),
  }),
])

export const BENCHMARK_BY_ID = new Map()
export const BENCHMARK_URLS = new Set()

for (const entry of BENCHMARKS) {
  if (BENCHMARK_BY_ID.has(entry.id)) throw new Error(`重复的榜单 id：${entry.id}`)
  if (BENCHMARK_URLS.has(entry.url)) throw new Error(`重复的榜单网址：${entry.url}`)
  BENCHMARK_BY_ID.set(entry.id, entry)
  BENCHMARK_URLS.add(entry.url)
}

export const BENCHMARK_IDS = Object.freeze(BENCHMARKS.map((entry) => entry.id))

export function getBenchmark(id) {
  return BENCHMARK_BY_ID.get(id) ?? null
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

export function formatInteger(value) {
  return INT_FORMAT.format(value)
}

/** 由结构化数字字段拼出模型详情页「公开指标」单元格文字，源头杜绝波浪号和「约」。 */
export function formatBenchmarkMetric(item, locale) {
  const bench = getBenchmark(item.benchmark)
  if (!bench) throw new Error(`未登记的榜单 id：${item.benchmark}`)
  const isZh = locale === 'zh-CN'
  if (item.status === 'unlisted') {
    return isZh ? `截至 ${item.date} 暂无收录` : `Not listed as of ${item.date}`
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

/** 对比页（/models/compare）单格评测摘要：直接从同一份资料卡 evaluation 派生，杜绝双源漂移。 */
export function formatCompareBenchmarks(evaluation, locale) {
  if (!Array.isArray(evaluation) || evaluation.length === 0) return null
  const isZh = locale === 'zh-CN'
  const ranked = evaluation.filter((item) => item.benchmark && item.status !== 'unlisted')
  const unlisted = evaluation.filter((item) => item.benchmark && item.status === 'unlisted')
  const official = evaluation.filter((item) => !item.benchmark && item.source)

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
    segments.push(isZh ? `${bench.shortName} #${item.rank}（${scoreText}${extra}）` : `${bench.shortName} #${item.rank} (${scoreText}${extra})`)
  }

  if (unlisted.length > 0 && segments.length < 3) {
    const names = unlisted.map((item) => getBenchmark(item.benchmark)?.shortName).filter(Boolean).join(' / ')
    if (names) segments.push(isZh ? `${names} 暂无收录` : `Not listed on ${names}`)
  }

  for (const item of official) {
    segments.push(`${item.source}: ${item.claim}`)
  }

  const dates = [...new Set(evaluation.map((item) => item.date).filter(Boolean))].sort()
  const latest = dates.at(-1)
  const sep = isZh ? '；' : '; '
  const joined = segments.join(sep)
  if (!latest) return joined
  return isZh ? `${joined}（${latest} 核）` : `${joined} (checked ${latest})`
}
