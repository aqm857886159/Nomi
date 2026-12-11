// 模型介绍文件（marketing/content/models/<slug>.<zh-CN|en>.md）的格式：唯一 owner。
// 页面生成器（data.mjs 读它）、check-site-editorial 门岗、每周同步的「缺介绍」清单都从这里取
// 「前言有哪些字段、四节标题是什么、什么样的出处算数」，不各抄一份。
import { Marked } from 'marked'
import yaml from 'js-yaml'
import { BENCHMARK_IDS, getBenchmark, isBenchmarkLeaderboardUrl, isRegisteredBenchmarkUrl } from './benchmarks.mjs'

export const EDITORIAL_LOCALES = ['zh-CN', 'en']

/** 前言必填的字段；`released`（官方发布日期）查不到就不写，页面上也就不显示，不许推测一个日期填进去。 */
export const REQUIRED_FIELDS = ['model', 'maker', 'checkedAt', 'headline', 'sources']
/**
 * 可选字段：released 发布日期；name 页面上的模型名（英文页的「可灵」要叫 Kling）；
 * description 页面的 meta 描述（一句话定位超出 50–160 字时用它，见 models-pages.mjs 的 modelMetaDescription）；
 * verdict 一两句话直接结论；bestFor / notFor 适用与避坑对比；evaluation 公开评测与出处；
 * cases 可复制实战案例；faqs 常见问答（同时生成 FAQPage JSON-LD）；relatedModels 同类对照模型 slug。
 */
export const OPTIONAL_FIELDS = [
  'released',
  'name',
  'description',
  'verdict',
  'bestFor',
  'notFor',
  'evaluation',
  'cases',
  'faqs',
  'relatedModels',
]

/** 正文只有这四节，顺序固定：模型页「看提示词写法」按钮跳到第三节（TIPS_SECTION_INDEX）。 */
export const SECTION_HEADINGS = Object.freeze({
  'zh-CN': ['新在哪', '适合做什么', '提示词要点', '已知限制'],
  en: ['What’s new', 'What it’s good for', 'Prompting tips', 'Known limits'],
})
export const TIPS_SECTION_INDEX = 2

/**
 * 已知不是模型厂商或接入供应商自己的站点（聚合、转载、社区、新闻门户）。出处里不许出现。
 * 这是一道**下限**：机器只能拦住这些已知的第三方站，「官方与否」最终靠抽查；确有需要时往这里加，不往外减。
 */
export const NON_OFFICIAL_HOSTS = [
  'reddit.com', 'medium.com', 'quora.com', 'zhihu.com', 'csdn.net', 'juejin.cn', 'jianshu.com',
  'cnblogs.com', 'sohu.com', 'sina.com.cn', '163.com', 'qq.com', 'toutiao.com', 'baijiahao.baidu.com',
  '36kr.com', 'ithome.com', 'huxiu.com', 'wikipedia.org', 'blogspot.com', 'substack.com',
]

/**
 * 占位域名（RFC 2606 example.com/org/net 与本地回环）：只用于示例或本机调试，不许当作官方出处写进模型资料卡。
 */
export const PLACEHOLDER_HOSTS = [
  'example.com', 'example.org', 'example.net',
  'localhost', '127.0.0.1', '0.0.0.0', '[::1]',
]

export const editorialFileName = (slug, locale) => `${slug}.${locale}.md`

/** `kling-3-0.zh-CN.md` → `{ slug: 'kling-3-0', locale: 'zh-CN' }`；不合规矩的文件名回 null。 */
export function parseEditorialFileName(name) {
  const match = /^([a-z0-9][a-z0-9-]*)\.(zh-CN|en)\.md$/.exec(name)
  return match ? { slug: match[1], locale: match[2] } : null
}

/** 把文件拆成前言文字和正文；没有 `---` 前言回 null。 */
export function splitEditorial(raw) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(String(raw).replace(/\r\n/g, '\n'))
  return match ? { frontText: match[1], body: match[2].trim() } : null
}

/** JSON_SCHEMA：日期保持字符串（默认 schema 会把 2026-07-31 变成带本机时区的 Date）。 */
export const loadFront = (frontText) => yaml.load(frontText, { schema: yaml.JSON_SCHEMA })

/**
 * 抓 YAML 静默截断：前言里不加引号的 `key: ... #1` 会被 YAML 当成行尾注释静默吞掉 `#` 后全部文字。
 * 块级字符串（`|` / `>`）内部的内容缩进更深，不是键值行，不误报；整行 `#` 注释也不误报。
 * 对所有带 `evaluation:` 的资料卡检查前言全字段，对其余资料卡检查结构化字段（description/verdict/faqs/bestFor/notFor）。
 */
