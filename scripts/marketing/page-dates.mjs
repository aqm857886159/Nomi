// 只按一页自己的内容（pages.mjs 的 ownContentOf）记哈希；共用样式、页头与页脚不决定单页更新时间。
// 生成产物与 page-dates.json 不再入库（#434）：
//   · 完整 git 仓库：按页面所属源码路径推导每页最后修改提交日（未改到的页面保持历史提交日）；
//   · Workers 的浅克隆在部署前补到上一次已发布的记录。本地离线预览缺少历史时，
//     优雅回落到已入库源码自带的核对/发布日期（模型资料卡 checkedAt、分镜课 publishedAt、价格核对日、更新日志最新发版日等），
//     其余页取 HEAD 提交日（同提交确定性输出，不依赖墙上时间、不调用 git tag）。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { libtv } from './alternatives/libtv.mjs'
import { docsSourceFileForOutput } from './docs-site.mjs'
import { PRICE_CHECKED } from './prices.mjs'
import { baseRoute, outputPathFromRoute } from './routes.mjs'
import { lessons } from './watch-lessons.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const PAGE_DATES_FILE = path.join(root, 'marketing/data/page-dates.json')

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

/** 北京时间（UTC+8）日期（YYYY-MM-DD）；若传入已是纯日期串则原样返回。 */
export function beijingDate(now = new Date()) {
  if (typeof now === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(now.trim())) return now.trim()
  const ms = typeof now === 'string' || typeof now === 'number' ? Date.parse(now) : now.getTime()
  if (!Number.isFinite(ms)) throw new Error(`无效日期：${String(now)}`)
  return new Date(ms + BEIJING_OFFSET_MS).toISOString().slice(0, 10)
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const GIT_DATE_SOURCE_ROOTS = Object.freeze([
  'marketing/content',
  'marketing/data/release-dates.json',
  'marketing/data/site-data.json',
  'marketing-docs/src/content/docs',
  'scripts/marketing',
  'src/webDemo/features.mjs',
  'src/webDemo/tour.ts',
  'skills',
  'docs/release-notes',
  'electron/promptLibrary',
])

const LESSON_BY_SLUG = new Map(lessons.map((lesson) => [lesson.slug, lesson]))

export function contentHash(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

function localeOfRoute(route) {
  if (route === '/en/' || route.startsWith('/en/')) return 'en'
  if (route === '/ja/' || route.startsWith('/ja/')) return 'ja'
  return 'zh-CN'
}

function contentFileForLocale(locale) {
  if (locale === 'en') return 'scripts/marketing/contentEn.mjs'
  if (locale === 'ja') return 'scripts/marketing/contentJa.mjs'
  return 'scripts/marketing/contentZhCN.mjs'
}

/** 每条官网路由对应的源码路径（相对仓库根），用于按 git 提交历史推导该页的最后修改日。 */
export function sourcePathsForRoute(route, repoRoot = root) {
  const locale = localeOfRoute(route)
  const base = baseRoute(route)
  if (base === '/') {
    return ['scripts/marketing/template.mjs', 'scripts/marketing/content.mjs', contentFileForLocale(locale), 'scripts/marketing/contentShared.mjs', 'scripts/marketing/prices.mjs']
  }
  if (base === '/quickstart') {
    return ['scripts/marketing/template.mjs', 'scripts/marketing/content.mjs', contentFileForLocale(locale), 'scripts/marketing/contentShared.mjs', 'marketing/data/site-data.json']
  }
  if (base === '/pricing') return ['scripts/marketing/pricing-page.mjs', 'scripts/marketing/prices.mjs', contentFileForLocale(locale)]
  if (base === '/tools/ai-video-cost-calculator') return ['scripts/marketing/calculator-page.mjs', 'scripts/marketing/prices.mjs']
  if (base === '/changelog') return ['scripts/marketing/changelog-page.mjs', 'docs/release-notes', 'marketing/data/release-dates.json']
  if (base === '/try') return ['scripts/marketing/try-page.mjs', 'src/webDemo/features.mjs', 'src/webDemo/tour.ts', contentFileForLocale(locale)]
  if (base === '/faq') return ['scripts/marketing/faq-page.mjs', contentFileForLocale(locale)]
  if (base === '/features') return ['scripts/marketing/features.mjs', contentFileForLocale(locale)]
  if (base.startsWith('/alternatives/')) {
    const slug = base.slice('/alternatives/'.length)
    return ['scripts/marketing/alternatives-page.mjs', `scripts/marketing/alternatives/${slug}.mjs`]
  }
  if (base.startsWith('/watch/')) return ['scripts/marketing/watch-pages.mjs', 'scripts/marketing/watch-lessons.mjs']
  if (base === '/models') return ['scripts/marketing/library/models-pages.mjs', 'marketing/data/site-data.json', 'marketing/content/models']
  if (base === '/models/compare') return ['scripts/marketing/library/compare-page.mjs', 'marketing/content/benchmarks', 'marketing/data/site-data.json']
  if (base.startsWith('/models/')) {
    const slug = base.slice('/models/'.length)
    const editorialLocale = locale === 'en' ? 'en' : 'zh-CN'
    return [
      `marketing/content/models/${slug}.${editorialLocale}.md`,
      `marketing/content/works/${slug}.json`,
      `marketing/content/clips/${slug}.json`,
      'marketing/content/benchmarks',
      'marketing/content/prices',
      'scripts/marketing/library/models-pages.mjs',
      'scripts/marketing/library/model-detail-sections.mjs',
    ]
  }
  if (base === '/prompts' || base.startsWith('/prompts/')) {
    return ['scripts/marketing/library/prompts-pages.mjs', 'electron/promptLibrary', 'skills']
  }
  if (base === '/skills') return ['scripts/marketing/library/skills-pages.mjs', 'skills']
  if (base.startsWith('/skills/')) {
    const name = base.slice('/skills/'.length)
    return [`skills/${name}`, 'scripts/marketing/library/skills-pages.mjs']
  }
  if (base === '/docs' || base.startsWith('/docs/')) {
    const source = docsSourceFileForOutput(outputPathFromRoute(route), repoRoot)
    return source ? [source] : ['marketing-docs/src/content/docs']
  }
  return ['scripts/marketing/pages.mjs']
}

function latestCommittedReleaseDate(repoRoot) {
  const file = path.join(repoRoot, 'marketing/data/release-dates.json')
  if (!fs.existsSync(file)) return null
  try {
    const dates = Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).dates ?? {})
      .filter((value) => ISO_DATE.test(String(value)))
      .sort()
    return dates.at(-1) ?? null
  } catch {
    return null
  }
}

