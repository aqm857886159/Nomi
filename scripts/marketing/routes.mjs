import { baseRoute } from './seo-limits.mjs'

// 官网「地址 ↔ 落盘文件」的唯一换算。页面生成器（pages.mjs）、站内链接门岗、中英对应门岗都读这一份，
// 不各写一遍「干净地址是什么、对应哪个文件」（2026-09-03 的干净地址漂移就是这样出来的）。
//
// 规则与 Cloudflare Pages 的干净地址一致：`/models/kling-3-0` ←→ `marketing/models/kling-3-0.html`；
// 首页 `/` ←→ `marketing/index.html`，英文首页 `/en/` ←→ `marketing/en/index.html`。

/** `marketing/models/kling-3-0.html` → `/models/kling-3-0`；`marketing/en/index.html` → `/en/`。 */
export function routeFromOutputPath(relativePath) {
  const stripped = relativePath.replace(/^marketing\//, '')
  if (stripped === 'index.html' || stripped.endsWith('/index.html')) {
    return `/${stripped.slice(0, -'index.html'.length)}`
  }
  return `/${stripped.replace(/\.html$/, '')}`
}

/** `/models/kling-3-0` → `marketing/models/kling-3-0.html`；`/` → `marketing/index.html`；`/en/` → `marketing/en/index.html`。 */
export function outputPathFromRoute(route) {
  if (route.endsWith('/')) return `marketing${route}index.html`
  return `marketing${route}.html`
}

/**
 * 一个站内路径（已去掉 ?query 和 #hash，以 / 开头）可能对应哪几个落盘文件，按静态托管的解析顺序。
 * 带扩展名的（/assets/x.svg）就是文件本身；干净地址（/models）对应 .html；以 / 结尾的是目录首页。
 */
export function fileCandidatesForPath(pathname) {
  const trimmed = pathname.replace(/^\//, '')
  if (trimmed === '' || trimmed.endsWith('/')) return [`marketing/${trimmed}index.html`]
  return [`marketing/${trimmed}`, `marketing/${trimmed}.html`, `marketing/${trimmed}/index.html`]
}

/** 官网的规范地址里，只有首页和 Publisher 条款两页带结尾斜杠（地址已交给 TikTok）；其余都不带，也不带 .html。 */
export const TRAILING_SLASH_ROUTES = new Set(['/', '/en/', '/ja/', '/publisher/privacy/', '/publisher/terms/'])

/** 同一页另一种语言的落盘路径：中文 `marketing/models.html` ←→ 英文 `marketing/en/models.html`（首页是 index.html）。 */
export function counterpartOutputPath(relativePath) {
  return relativePath.startsWith('marketing/en/')
    ? `marketing/${relativePath.slice('marketing/en/'.length)}`
    : `marketing/en/${relativePath.slice('marketing/'.length)}`
}

// 日文覆盖已翻译的整页及全部技能库页面。页面清单、站内导航、语言切换和 SEO 都从这里取同一组地址。
const japaneseRoutes = new Set(['/', '/features', '/pricing', '/models', '/quickstart', '/faq', '/docs', '/skills'])
export { baseRoute }
export const localeOfOutput = (file) => file.match(/^marketing\/(en|ja)\//)?.[1] ?? 'zh-CN'

export function hasJapaneseRoute(base) {
  return japaneseRoutes.has(base) || base.startsWith('/skills/')
}

export function localizedRoutes(route) {
  const base = baseRoute(route)
  return { 'zh-CN': base, en: '/en' + base, ...(hasJapaneseRoute(base) ? { ja: '/ja' + base } : {}) }
}

// 尚未翻译的详情页链接到英文原文，保留锚点。调用方在日文链接旁标明「英語」。
export function localizedPath(locale, pathname) {
  const [path] = pathname.split(/[?#]/)
  const routes = localizedRoutes(path)
  const target = locale === 'ja' && !routes.ja ? routes.en : routes[locale]
  if (!target) throw new Error('Unknown marketing locale: ' + locale)
  return target + pathname.slice(path.length)
}

/** 顶栏：八个站内去处（教程站顶栏也读这一份）。GitHub 是站外链接，单独排在最后，不进这张表。`pageKey` 决定哪一项高亮。 */
export const NAV_ITEMS = [
  { key: 'features', path: '/features' },
  { key: 'models', path: '/models' },
  { key: 'prompts', path: '/prompts' },
  { key: 'skills', path: '/skills' },
  { key: 'watch', path: '/watch' },
  { key: 'docs', path: '/docs' },
  { key: 'pricing', path: '/pricing' },
  { key: 'quickstart', path: '/quickstart' },
]