const STRUCTURED_HASH_GUARD_FIELDS = new Set(['description', 'verdict', 'summary', 'claim', 'q', 'a', 'title'])

export function frontTextProblems(frontText) {
  const problems = []
  const text = String(frontText)
  const guardAll = /^evaluation:/m.test(text)
  const lines = text.split('\n')
  let blockIndent = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const trimmed = line.trim()
    const indent = line.length - line.trimStart().length
    if (blockIndent !== null) {
      if (trimmed === '' || indent > blockIndent) continue
      blockIndent = null
    }
    if (!trimmed || trimmed.startsWith('#')) continue
    const kv = /^(\s*(?:-\s+)?)([a-zA-Z0-9_]+):\s*(.*)$/.exec(line)
    if (kv) {
      const key = kv[2]
      const value = kv[3].trim()
      if (/^[|>][+-]?\d*$/.test(value)) {
        blockIndent = indent
        continue
      }
      if ((guardAll || STRUCTURED_HASH_GUARD_FIELDS.has(key)) && value && !value.startsWith('"') && !value.startsWith("'") && /\s#/.test(value)) {
        problems.push(`前言第 ${i + 2} 行字段 ${key} 的值未加引号且含 " #"，YAML 会静默截断注释后的文字（请用双引号包裹整行值）`)
      }
    } else if (guardAll && /^\s*-\s+/.test(line)) {
      const value = line.replace(/^\s*-\s+/, '').trim()
      if (value && !value.startsWith('"') && !value.startsWith("'") && /\s#/.test(value)) {
        problems.push(`前言第 ${i + 2} 行列表项未加引号且含 " #"，YAML 会静默截断注释后的文字（请用双引号包裹）`)
      }
    }
  }
  return problems
}

const isDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/** 发布日期官方只给到月（或年）时就写到月（或年），不补一个没人说过的「日」：`2026-02-18`、`2026-02`、`2026` 都算。 */
const isReleaseDate = (value) => isDate(value) || (typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) || (typeof value === 'string' && /^\d{4}$/.test(value))

export const hostOf = (url) => {
  try {
    const parsed = new URL(url)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.hostname.toLowerCase() : null
  } catch {
    return null
  }
}

export const isNonOfficialHost = (host) => NON_OFFICIAL_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))

export const isPlaceholderHost = (host) => {
  if (!host) return false
  const normalized = host.toLowerCase()
  return (
    PLACEHOLDER_HOSTS.some((blocked) => normalized === blocked || normalized.endsWith(`.${blocked}`))
    || normalized.endsWith('.invalid')
    || normalized.endsWith('.localhost')
  )
}

const BENCHMARK_ENTRY_KEYS = new Set([
  'benchmark', 'date', 'status', 'rank', 'rankRange', 'elo', 'ci', 'ciLow', 'ciHigh', 'anchor', 'winRate', 'votes', 'variant', 'summary',
])
const OFFICIAL_ENTRY_KEYS = new Set(['source', 'url', 'date', 'claim', 'summary'])
const RANKED_ONLY_KEYS = ['rank', 'rankRange', 'elo', 'ci', 'ciLow', 'ciHigh', 'anchor', 'winRate', 'votes']
const VARIANT_FORBIDDEN_PATTERN = /[~～±%]|\bElo\b|#\d|约\s*\d|\bapprox\b/i
const CLAIM_FUZZY_SCORE_PATTERN = /[~～]\s*[\d,]+|约\s*[\d,]+\s*(?:[–-]\s*[\d,]+)?\s*Elo|\bapprox\.?\s*[\d,]+\s*Elo/i

