// 更新日志独立页（/changelog 与 /en/changelog）。
// 只列已经发了正式版的版本：和提示词、技能认同一处（site-data.json 的 releasedVersion）。说明可以先进仓，发版后刷新那份记录，它自己就出来。
// 有亮点清单时直接消费同一导出，旧版解析 Markdown。
// 日期优先读正文日期行，缺失时读已提交的 marketing/data/release-dates.json（由 pnpm run site:refresh-releases 从 git 标签刷新），构建期不读 git。
// 无主题筛选（协调 2026-12-12 方案 A 裁决：发版说明无主题标记，按版本倒序展示）。
import fs from 'node:fs'
import { changelogEntry, releaseManifest } from '../prepare-release-showcase.mjs'
import { isReleasedForSite } from '../site/released-version.mjs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentByLocale, shared } from './content.mjs'
import { imageDimensions } from './image-size.mjs'
import { renderBreadcrumbs, renderDownloadBand, renderJump } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument } from './shell.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DEFAULT_NOTES_DIR = path.join(REPO_ROOT, 'docs/release-notes')
const DEFAULT_RELEASE_DATES_FILE = path.join(REPO_ROOT, 'marketing/data/release-dates.json')
const OFFICIAL_RELEASE_FILE = /^v(\d+)\.(\d+)\.(\d+)\.md$/
const FEATURED_ZH_COUNT = 8
const MAX_POINTS_PER_CARD = 4
// 发版素材的家是 docs/release-notes/；清单和正文里写的是按标签的 GitHub 原始地址，官网改用同源副本（访客不一定连得上 GitHub）。
const RELEASE_ASSET_URL = /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[^/]+\/docs\/release-notes\/(.+)$/
const SITE_ASSET_PREFIX = '/assets/changelog/'

const sitePath = (url) => {
  const file = RELEASE_ASSET_URL.exec(url ?? '')?.[1]
  return file ? `${SITE_ASSET_PREFIX}${file}` : ''
}

function firstImage(lines) {
  for (const line of lines) {
    const match = /^!\[([^\]]*)\]\(([^)\s]+)\)/.exec(line.trim())
    if (match && sitePath(match[2])) return { kind: 'image', alt: match[1], src: match[2] }
  }
  return undefined
}

const SKIP_ZH_SECTIONS = /^(?:升级须知|已知问题|验证|测试|下载|本版不包含|What changed|Highlights|Validation|朋友圈)/i
const SKIP_EN_SUBSECTIONS = /^(?:Before you update|Where things moved|Known issues|Validation)/i

export function readCommittedReleaseDates(filePath = DEFAULT_RELEASE_DATES_FILE) {
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  const dates = parsed?.dates
  if (!dates || typeof dates !== 'object' || Array.isArray(dates)) {
    throw new Error(`${filePath} 缺少合法的 dates 字段（先运行 pnpm run site:refresh-releases）`)
  }
  const map = new Map()
  for (const [tag, date] of Object.entries(dates)) {
    if (/^v\d+\.\d+\.\d+$/.test(tag) && /^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
      map.set(tag, String(date))
    }
  }
  return map
}

export function compareSemverDesc(a, b) {
  const pa = a.replace(/^v/, '').split('.').map(Number)
  const pb = b.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pb[i] - pa[i]
  }
  return 0
}

