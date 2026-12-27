// 官网「有哪些页面」的唯一 owner。build-marketing-site.mjs（生成 HTML）与
// build-marketing-sitemap.mjs（生成 sitemap 和 SEO 巡检的页面清单）都读这里，不再各养一份。
// 之前手写的 scripts/marketing/site-manifest.mjs 只列了 5 个页面（首页/快速上手/手册），
// 模型库、提示词库、技能库这些后来加的页面从没进过它——这道口子现在补上（方案 §6）。
import { alternativesPages } from './alternatives-page.mjs'
import { calculatorPages } from './calculator-page.mjs'
import { changelogPages } from './changelog-page.mjs'
import { docsPages } from './docs-site.mjs'
import { faqPages } from './faq-page.mjs'
import { featurePages } from './features.mjs'
import { metaContent, titleOf } from './html-scan.mjs'
import { modelPages } from './library/models-pages.mjs'
import { promptPages } from './library/prompts-pages.mjs'
import { skillPages } from './library/skills-pages.mjs'
import { alternateLinks } from './metadata.mjs'
import { contentHash, nextPageDates } from './page-dates.mjs'
import { pricingPages } from './pricing-page.mjs'
import { watchPages } from './watch-pages.mjs'
import { baseRoute, localizedRoutes, outputPathFromRoute, routeFromOutputPath } from './routes.mjs'
import { renderHomepage, renderQuickstart } from './template.mjs'

/**
 * 官网全部页面：每项 `{ render(locale, runtimeFacts), output: { 'zh-CN': path, en: path } }`。
 * `prebuilt: true` 的条目（教程站）内容不是本生成器渲染的：只参与 sitemap 与孤儿清理，生成器不重写它。
 * `output` 已经是相对仓库根的落盘路径（如 `marketing/models/kling-3-0.html`）——
 * 干净地址（sitemap、hreflang、内链用的那种）从这个路径机械推出（routes.mjs），不需要另外声明一遍。
 */
export function sitePages(siteData) {
  return [
    { render: renderHomepage, output: { 'zh-CN': 'marketing/index.html', en: 'marketing/en/index.html' } },
    { render: renderQuickstart, output: { 'zh-CN': 'marketing/quickstart.html', en: 'marketing/en/quickstart.html' } },
    ...pricingPages(),
    ...calculatorPages(),
    ...changelogPages(),
    ...faqPages(),
    ...alternativesPages(siteData),
    ...featurePages(),
    ...watchPages(),
    ...modelPages(siteData),
    ...promptPages(siteData),
    ...skillPages(siteData),
    // 教程站（Astro Starlight）：内容由 build-marketing-docs.mjs 落盘，这里只把它们并进清单（见 docs-site.mjs）。
    ...docsPages(),
  ].map((page) => {
    const { ja } = localizedRoutes(routeFromOutputPath(page.output['zh-CN']))
    if (!ja || page.prebuilt) return page
    return { ...page, output: { ...page.output, ja: outputPathFromRoute(ja) } }
  })
}

/**
 * 每个 {page, locale} 渲染一次：写 HTML 文件、算 sitemap 哈希，两边都从这一份结果出。
 * `alternates` 是这一页各语言版本的地址（`{ 'zh-CN': '/models', en: '/en/models' }`），从各语言的落盘路径推出。
 */
export function renderSiteOutputs(siteData, runtimeFacts, localeList) {
  const pages = sitePages(siteData)
  // 路由表：全部页面的干净地址。依赖「某页是否存在」的内容（比如对比页的「在线试玩」只在 /try 上线后才出现）读它，不手写开关。
  const routes = new Set(pages.flatMap(({ output }) => Object.values(output).map(routeFromOutputPath)))
  return pages.flatMap(({ render, output, prebuilt = false }) => {
    const languages = localeList ?? Object.keys(output)
    const alternates = Object.fromEntries(languages.map((locale) => {
      if (!output[locale]) throw new Error(`No output path for locale: ${locale}`)
      return [locale, routeFromOutputPath(output[locale])]
    }))
    return languages.map((locale) => ({ relativePath: output[locale], route: alternates[locale], locale, alternates, prebuilt, contents: render(locale, runtimeFacts, { routes }) }))
  })
}

const SECOND_TIER_ROUTES = new Set(['/quickstart', '/pricing', '/tools/ai-video-cost-calculator', '/changelog', '/faq'])
const LIBRARY_INDEX_ROUTES = new Set(['/docs', '/features', '/models', '/models/compare', '/prompts', '/skills'])

/** sitemap 的 changefreq/priority：首页最高，库首页/上手次之，其余详情页最低——按路由形状分档，不逐页手写。 */
export function classifyRoute(path) {
  const route = baseRoute(path)
  if (route === '/') return { changefreq: 'weekly', priority: '1.0' }
  if (SECOND_TIER_ROUTES.has(route)) return { changefreq: 'weekly', priority: '0.9' }
  if (LIBRARY_INDEX_ROUTES.has(route)) return { changefreq: 'weekly', priority: '0.8' }
  return { changefreq: 'monthly', priority: '0.6' }
}

/**
 * 一页自己的内容：标题、描述、正文（<main>，去掉里面的脚本和样式）。lastmod 只看这三样。
 * 样式、顶栏、页脚、下载弹窗、JSON-LD 里的版本号是全站共用的：改一处，两百多页的字一个没动，日期不该跟着刷成当天。
 * 只列「算什么」，不列「抹掉什么」：以后共用的部分再加东西，也不会又把全站日期带跑。
 * 快速上手页正文里的「最新版本」照算：那是读者看得见的变化。
 */
export function ownContentOf(html) {
  const main = html.match(/<main\b[^>]*>([\s\S]*)<\/main>/)?.[1]
  if (main === undefined) throw new Error(`页面没有 <main>，算不出它自己的内容：${titleOf(html)}`)
  return JSON.stringify([titleOf(html), metaContent(html, 'name', 'description'), main.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '')])
}

/**
 * sitemap（与 SEO 巡检）要用的每页信息：全部真实路由 + 哈希驱动的 lastmod + changefreq/priority。
 * 纯函数（除了 render 本身）：同样的 siteData/runtimeFacts/previousDates/today 永远算出同样的结果，
 * 所以 build-marketing-sitemap.mjs 的 --check 能直接拿它跟磁盘上的文件比对，不用另外维护一套核对逻辑。
 */
export function computeSitemapEntries({ siteData, runtimeFacts, previousDates, today }) {
  const outputs = renderSiteOutputs(siteData, runtimeFacts)
  const hashByRoute = {}
  for (const item of outputs) hashByRoute[item.route] = contentHash(ownContentOf(item.contents))
  const dates = nextPageDates(previousDates, hashByRoute, today)
  const alternatesByRoute = new Map(outputs.map((item) => [item.route, item.alternates]))
  const routes = [...alternatesByRoute.keys()].sort()
  const entries = routes.map((routePath) => ({
    path: routePath,
    updatedAt: dates[routePath].date,
    ...classifyRoute(routePath),
    alternates: alternateLinks(alternatesByRoute.get(routePath)),
  }))
  return { dates, entries }
}
