// 扫描生成出来的官网 HTML（marketing/**/*.html）的小工具：列文件、取 <head> 里的标签、取站内引用。
// 生成的 HTML 是我们自己输出的（属性一律双引号、文字已转义），所以小正则就够，不引入 DOM 解析库。
// 页面生成器的「多余页面清理」与全部 check-site-* 门岗共用这一份，不各写一遍怎么读 HTML。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** `--root <dir>` 把门岗指向另一份官网副本（证明门岗会红时用），默认是仓库根。 */
export function rootFromArgs(argv = process.argv) {
  const index = argv.indexOf('--root')
  return index >= 0 && argv[index + 1] ? path.resolve(argv[index + 1]) : repoRoot
}

/** marketing/ 下全部页面 HTML（不含 assets/），路径相对根、统一斜杠、排好序。 */
export function listHtmlFiles(root = repoRoot) {
  const base = path.join(root, 'marketing')
  return fs.readdirSync(base, { recursive: true })
    .map((entry) => String(entry).replaceAll('\\', '/'))
    .filter((entry) => entry.endsWith('.html') && !entry.startsWith('assets/'))
    .map((entry) => `marketing/${entry}`)
    .sort()
}

// 不进搜索的页（noindex）：Wrangler 的错误页、技能附属资料小页（中英日共用）、公开合集里一条一页的（原文早就公开）、Nomi Publisher 的条款两页。
// 都不占公开索引路由，不参与双语配对、SEO 和退役重定向检查。
export const NOT_FOUND_PAGES = [
  { locale: 'zh-CN', relativePath: 'marketing/404.html' },
  { locale: 'en', relativePath: 'marketing/en/404.html' },
  { locale: 'ja', relativePath: 'marketing/ja/404.html' },
]
/** Nomi Publisher 的条款两页是原样发布的定稿，自带样式，不归官网的版面、字体两把尺子管。 */
export const isStandalonePage = (file) => /^marketing\/publisher\//.test(file)
export const isUnlistedPage = (file) => isStandalonePage(file) || /^marketing\/(?:skills\/[^/]+\/files|(?:en\/)?prompts\/collections\/[^/]+)\//.test(file)
export const listIndexableHtmlFiles = (root = repoRoot) => listHtmlFiles(root).filter((file) => !NOT_FOUND_PAGES.some(({ relativePath }) => relativePath === file) && !isUnlistedPage(file))

/** 只管在哪儿断行的记号（typeset.mjs 写的 <wbr>、不断行空格、连字符，和一小截不断开的 span.turn）去掉，还原成读者念到的字。
 *  找「页面上有没有这句话」之前都先过这一步：不然一句禁用的话夹个 <wbr> 就查不出来。 */
export const withoutBreakMarks = (html) => html.replace(/<wbr>|\u2060/g, '').replaceAll('\u00a0', ' ').replace(/<span class="turn">([^<]*)<\/span>/g, '$1')

export const readRelative = (root, relativePath) => {
  const text = fs.readFileSync(path.join(root, relativePath), 'utf8')
  return relativePath.endsWith('.html') ? withoutBreakMarks(text) : text
}

/** 是不是一个真实存在的文件（目录不算：`marketing/models` 是目录，`/models` 要落到 models.html）。 */
export function isFile(root, relativePath) {
  try {
    return fs.statSync(path.join(root, relativePath)).isFile()
  } catch {
    return false
  }
}

export function decodeEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(Number(decimal)))
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
}

export function parseAttributes(tag) {
  const attributes = {}
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) attributes[match[1].toLowerCase()] = decodeEntities(match[2])
  return attributes
}

/** 某种标签的全部属性表（按出现顺序）。 */
export function tagAttributes(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((match) => parseAttributes(match[0]))
}