function stripInlineMarkdown(text) {
  return String(text ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|\s)\*([^*]+)\*(?=\s|[.,;:!?，。；：！？]|$)/g, '$1$2')
    .replace(/\s*[（(]#\d+(?:[、,，\s]+#\d+)*[）)]\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function conciseSentence(text, locale) {
  const clean = stripInlineMarkdown(text)
  if (!clean) return ''
  const limit = locale === 'zh-CN' ? 115 : 175
  if ([...clean].length <= limit) return clean
  if (locale === 'zh-CN') {
    const first = clean.match(/^[^。！？!?]{12,}?[。！？!?]/)?.[0]
    if (first && [...first].length <= limit + 25) return first
    const semi = clean.match(/^[^。！？；]{12,}?[；。]/)?.[0]
    if (semi && [...semi].length <= limit) return `${semi.slice(0, -1)}。`
    return `${[...clean].slice(0, limit - 1).join('')}…`
  }
  const firstEn = clean.match(/^.{24,}?[.!?](?=\s|$)/)?.[0]
  if (firstEn && firstEn.length <= limit + 30) return firstEn
  const semiEn = clean.match(/^.{35,}?;/)?.[0]
  if (semiEn && semiEn.length <= limit + 10) return `${semiEn.slice(0, -1)}.`
  const cut = clean.slice(0, limit - 1).replace(/\s+\S*$/, '')
  return `${cut}…`
}

function parseBulletLine(line, locale) {
  const raw = line.replace(/^\s*-\s+/, '').trim()
  if (!raw) return null
  const boldSplit = /^\*\*([^*]+)\*\*\s*(?:[：:]|(?<=[。！？.!?]))\s*(.+)$/.exec(raw)
  if (boldSplit) {
    const head = stripInlineMarkdown(boldSplit[1]).replace(/[。！？.!?：:]$/, '').trim()
    const body = conciseSentence(boldSplit[2], locale)
    return head && body ? { head, body } : null
  }
  const boldPunct = /^\*\*([^*]+)\*\*[。！？.!?]\s*(.*)$/.exec(raw)
  if (boldPunct) {
    const head = stripInlineMarkdown(boldPunct[1]).replace(/[。！？.!?：:]$/, '').trim()
    const body = conciseSentence(boldPunct[2], locale)
    return head ? { head, body } : null
  }
  const clean = stripInlineMarkdown(raw)
  const colonIdx = locale === 'zh-CN' ? clean.indexOf('：') : clean.indexOf(': ')
  if (colonIdx > 0 && colonIdx <= (locale === 'zh-CN' ? 28 : 54)) {
    const head = clean.slice(0, colonIdx).trim()
    const body = conciseSentence(clean.slice(colonIdx + (locale === 'zh-CN' ? 1 : 2)), locale)
    if (head && body) return { head, body }
  }
  return { head: '', body: conciseSentence(clean, locale) }
}

function pickRoundRobin(buckets, max = MAX_POINTS_PER_CARD) {
  const picked = []
  const queues = buckets.map((items) => [...items]).filter((items) => items.length > 0)
  let index = 0
  while (picked.length < max && queues.length > 0) {
    const bucket = queues[index % queues.length]
    const next = bucket.shift()
    if (next) picked.push(next)
    if (bucket.length === 0) {
      queues.splice(index % queues.length, 1)
    } else {
      index += 1
    }
  }
  return picked
}

function extractPointsFromBlock(lines, locale, skipHeadingPattern) {
  const buckets = []
  let currentBucket = []
  let skipSection = false
  let pendingSubhead = null

  const flushBucket = () => {
    if (currentBucket.length > 0) {
      buckets.push(currentBucket)
      currentBucket = []
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    const h2 = /^##\s+(.+)$/.exec(line)
    if (h2) {
      flushBucket()
      pendingSubhead = null
      skipSection = skipHeadingPattern.test(h2[1].trim())
      continue
    }
    if (skipSection) continue

    const h3 = /^###\s+(.+)$/.exec(line)
    if (h3) {
      if (locale === 'en') {
        flushBucket()
        skipSection = SKIP_EN_SUBSECTIONS.test(h3[1].trim())
        pendingSubhead = null
      } else {
        pendingSubhead = stripInlineMarkdown(h3[1])
      }
      continue
    }

    if (!line || line.startsWith('![') || line.startsWith('|') || line.startsWith('>')) continue

    if (/^-\s+/.test(rawLine)) {
      pendingSubhead = null
      const parsed = parseBulletLine(rawLine, locale)
      if (parsed && (parsed.head || parsed.body)) currentBucket.push(parsed)
      continue
    }

    if (pendingSubhead && !line.startsWith('#') && !line.startsWith('```')) {
      const body = conciseSentence(line, locale)
      if (body) currentBucket.push({ head: pendingSubhead, body })
      pendingSubhead = null
    }
  }
  flushBucket()
  return pickRoundRobin(buckets, MAX_POINTS_PER_CARD)
}

function extractFirstParagraph(lines) {
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('#')) return ''
    if (line.startsWith('![') || line.startsWith('>') || line.startsWith('- ') || line.startsWith('|')) continue
    if (/^(?:适用平台|发布日期|日期|Date)[：:]/i.test(line)) continue
    return stripInlineMarkdown(line)
  }
  return ''
}