/** 从已入库源码自身读取确定性日期（浅克隆无历史时仍为页面给出有意义的 lastmod）。 */
export function committedRouteDate(route, repoRoot = root, { releaseDate = undefined } = {}) {
  const locale = localeOfRoute(route)
  const base = baseRoute(route)
  if (base.startsWith('/models/') && base !== '/models/compare') {
    const slug = base.slice('/models/'.length)
    const editorialLocale = locale === 'en' ? 'en' : 'zh-CN'
    const file = path.join(repoRoot, `marketing/content/models/${slug}.${editorialLocale}.md`)
    if (fs.existsSync(file)) {
      const match = /^checkedAt:\s*["']?(\d{4}-\d{2}-\d{2})["']?\s*$/m.exec(fs.readFileSync(file, 'utf8'))
      if (match) return match[1]
    }
  }
  if (base.startsWith('/watch/')) {
    const slug = base.slice('/watch/'.length)
    const published = LESSON_BY_SLUG.get(slug)?.[locale]?.publishedAt
    if (published && ISO_DATE.test(published)) return published
  }
  if (base === '/pricing' || base === '/tools/ai-video-cost-calculator') return PRICE_CHECKED
  if (base === '/alternatives/libtv') return libtv.checkedOn
  if (base === '/changelog') return releaseDate === undefined ? latestCommittedReleaseDate(repoRoot) : releaseDate
  return null
}

/** 解析 `git log --format=%x00%cs --name-only` 输出：每条文件及其父目录取首次出现（最新）的提交日。 */
export function parseGitDateLog(raw) {
  const pathDates = new Map()
  let currentDate = null
  for (const rawLine of String(raw ?? '').split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    if (!line) continue
    if (line.startsWith('\0')) {
      const candidate = line.slice(1).trim()
      currentDate = ISO_DATE.test(candidate) ? candidate : null
      continue
    }
    if (!currentDate) continue
    const file = line.replaceAll('\\', '/')
    if (!pathDates.has(file)) pathDates.set(file, currentDate)
    let slash = file.lastIndexOf('/')
    while (slash > 0) {
      const dir = file.slice(0, slash)
      if (!pathDates.has(dir)) pathDates.set(dir, currentDate)
      slash = dir.lastIndexOf('/')
    }
  }
  return pathDates
}

// 只在部署准备这一步允许补历史。2026-12-26 是迁出前的检索下界，包含旧表 0870e161c0。
// 页面日期只取文件中的实际值和源码提交日，永远不拿检索下界给页面定日。
const LEGACY_DATES = 'marketing/data/page-dates.json'
const HISTORY_SINCE = '2026-12-26T00:00:00Z'

function gitReader(repoRoot) {
  return (args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: repoRoot,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

// 首父线才是发布顺序；同一批合并的其他分支可能还留着更老的日期表。
const lastPublished = (git) => git(['log', '--first-parent', '-1', '--format=%H', '--diff-filter=AM', '--', LEGACY_DATES])

export function prepareSiteHistory(repoRoot = root, env = process.env) {
  if (env.WORKERS_CI !== '1') return
  const git = gitReader(repoRoot)
  if (git(['rev-parse', '--is-shallow-repository']) !== 'true' || lastPublished(git)) return

  // 模拟部署可能在浅克隆上另有本地 overlay，只补实际检出的祖先，不跟随可能已经推进的远端分支。
  const boundary = git(['rev-list', '--first-parent', '--max-parents=0', 'HEAD'])
  try {
    git(['fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--filter=blob:none',
      '--shallow-since=' + HISTORY_SINCE, '--refmap=', 'origin', boundary])
    if (lastPublished(git)) return
  } catch {
    // 不把原始 git 错误或带鉴权信息的远端地址写进构建日志。
  }
  throw new Error('部署缺少官网迁移前的页面日期，请让构建机读取当前版本的 Git 历史后重试。')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) prepareSiteHistory()

/** 读取已检出的源码提交日。普通工作树与本机预览不补取历史，也不读上轮构建留下的页面日期。 */
export function readGitSourceDates(repoRoot = root) {
  const runGit = gitReader(repoRoot)
  let headDate = null
  let shallow
  try {
    const candidate = runGit(['log', '-1', '--format=%cs', 'HEAD'])
    if (ISO_DATE.test(candidate)) headDate = candidate
    shallow = runGit(['rev-parse', '--is-shallow-repository']) === 'true'
  } catch {
    return { shallow: true, headDate: null, pathDates: new Map() }
  }
  const last = lastPublished(runGit)
  if (shallow && !last) return { shallow: true, headDate, pathDates: new Map() }
  const previousDates = last ? JSON.parse(runGit(['show', last + ':' + LEGACY_DATES])) : {}
  const existingRoots = GIT_DATE_SOURCE_ROOTS.filter((rel) => fs.existsSync(path.join(repoRoot, rel)))
  const raw = existingRoots.length ? runGit(['log', '--first-parent', '--no-renames', '--format=%x00%cs', '--name-only', '--', ...existingRoots]) : ''
  return { shallow, headDate, pathDates: parseGitDateLog(raw), previousDates }
}

/**
 * 为所有路由推导确定性 lastmod（YYYY-MM-DD）：
 *   · 有已发布基线：取所属源码路径在首父历史中的最新提交日；
 *   · 缺历史的本地预览：取源码内嵌日期，缺省取 HEAD 提交日（无 git 时退回 fallbackDate）。
 */
export function derivePageDates({ routes, repoRoot = root, fallbackDate, gitInfo = readGitSourceDates(repoRoot) }) {
  const releaseDate = latestCommittedReleaseDate(repoRoot)
  const dates = {}
  for (const route of routes) {
    let best = null
    if (gitInfo.pathDates?.size) {
      for (const rel of sourcePathsForRoute(route, repoRoot)) {
        const date = gitInfo.pathDates.get(rel)
        if (date && (!best || date > best)) best = date
      }
    }
    dates[route] = best
      ?? committedRouteDate(route, repoRoot, { releaseDate })
      ?? gitInfo.headDate
      ?? fallbackDate
  }
  return dates
}

/**
 * 纯函数：给定「上一版日期表」与「这一版每条路由的内容哈希」，算出新表。
 * 哈希没变 → 保留旧日期；哈希变了或路由是新的 → 记 `todayOrResolver`（字符串、路由→日期对象或函数）；
 * 上一版里但这一版没有的路由 → 不进新表。
 */
export function nextPageDates(previous, hashByRoute, todayOrResolver) {
  const resolveDate = typeof todayOrResolver === 'function'
    ? todayOrResolver
    : typeof todayOrResolver === 'object' && todayOrResolver !== null
      ? (route) => todayOrResolver[route]
      : () => todayOrResolver
  const next = {}
  for (const route of Object.keys(hashByRoute).sort()) {
    const hash = hashByRoute[route]
    const prior = previous[route]
    const changed = prior?.hash !== hash
    const candidate = changed ? resolveDate(route) : prior.date
    // 生成器或平台差异也可能改变哈希。源码提交日早于已发布日时，不能把已收录页面的日期倒拨。
    next[route] = { hash, date: prior && prior.date > candidate ? prior.date : candidate }
  }
  return next
}

export function formatPageDates(map) {
  return `${JSON.stringify(map, null, 2)}\n`
}

export function writePageDates(map, file = PAGE_DATES_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, formatPageDates(map))
}