export const metaContent = (html, key, value) => tagAttributes(html, 'meta').find((attributes) => attributes[key] === value)?.content ?? null
export const linkTags = (html, rel) => tagAttributes(html, 'link').filter((attributes) => attributes.rel === rel)
export const canonicalOf = (html) => linkTags(html, 'canonical')[0]?.href ?? null
export const alternatesOf = (html) => linkTags(html, 'alternate').filter((attributes) => attributes.hreflang).map((attributes) => ({ lang: attributes.hreflang, href: attributes.href }))
export const htmlLangOf = (html) => /<html\b[^>]*\blang="([^"]*)"/i.exec(html)?.[1] ?? null
export const titleOf = (html) => {
  const match = /<title>([\s\S]*?)<\/title>/i.exec(html)
  return match ? decodeEntities(match[1]).trim() : null
}

/** 第一个 <h1> 里读者看得见的字。 */
export function h1TextOf(html) {
  const match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)
  return match ? decodeEntities(withoutBreakMarks(match[1]).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : null
}

/** 每页 <script type="application/ld+json"> 里的原文（还没解析）。 */
export function jsonLdBlocks(html) {
  return [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1])
}

/** 页面上读者看得见的文字：去掉脚本、样式和标签，解开转义。 */
export function visibleText(html) {
  const bodyOnly = withoutBreakMarks(html).replace(/<head>[\s\S]*?<\/head>/i, ' ')
  return decodeEntities(
    bodyOnly
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ').trim()
}

/** 读者读到的、由我们写的文字：`visibleText` 再去掉原样展示的块（<pre>、<code>：提示词原文、技能里的代码片段）。 */
export function proseText(html) {
  return visibleText(html.replace(/<(pre|code)\b[\s\S]*?<\/\1>/gi, ' '))
}

const SITE_ORIGIN = 'https://nomiaqm.com'
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i

function safeDecodePath(pathname) {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return pathname
  }
}

/**
 * 页面里指向站内的引用：<a>/<link> 的 href，<img>/<video>/<source>/<script>/<iframe> 的 src，<video> 的 poster。
 * 既收以 / 开头的站内路径，也按所在页面路由（pageRoute）把相对地址（如 references/foo.md、../bar）算成完整站内路径。
 * 站外链接、协议相对链接（//）、mailto:/javascript:/data: 与纯页内锚点（#）跳过。
 */
export function internalReferences(html, pageRoute = '/') {
  const references = []
  const baseUrl = `${SITE_ORIGIN}${pageRoute.startsWith('/') ? pageRoute : `/${pageRoute}`}`
  for (const match of html.matchAll(/<(a|link|img|video|source|script|iframe)\b[^>]*>/gi)) {
    const tag = match[1].toLowerCase()
    const attributes = parseAttributes(match[0])
    for (const attribute of ['href', 'src', 'poster']) {
      const raw = attributes[attribute]
      if (typeof raw !== 'string') continue
      const value = raw.trim()
      if (!value || value.startsWith('#') || value.startsWith('//')) continue
      if (SCHEME_RE.test(value)) {
        if (tag !== 'a' || !/^https?:\/\//i.test(value)) continue
        let parsed
        try {
          parsed = new URL(value)
        } catch {
          continue
        }
        if (parsed.origin !== SITE_ORIGIN) continue
        references.push({
          tag,
          attribute,
          value,
          pathname: safeDecodePath(parsed.pathname),
          hash: parsed.hash ? safeDecodePath(parsed.hash.slice(1)) : '',
        })
        continue
      }
      let resolved
      try {
        resolved = new URL(value, baseUrl)
      } catch {
        continue
      }
      if (resolved.origin !== SITE_ORIGIN) continue
      references.push({
        tag,
        attribute,
        value,
        pathname: safeDecodePath(resolved.pathname),
        hash: resolved.hash ? safeDecodePath(resolved.hash.slice(1)) : '',
      })
    }
  }
  return references
}

/** `/en/quickstart?x=1#routes` → `{ pathname: '/en/quickstart', hash: 'routes' }`。 */
export function splitReference(value) {
  const hashIndex = value.indexOf('#')
  const hash = hashIndex >= 0 ? value.slice(hashIndex + 1) : ''
  const beforeHash = hashIndex >= 0 ? value.slice(0, hashIndex) : value
  const queryIndex = beforeHash.indexOf('?')
  return { pathname: queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash, hash }
}

export const elementIds = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]))