export function parseReleaseNote(version, raw, tagDate = '') {
  const lines = String(raw).split(/\r?\n/)
  const bodyDate = raw.match(/(?:发布日期|日期|Date)[：:]\s*(\d{4}-\d{2}-\d{2})/i)?.[1]
    ?? raw.match(/^#\s+[^\n]*?(\d{4}-\d{2}-\d{2})/m)?.[1]
    ?? ''
  const date = bodyDate || tagDate || ''

  const h1Index = lines.findIndex((line) => /^#\s+/.test(line.trim()))
  const h1Raw = h1Index >= 0 ? lines[h1Index].replace(/^#\s+/, '').trim() : version
  const afterH1 = h1Index >= 0 ? lines.slice(h1Index + 1) : lines

  const zhTitleFromH1 = stripInlineMarkdown(
    h1Raw
      .replace(/^(?:Nomi\s+)?v\d+\.\d+\.\d+\s*(?:[—–-]\s*)?/i, '')
      .replace(/[（(]\d{4}-\d{2}-\d{2}[）)]\s*$/, ''),
  )
  const zhIntro = extractFirstParagraph(afterH1)
  const zhTitle = zhTitleFromH1 || conciseSentence(zhIntro, 'zh-CN') || version

  // 截取中文段（到 ## What changed 之前）
  const enHeadingIdx = lines.findIndex((line) => /^##\s+(?:What changed|Highlights)\b/i.test(line.trim()))
  const zhLines = enHeadingIdx >= 0 ? lines.slice(Math.max(0, h1Index + 1), enHeadingIdx) : afterH1
  const zhPoints = extractPointsFromBlock(zhLines, 'zh-CN', SKIP_ZH_SECTIONS)
  if (zhPoints.length === 0 && zhIntro) {
    zhPoints.push({ head: '', body: conciseSentence(zhIntro, 'zh-CN') })
  }

  const zhCover = firstImage(zhLines)

  let en = null
  if (enHeadingIdx >= 0) {
    const headingLine = lines[enHeadingIdx].trim()
    const isHighlights = /^##\s+Highlights\b/i.test(headingLine)
    let endIdx = lines.length
    for (let i = enHeadingIdx + 1; i < lines.length; i += 1) {
      if (/^##\s+/.test(lines[i].trim())) {
        endIdx = i
        break
      }
    }
    const enSectionLines = lines.slice(enHeadingIdx + 1, endIdx)
    const enTitle = isHighlights
      ? conciseSentence(zhIntro, 'en') || `Nomi ${version}`
      : conciseSentence(extractFirstParagraph(enSectionLines), 'en') || `Nomi ${version}`
    const enPoints = extractPointsFromBlock(enSectionLines, 'en', /^$/)
    if (enPoints.length > 0 || enTitle) {
      en = { title: enTitle, points: enPoints, cover: firstImage(enSectionLines) }
    }
  }

  return {
    version,
    anchorId: `release-${version.replaceAll('.', '-')}`,
    date,
    zh: { title: zhTitle, points: zhPoints, cover: zhCover },
    en,
    hasEnglish: Boolean(en),
  }
}

export function loadReleaseEntries({ notesDir = DEFAULT_NOTES_DIR, tagDates = readCommittedReleaseDates(), releasedVersion = shared.version } = {}) {
  const files = fs.readdirSync(notesDir)
    .filter((name) => OFFICIAL_RELEASE_FILE.test(name))
    .map((name) => name.replace(/\.md$/, ''))
    .filter((version) => isReleasedForSite(version, releasedVersion))
    .sort(compareSemverDesc)
  return files.map((version, index) => {
    const manifest = releaseManifest(version, notesDir)
    if (manifest) return { ...changelogEntry(manifest), date: tagDates.get(version) ?? '', latest: index === 0 }
    const raw = fs.readFileSync(path.join(notesDir, `${version}.md`), 'utf8')
    return {
      ...parseReleaseNote(version, raw, tagDates.get(version) ?? ''),
      latest: index === 0,
    }
  })
}

const zhCN = {
  path: '/changelog',
  meta: {
    title: '更新日志：Nomi 每一版改了什么｜Nomi',
    description: '按版本倒序查看 Nomi 桌面端全部正式版本的更新说明：改了哪里、为什么改、老用户升级后哪里不一样，每版均附完整说明与 GitHub 发布页链接。',
    imageAlt: 'Nomi 更新日志',
  },
  crumbHome: '首页',
  crumbSelf: '更新日志',
  title: '每一版改了什么',
  lede: '写给创作者看的说明：改了哪里、为什么改、老用户升级后哪里不一样。装好 Nomi 后，有新版会在应用里提示。',
  indexAria: '版本导航',
  earlierJump: (count) => `更早 ${count} 个版本 →`,
  latestBadge: '最新',
  moreImprovements: (count) => `另外 ${count} 处改进`,
  fullNotes: '看这一版完整说明 →',
  githubRelease: 'GitHub 发布页 ↗',
  earlierTitle: (count) => `更早 ${count} 个版本`,
  archiveNotesLink: '完整说明 →',
  archiveReleaseLink: 'GitHub ↗',
}

const english = {
  path: '/en/changelog',
  meta: {
    title: 'Changelog: What Changed in Every Nomi Release | Nomi',
    description: 'Browse Nomi desktop releases in reverse chronological order with creator-focused summaries, upgrade notes, and direct links to full release notes on GitHub.',
    imageAlt: 'Nomi Changelog',
  },
  crumbHome: 'Home',
  crumbSelf: 'Changelog',
  title: 'What changed in every release',
  lede: 'Release notes written for creators: what changed, why it changed, and what to expect when upgrading. Once installed, Nomi notifies you in-app when a new build arrives.',
  indexAria: 'Release index',
  earlierJump: (count) => `${count} earlier releases →`,
  latestBadge: 'Latest',
  moreImprovements: (count) => count === 1 ? '1 more improvement' : `${count} more improvements`,
  fullNotes: 'Read full notes →',
  githubRelease: 'GitHub release ↗',
  earlierTitle: (count) => `${count} earlier releases`,
  chineseOnlyBadge: 'Chinese notes only',
  archiveNotesLink: 'Notes (ZH) →',
  archiveReleaseLink: 'GitHub release ↗',
}

const byLocale = { 'zh-CN': zhCN, en: english }

function renderMedia(media) {
  if (media.kind === 'video') {
    return `<video class="cl-shot" controls preload="none" playsinline${media.poster ? ` poster="${escapeAttr(sitePath(media.poster))}"` : ''} src="${escapeAttr(sitePath(media.src))}" aria-label="${escapeAttr(media.alt)}"></video>`
  }
  const { width, height } = imageDimensions(path.join(REPO_ROOT, mediaSource(sitePath(media.src))))
  return `<img class="cl-shot" loading="lazy" src="${escapeAttr(sitePath(media.src))}" alt="${escapeAttr(media.alt)}" width="${width}" height="${height}" />`
}

/** 清单版本：封面片 + 配图；旧版本：正文里的第一张截图；都没有就不放。 */
const cardMedia = (data) => [data.hero?.media, ...(data.highlights ?? []).map((item) => item.media), data.cover].filter(Boolean)

/** 发版素材在仓里的真源（构建时照这个位置拷进 marketing/）。 */
const mediaSource = (target) => `docs/release-notes/${target.slice(SITE_ASSET_PREFIX.length)}`

function renderCardMedia(data) {
  const [first, ...rest] = cardMedia(data)
  if (!first) return ''
  const row = rest.length ? `<div class="cl-shots">${rest.map(renderMedia).join('')}</div>` : ''
  return `<div class="stack" data-board="changelog.media">${renderMedia(first)}${row}</div>`
}

/** 本页要用到的发版素材：[{ relativePath（marketing/ 下）, source（仓里真源） }]，构建脚本照这张表拷。 */
export function changelogMediaFiles(entries = loadReleaseEntries()) {
  const files = new Map()
  for (const entry of entries) {
    for (const data of [entry.zh, entry.en]) {
      if (!data) continue
      for (const media of cardMedia(data)) {
        for (const url of [media.src, media.poster]) {
          const target = sitePath(url)
          if (target) files.set(`marketing${target}`, mediaSource(target))
        }
      }
    }
  }
  return [...files].map(([relativePath, source]) => ({ relativePath, source }))
}

function renderImprovements(improvements, page) {
  if (!improvements?.length) return ''
  // 旧卡是条目列表，亮点清单按主题分组。只数条目，保留每组的小标题。
  const groups = improvements.every((item) => typeof item === 'string') ? [{ items: improvements }] : improvements
  const count = groups.reduce((total, group) => total + group.items.length, 0)
  const content = groups.map(({ heading, items }) => {
    const label = heading ? `<strong>${escapeText(heading)}</strong>` : ''
    return `${label}<ul class="bullets">${items.map((item) => `<li>${escapeText(item)}</li>`).join('')}</ul>`
  }).join('')
  return `<details class="fold"><summary>${escapeText(page.moreImprovements(count))}</summary><div class="fold-body">${content}</div></details>`
}

function renderReleaseCard(entry, locale, page, repositoryUrl) {
  const data = locale === 'zh-CN' ? entry.zh : entry.en
  const notesUrl = `${repositoryUrl}/blob/main/docs/release-notes/${entry.version}.md`
  const tagUrl = `${repositoryUrl}/releases/tag/${entry.version}`
  const sep = locale === 'zh-CN' ? '：' : ': '
  const pointsHtml = data.points
    .map((point) => (point.head
      ? `<li><strong>${escapeText(point.head)}</strong>${point.body ? `${sep}${escapeText(point.body)}` : ''}</li>`
      : `<li>${escapeText(point.body)}</li>`))
    .join('')
  const meta = [
    `<h2>${escapeText(entry.version)}</h2>`,
    entry.date && `<time datetime="${escapeAttr(entry.date)}">${escapeText(entry.date)}</time>`,
    entry.latest && `<span class="chip" data-board="changelog.latest-badge">${escapeText(page.latestBadge)}</span>`,
  ].filter(Boolean).join('\n    ')
  const content = [
    `<h3>${escapeText(data.title)}</h3>`,
    renderCardMedia(data),
    pointsHtml && `<ul class="bullets">${pointsHtml}</ul>`,
    renderImprovements(data.improvements, page),
  ].filter(Boolean).join('\n    ')
  return `<article class="block cl-release" id="${escapeAttr(entry.anchorId)}"${entry.latest ? ' data-board="changelog.latest-card"' : ''}>
  <div class="wrap reading">
    <div class="cl-meta">
    ${meta}
    </div>
    <div class="stack">
    ${content}
      <div class="actions" data-board="changelog.card-links">
        <a class="text-link" href="${escapeAttr(notesUrl)}" ${externalAttrs}>${escapeText(page.fullNotes)}</a>
        <a class="text-link" href="${escapeAttr(tagUrl)}" ${externalAttrs}>${escapeText(page.githubRelease)}</a>
      </div>
    </div>
  </div>
</article>`
}

function renderEarlierList(entries, locale, page, repositoryUrl) {
  if (entries.length === 0) return ''
  const rows = entries.map((entry) => {
    const notesUrl = `${repositoryUrl}/blob/main/docs/release-notes/${entry.version}.md`
    const tagUrl = `${repositoryUrl}/releases/tag/${entry.version}`
    const summary = locale === 'zh-CN'
      ? `<span>${escapeText(entry.zh.title)}</span>`
      : `<span>${escapeText(page.chineseOnlyBadge)}</span>`
    return `<li id="${escapeAttr(entry.anchorId)}">
        <span class="cl-ver">${escapeText(entry.version)}</span>
        ${entry.date ? `<time datetime="${escapeAttr(entry.date)}">${escapeText(entry.date)}</time>` : ''}
        ${summary}
        <span class="actions">
          <a class="text-link" href="${escapeAttr(notesUrl)}" ${externalAttrs}>${escapeText(page.archiveNotesLink)}</a>
          <a class="text-link" href="${escapeAttr(tagUrl)}" ${externalAttrs}>${escapeText(page.archiveReleaseLink)}</a>
        </span>
      </li>`
  }).join('')
  return `<section class="block" id="earlier-releases" aria-labelledby="earlier-releases-title" data-board="changelog.earlier-archive">
  <div class="wrap reading">
    <h2 id="earlier-releases-title">${escapeText(page.earlierTitle(entries.length))}</h2>
    <ol class="cl-archive">${rows}</ol>
  </div>
</section>`
}

export function renderChangelogPage(locale, runtimeFacts, { entries = loadReleaseEntries() } = {}) {
  const content = contentByLocale[locale]
  const page = byLocale[locale]
  if (!page) throw new Error(`Unknown changelog locale: ${locale}`)
  const featured = locale === 'zh-CN'
    ? entries.slice(0, FEATURED_ZH_COUNT)
    : entries.filter((entry) => entry.hasEnglish)
  const featuredSet = new Set(featured.map((entry) => entry.version))
  const earlier = entries.filter((entry) => !featuredSet.has(entry.version))
  const crumbs = [
    { name: page.crumbHome, path: '/' },
    { name: page.crumbSelf, path: '/changelog' },
  ]
  const indexLinks = [
    ...featured.map((entry) => ({ id: entry.anchorId, label: entry.version })),
    ...(earlier.length ? [{ id: 'earlier-releases', label: page.earlierJump(earlier.length) }] : []),
  ]
  const cardsHtml = featured.map((entry) => renderReleaseCard(entry, locale, page, runtimeFacts.repositoryUrl)).join('\n')
  const archiveHtml = renderEarlierList(earlier, locale, page, runtimeFacts.repositoryUrl)
  const main = `<section class="page-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <h1 data-board="changelog.hero">${escapeText(page.title)}</h1>
    <p class="lede">${escapeText(page.lede)}</p>
  </div>
</section>
<div class="jump-bar" data-board="changelog.version-index"><div class="wrap">${renderJump(indexLinks, page.indexAria)}</div></div>
<div data-board="changelog.cards">
${cardsHtml}
${archiveHtml}
</div>
${renderDownloadBand(locale)}`
  const metadata = buildMetadata(locale, {
    path: page.path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: page.meta,
    alternates: { 'zh-CN': zhCN.path, en: english.path },
    breadcrumbs: crumbs.map((c) => ({ name: c.name, path: localizedPath(locale, c.path) })),
  }, runtimeFacts)
  return renderDocument({
    locale,
    pageKey: 'changelog',
    runtimeFacts,
    metadata,
    css: libraryCss() + changelogCss,
    main,
    extraScripts: [changelogScript],
    alternateHref: byLocale[otherLocale(locale)].path,
  })
}

// 版本条跟着滚动走：视口上三分之一以上、最靠下的那张卡就是「正在看的版本」。
const changelogScript = `(() => {
  const links = [...document.querySelectorAll('.jump a')]
  const cards = links.map((link) => document.getElementById(link.hash.slice(1)))
  const mark = () => {
    let current = 0
    cards.forEach((card, index) => { if (card && card.getBoundingClientRect().top <= innerHeight / 3) current = index })
    links.forEach((link, index) => link.classList.toggle('is-active', index === current))
  }
  addEventListener('scroll', mark, { passive: true })
  addEventListener('hashchange', mark)
  mark()
})()`

const changelogCss = `
.cl-meta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
.cl-meta time { flex-basis: 100%; }
.cl-meta :is(time, .chip), .cl-archive { font: var(--type-caption); color: var(--fg-secondary); }
.cl-meta .chip { color: var(--accent); }
.cl-shot { width: 100%; height: auto; border: 1px solid var(--border-subtle); border-radius: var(--radius-card); background: var(--bg-surface); }
.cl-shots { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
.cl-release .bullets strong { color: var(--fg-primary); }
.cl-archive { list-style: none; padding: 0; }
.cl-archive li { display: grid; grid-template-columns: calc(var(--space-7) * 0.75) var(--space-7) minmax(0, 1fr) auto; align-items: baseline; gap: var(--space-1) var(--space-3); padding-block: var(--space-3); border-bottom: 1px solid var(--border-subtle); }
.cl-archive li:first-child { padding-top: 0; }
.cl-archive .cl-ver { color: var(--fg-primary); font: var(--type-caption-strong); }
@media (max-width: 760px) {
  .cl-archive li { grid-template-columns: calc(var(--space-7) * 0.75) minmax(0, 1fr); }
  .cl-archive li > :nth-child(n + 3) { grid-column: 1 / -1; }
  .cl-shots { grid-template-columns: minmax(0, 1fr); }
}
`

export function changelogPages() {
  return [{
    render: renderChangelogPage,
    output: {
      'zh-CN': 'marketing/changelog.html',
      en: 'marketing/en/changelog.html',
    },
  }]
}