function validateEvaluationItem(item, index, checkedAt, seenBenchmarks, problems) {
  const where = `evaluation[${index}]`
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    problems.push(`${where} 不是对象`)
    return
  }
  const keys = Object.keys(item)
  if ('benchmark' in item) {
    for (const forbidden of ['source', 'url', 'metric']) {
      if (forbidden in item) {
        problems.push(`${where} 是榜单评测，不许手写 ${forbidden}（榜单名与网址由 benchmarks.mjs 登记表生成，指标由数字字段拼出）`)
      }
    }
    for (const key of keys) {
      if (!BENCHMARK_ENTRY_KEYS.has(key) && !['source', 'url', 'metric'].includes(key)) {
        problems.push(`${where} 有未定义的字段 ${key}`)
      }
    }
    if (typeof item.benchmark !== 'string' || !getBenchmark(item.benchmark)) {
      problems.push(`${where}.benchmark 不是已登记的榜单 id：${JSON.stringify(item.benchmark)}（可选：${BENCHMARK_IDS.join('、')}）`)
    } else if (seenBenchmarks.has(item.benchmark)) {
      problems.push(`${where}.benchmark 重复：${item.benchmark}`)
    } else {
      seenBenchmarks.add(item.benchmark)
    }
    if (!isDate(item.date)) {
      problems.push(`${where}.date 榜单快照必须是精确的 YYYY-MM-DD 日期（现在是 ${JSON.stringify(item.date)}）`)
    } else if (isDate(checkedAt) && item.date > checkedAt) {
      problems.push(`${where}.date ${item.date} 晚于核对日期 ${checkedAt}`)
    }
    if (typeof item.summary !== 'string' || !item.summary.trim()) {
      problems.push(`${where} 缺非空文字 summary`)
    }
    if (item.variant !== undefined) {
      if (typeof item.variant !== 'string' || !item.variant.trim()) {
        problems.push(`${where}.variant 必须是非空文字`)
      } else if (VARIANT_FORBIDDEN_PATTERN.test(item.variant)) {
        problems.push(`${where}.variant 不能夹带分数、排名或模糊符号（${JSON.stringify(item.variant)}）`)
      }
    }
    if (item.status !== undefined) {
      if (item.status !== 'unlisted') {
        problems.push(`${where}.status 只支持 "unlisted"（现在是 ${JSON.stringify(item.status)}）`)
      }
      for (const field of RANKED_ONLY_KEYS) {
        if (item[field] !== undefined) problems.push(`${where} 标为 unlisted 时不能同时写 ${field}`)
      }
      return
    }
    if (!Number.isInteger(item.rank) || item.rank < 1) {
      problems.push(`${where}.rank 必须是正整数（现在是 ${JSON.stringify(item.rank)}）`)
    }
    if (item.rankRange !== undefined) {
      if (!Array.isArray(item.rankRange) || item.rankRange.length !== 2 || !item.rankRange.every((n) => Number.isInteger(n) && n >= 1)) {
        problems.push(`${where}.rankRange 必须是两个正整数 [min, max]（现在是 ${JSON.stringify(item.rankRange)}）`)
      } else if (item.rankRange[0] > item.rankRange[1] || (Number.isInteger(item.rank) && (item.rank < item.rankRange[0] || item.rank > item.rankRange[1]))) {
        problems.push(`${where}.rankRange ${JSON.stringify(item.rankRange)} 必须包含 rank ${item.rank}`)
      }
    }
    if (typeof item.elo !== 'number' || !Number.isFinite(item.elo) || item.elo <= 0) {
      problems.push(`${where}.elo 必须是正数（现在是 ${JSON.stringify(item.elo)}）`)
    }
    if (!Number.isInteger(item.votes) || item.votes < 1) {
      problems.push(`${where}.votes 必须是正整数样本数/票数（现在是 ${JSON.stringify(item.votes)}）`)
    }
    if (item.winRate !== undefined && (typeof item.winRate !== 'number' || !Number.isFinite(item.winRate) || item.winRate <= 0 || item.winRate > 100)) {
      problems.push(`${where}.winRate 必须是 0–100 之间的数字百分比（现在是 ${JSON.stringify(item.winRate)}）`)
    }
    const hasAnchor = item.anchor === true
    if (item.anchor !== undefined && item.anchor !== true) {
      problems.push(`${where}.anchor 如填写必须为 true`)
    }
    const hasCi = item.ci !== undefined
    const hasCiBounds = item.ciLow !== undefined || item.ciHigh !== undefined
    const ciModes = Number(hasAnchor) + Number(hasCi) + Number(hasCiBounds)
    if (ciModes !== 1) {
      problems.push(`${where} 必须且只能提供一种置信区间形式：ci（对称 ± 值）、ciLow + ciHigh（非对称 95% 区间）或 anchor: true（基准锚点）`)
    } else if (hasCi) {
      if (typeof item.ci !== 'number' || !Number.isFinite(item.ci) || item.ci <= 0) {
        problems.push(`${where}.ci 必须是正数（现在是 ${JSON.stringify(item.ci)}）`)
      }
    } else if (hasCiBounds) {
      if (typeof item.ciLow !== 'number' || !Number.isFinite(item.ciLow) || typeof item.ciHigh !== 'number' || !Number.isFinite(item.ciHigh)) {
        problems.push(`${where} 的 ciLow 和 ciHigh 必须同时为数字`)
      } else if (typeof item.elo === 'number' && !(item.ciLow < item.elo && item.elo < item.ciHigh)) {
        problems.push(`${where} 的区间 [${item.ciLow}, ${item.ciHigh}] 必须严格包含 elo ${item.elo}`)
      }
    }
    return
  }

  // 非榜单官方评测（厂商技术报告 / 官方发布说法）
  if ('metric' in item) {
    problems.push(`${where} 已废除自由文字 metric：榜单评测请改用 benchmark + rank/elo/ci/votes，厂商官方说法请改用 claim`)
  }
  for (const key of keys) {
    if (!OFFICIAL_ENTRY_KEYS.has(key) && key !== 'metric') {
      problems.push(`${where} 有未定义的字段 ${key}`)
    }
  }
  for (const field of ['source', 'claim', 'summary']) {
    if (typeof item[field] !== 'string' || !item[field].trim()) problems.push(`${where} 缺非空文字 ${field}`)
  }
  if (typeof item.claim === 'string' && CLAIM_FUZZY_SCORE_PATTERN.test(item.claim)) {
    problems.push(`${where}.claim 不许写波浪号或「约」等模糊分数（榜单分数请改用 benchmark 数字字段）`)
  }
  if (!isReleaseDate(item.date)) problems.push(`${where}.date 必须是 YYYY-MM-DD、YYYY-MM 或 YYYY`)
  else if (isDate(checkedAt) && item.date > checkedAt) problems.push(`${where}.date ${item.date} 晚于核对日期 ${checkedAt}`)
  const host = typeof item.url === 'string' ? hostOf(item.url) : null
  if (!host) {
    problems.push(`${where}.url 必须是官方站点 http(s) 链接：${JSON.stringify(item.url)}`)
  } else if (isPlaceholderHost(host)) {
    problems.push(`${where}.url 的 ${item.url} 是占位地址（${host}），请换成真实官方出处网址`)
  } else if (isNonOfficialHost(host)) {
    problems.push(`${where}.url 的 ${host} 不是官方/公开评测站点`)
  } else if (isBenchmarkLeaderboardUrl(item.url)) {
    problems.push(`${where}.url (${item.url}) 指向榜单站点；榜单评测必须引用 benchmarks.mjs 里的 benchmark id，不要手写 url`)
  }
}

/** 前言的全部问题（空数组 = 合格）。门岗逐条报，生成器遇到就整体抛错。`today` 只用来拦「核对日期写在未来」。 */
export function frontProblems(front, { today = new Date() } = {}) {
  if (!front || typeof front !== 'object' || Array.isArray(front)) return ['前言不是「字段: 值」的键值表']
  const problems = []
  for (const key of REQUIRED_FIELDS) if (!front[key]) problems.push(`缺字段 ${key}`)
  const known = new Set([...REQUIRED_FIELDS, ...OPTIONAL_FIELDS])
  for (const key of Object.keys(front)) if (!known.has(key)) problems.push(`多余或拼错的字段 ${key}`)
  for (const key of ['model', 'maker', 'headline', 'name', 'description', 'verdict']) {
    if (front[key] !== undefined && (typeof front[key] !== 'string' || !front[key].trim())) problems.push(`${key} 必须是非空文字`)
  }
  for (const key of ['bestFor', 'notFor']) {
    if (front[key] !== undefined) {
      if (!Array.isArray(front[key]) || front[key].length === 0 || front[key].some((item) => typeof item !== 'string' || !item.trim())) {
        problems.push(`${key} 必须是非空文字列表`)
      }
    }
  }
  if (front.relatedModels !== undefined) {
    if (!Array.isArray(front.relatedModels) || front.relatedModels.length === 0) {
      problems.push('relatedModels 必须是非空模型 slug 列表')
    } else {
      const seenSlugs = new Set()
      front.relatedModels.forEach((entry, index) => {
        if (typeof entry !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(entry)) {
          problems.push(`relatedModels[${index}] 不是合法 slug：${JSON.stringify(entry)}`)
        } else if (seenSlugs.has(entry)) {
          problems.push(`relatedModels[${index}] 重复：${entry}`)
        } else {
          seenSlugs.add(entry)
        }
      })
    }
  }

  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  if (front.checkedAt !== undefined) {
    if (!isDate(front.checkedAt)) problems.push(`checkedAt 必须是真实的 YYYY-MM-DD 日期（现在是 ${JSON.stringify(front.checkedAt)}）`)
    else if (front.checkedAt > tomorrow) problems.push(`checkedAt ${front.checkedAt} 写在了未来`)
  }
  if (front.released !== undefined) {
    if (!isReleaseDate(front.released)) problems.push(`released 必须是官方给出的 YYYY-MM-DD、YYYY-MM 或 YYYY（现在是 ${JSON.stringify(front.released)}）；查不到官方发布日期就不要写这个字段`)
    else if (isDate(front.checkedAt) && front.released > front.checkedAt) problems.push(`released ${front.released} 晚于核对日期 ${front.checkedAt}`)
  }

  if (front.sources !== undefined) {
    if (!Array.isArray(front.sources) || front.sources.length === 0) {
      problems.push('sources 至少要有一条官方出处')
    } else {
      const seen = new Set()
      front.sources.forEach((source, index) => {
        const where = `sources[${index}]`
        if (!source || typeof source !== 'object') return problems.push(`${where} 不是 {title, url}`)
        if (typeof source.title !== 'string' || !source.title.trim()) problems.push(`${where} 缺标题 title`)
        const host = typeof source.url === 'string' ? hostOf(source.url) : null
        if (!host) return problems.push(`${where} 的 url 不是 http(s) 链接：${JSON.stringify(source.url)}`)
        if (isPlaceholderHost(host)) problems.push(`${where}.url 的 ${source.url} 是占位地址（${host}），请换成真实官方出处网址`)
        if (isNonOfficialHost(host)) problems.push(`${where} 的 ${host} 不是厂商或供应商自己的站点；出处只放官方原文`)
        if (isBenchmarkLeaderboardUrl(source.url) && !isRegisteredBenchmarkUrl(source.url)) {
          problems.push(`${where} 的 ${source.url} 指向榜单站点但不是 benchmarks.mjs 登记的具体榜单页地址（禁止填首页或失效路径）`)
        }
        if (seen.has(source.url)) problems.push(`${where} 的 url 重复`)
        seen.add(source.url)
      })
    }
  }
  if (front.evaluation !== undefined) {
    if (!Array.isArray(front.evaluation) || front.evaluation.length === 0) {
      problems.push('evaluation 必须是非空评测条目列表')
    } else {
      const seenBenchmarks = new Set()
      front.evaluation.forEach((item, index) => validateEvaluationItem(item, index, front.checkedAt, seenBenchmarks, problems))
    }
  }
  if (front.cases !== undefined) {
    if (!Array.isArray(front.cases) || front.cases.length === 0) {
      problems.push('cases 必须是非空案例列表')
    } else {
      front.cases.forEach((item, index) => {
        const where = `cases[${index}]`
        if (!item || typeof item !== 'object' || Array.isArray(item)) return problems.push(`${where} 不是对象`)
        for (const field of ['title', 'scenario', 'settings', 'prompt']) {
          if (typeof item[field] !== 'string' || !item[field].trim()) problems.push(`${where} 缺非空文字 ${field}`)
        }
      })
    }
  }
  if (front.faqs !== undefined) {
    if (!Array.isArray(front.faqs) || front.faqs.length === 0) {
      problems.push('faqs 必须是非空问答列表')
    } else {
      front.faqs.forEach((item, index) => {
        const where = `faqs[${index}]`
        if (!item || typeof item !== 'object' || Array.isArray(item)) return problems.push(`${where} 不是对象`)
        for (const field of ['q', 'a']) {
          if (typeof item[field] !== 'string' || !item[field].trim()) problems.push(`${where} 缺非空文字 ${field}`)
        }
      })
    }
  }
  return problems
}

/** 正文里的二级标题（跟页面渲染用同一个 Markdown 解析，代码块里的 `## ` 不算）。 */
export function sectionHeadingsOf(body) {
  return new Marked({ gfm: true }).lexer(body).filter((token) => token.type === 'heading' && token.depth === 2).map((token) => token.text.trim())
}

export const hasLevelOneHeading = (body) => new Marked({ gfm: true }).lexer(body).some((token) => token.type === 'heading' && token.depth === 1)

/** 生成器读介绍：格式不对直接抛错，错误里带文件名。 */
export function parseEditorial(raw, label) {
  const parts = splitEditorial(raw)
  if (!parts) throw new Error(`模型介绍缺少前言：${label}`)
  const textProblems = frontTextProblems(parts.frontText)
  if (textProblems.length) throw new Error(`模型介绍格式不对（${label}）：${textProblems.join('；')}`)
  const front = loadFront(parts.frontText)
  const problems = frontProblems(front)
  if (problems.length) throw new Error(`模型介绍格式不对（${label}）：${problems.join('；')}`)
  return { ...front, body: parts.body }
}
