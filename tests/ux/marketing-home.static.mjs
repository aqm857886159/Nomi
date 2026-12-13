import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { findPriceMentions, pageText, priceBlockProblems } from '../../scripts/check-site-pricing.mjs'
import { tagAttributes } from '../../scripts/marketing/html-scan.mjs'
import { contentByLocale, shared } from '../../scripts/marketing/content.mjs'
import { PRICE_NOTES } from '../../scripts/marketing/prices.mjs'
import { serifSubset } from '../../scripts/marketing/shell.mjs'

// 官网首页 + 快速上手 + README 的静态合同。
// 2026-12-07 换成 A 稿「片场暗房」（D-1207-site-style-a，设计卡 docs/plan/2026-12-07-site-style-a.md）：
// 首屏主句「不收订阅费的商业级 AI 视频画布」→ 宣传片位 → 01 价格（官方价 → APIMart 价对照表）→ 02 是你的 → 03 好用 → 下载 → 社区。
// 旧口号（模型按原价 / Models at their real price / no markup / 0 抽成）删掉，不许回来。
// 下载直链、macOS 安全放行、无 JS 兜底、语言偏好、SEO、二维码与 README 同图这些功能/安全断言沿用旧版，不许放松。

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8').replaceAll('<wbr>', '').replaceAll('\u00a0', ' ') // <wbr> 是词边界断点、NBSP 是「·」行里不让断的空格：都不是内容差异
const expect = (value, message) => {
  if (!value) throw new Error(`MARKETING HOME FAIL: ${message}`)
}
const expectBefore = (document, token, boundary, message) => {
  const tokenIndex = document.indexOf(token)
  const boundaryIndex = document.indexOf(boundary)
  expect(tokenIndex >= 0 && boundaryIndex >= 0 && tokenIndex < boundaryIndex, message)
}
// 当前用户群码只有一个家：scripts/marketing/content.mjs 的 shared.groupQr（文件名带过期日）；README 用同一天的 docs/media 副本。
// 群码每 7 天过期，所以右边一直挂维护者码兜底（2026-11-26 用户要求把群码重新挂上）。
const groupQrDate = shared.groupQr.match(/group-wechat-(\d{4}-\d{2}-\d{2})\.jpg$/)?.[1]
expect(groupQrDate, `shared.groupQr names its expiry date: ${shared.groupQr}`)
const siteGroupQr = `marketing/assets/group-wechat-${groupQrDate}.jpg`
const readmeGroupQr = `docs/media/nomi-canvas-group-wechat-${groupQrDate}.jpg`

/** README 的社区转化块：住在「社区」一节里，用户群码大图在前，维护者码在后兜底，不用会缩小的 Markdown 表格。 */
const expectCommunityConversion = (document, heading, nextHeading, language) => {
  const startIndex = document.indexOf(heading)
  const boundaryIndex = document.indexOf(nextHeading, startIndex + heading.length)
  expect(startIndex >= 0 && boundaryIndex > startIndex, `${language} community block is bounded`)
  const conversion = document.slice(startIndex, boundaryIndex)
  const groupImage = conversion.match(/<img src="docs\/media\/nomi-canvas-group-wechat-[0-9]{4}-[0-9]{2}-[0-9]{2}\.jpg"[^>]*>/)?.[0]
  expect(groupImage && /width="2\d{2}"/.test(groupImage), `${language} group QR remains prominent on mobile`)
  expect(groupImage.includes(readmeGroupQr), `${language} group QR is the current one (${readmeGroupQr})`)
  expectBefore(conversion, readmeGroupQr, 'docs/media/qingyang-wechat.jpg', `${language} puts the user-group QR before maintainer contact`)
  const maintainerImage = conversion.match(/<img src="docs\/media\/qingyang-wechat\.jpg"[^>]*>/)?.[0]
  expect(maintainerImage && /width="(?:180|2\d{2})"/.test(maintainerImage), `${language} maintainer QR stays as the expired-code fallback`)
  expect(!conversion.includes('|:---'), `${language} conversion avoids a shrinking Markdown table`)
  expect(conversion.includes('TZ857886159'), `${language} community block keeps the textual WeChat fallback`)
  expect(conversion.includes('github.com/aqm857886159/Nomi/discussions'), `${language} community block links GitHub Discussions`)
  expect(conversion.includes('github.com/aqm857886159/Nomi/issues'), `${language} community block links GitHub Issues`)
}

const zh = read('marketing/index.html')
const en = read('marketing/en/index.html')
const zhQuickstart = read('marketing/quickstart.html')
const enQuickstart = read('marketing/en/quickstart.html')
const sitemap = read('marketing/sitemap.xml')
const headers = read('marketing/_headers')
const readmeEn = read('README.md')
const readmeZh = read('README.zh-CN.md')
const readmeJa = read('README.ja.md')
const packageJson = JSON.parse(read('package.json'))
const releaseVersion = packageJson.version
// 官网写的最低 macOS 跟着 Electron 走（Electron docs/breaking-changes.md：38 起要 macOS 12，44 起要 13，已核到 46）。
// 升 Electron 越过核过的版本就红：先查它去没去掉 macOS 版本，再改这张表、官网的「macOS N+」和第 3 步的 macOS 12 叫法。
const MAC_FLOOR_BY_ELECTRON = [[44, 13], [38, 12]]
const ELECTRON_CHECKED_THROUGH = 46
const electronMajor = Number(/^\D*(\d+)/.exec(packageJson.devDependencies?.electron ?? packageJson.dependencies?.electron ?? '')?.[1])
expect(electronMajor <= ELECTRON_CHECKED_THROUGH, `Electron ${electronMajor} is past the checked range: re-check its breaking changes for a dropped macOS, then update MAC_FLOOR_BY_ELECTRON and ELECTRON_CHECKED_THROUGH`)
const macFloor = MAC_FLOOR_BY_ELECTRON.find(([major]) => electronMajor >= major)?.[1]
expect(macFloor, `Electron ${electronMajor} predates MAC_FLOOR_BY_ELECTRON`)
// README 仍链 0.22 的片子文件（README 归另一条线管），这个文件留着；官网首页改用宣传片位（片子到了才出播放键）。
const film = '/assets/video/nomi-0.22-film.mp4'
const files = [
  `marketing${film}`,
  'marketing/assets/promo-0.22/cover-zh-light.jpg',
  'marketing/assets/promo-0.22/cover-zh-dark.jpg',
  'marketing/assets/promo-0.22/cover-en-light.jpg',
  'marketing/assets/promo-0.22/cover-en-dark.jpg',
  'marketing/assets/promo-0.22/film-poster-zh.jpg',
  'marketing/assets/promo-0.22/film-poster-en.jpg',
  'marketing/assets/social-preview-zh.jpg',
  'marketing/assets/social-preview-en.jpg',
  siteGroupQr,
  readmeGroupQr,
  'marketing/assets/qingyang-wechat.jpg',
  'docs/media/qingyang-wechat.jpg',
  '.github/ISSUE_TEMPLATE/business_inquiry.yml',
  'marketing/quickstart.html',
  'marketing/en/quickstart.html',
  'marketing/_redirects',
]

expect(/<html lang="zh-CN">/.test(zh), 'Chinese lang is static')
expect(/<html lang="en">/.test(en), 'English lang is static')
expect(/<h1><span class="title-line">不收订阅费的<\/span><span class="title-line">商业级 AI 视频画布<\/span><\/h1>/.test(zh), 'Chinese headline is the approved one')
expect(/<h1><span class="title-line">Pro-grade AI video canvas\.<\/span><span class="title-line">No subscription\.<\/span><\/h1>/.test(en), 'English headline is the approved one')
const retiredSlogans = ['模型按原价', '按原价', '供应商原价', 'Models at their real price', 'at their real price', 'no markup', 'No markup', '0 抽成', '把 AI 视频的成本', 'Bring the cost of AI video', "provider’s price"]
for (const slogan of retiredSlogans) expect(!zh.includes(slogan) && !en.includes(slogan), `retired slogan stays gone: ${slogan}`)

for (const [locale, html] of [['zh-CN', zh], ['en', en]]) {
  // 字体：衬线标题字一条（text= 子集）+ 正文字一条，都不挡首屏，不开脚本的人由 <noscript> 拿到同一个地址。
  const fontStyles = (markup) => tagAttributes(markup, 'link').filter((link) =>
    link.rel === 'stylesheet' && link.href.startsWith('https://fonts.googleapis.com/css2?'))
  const noScripts = [...html.matchAll(/<noscript>(<link [^>]+>)<\/noscript>/g)].map((match) => match[1])
  const fallbacks = noScripts.flatMap(fontStyles)
  const styles = fontStyles(noScripts.reduce((markup, noScript) => markup.replace(noScript, ''), html))
  expect(styles.length === 2 && styles.every((style) => style.media === 'print' && style.onload?.includes("this.media='all'")), 'screen rendering can proceed while both font stylesheets load')
  expect(fallbacks.map((style) => style.href).join() === styles.map((style) => style.href).join() && fallbacks.every((style) => !style.media), 'no-JS visitors receive the same font stylesheets')
  const serif = styles.find((style) => style.href.includes('Noto+Serif+SC'))
  const subset = new URL(serif?.href ?? 'https://x.invalid/').searchParams.get('text') ?? ''
  expect([...serifSubset(html)].every((char) => subset.includes(char)), 'the serif subset covers every headline character on the page')

  for (const section of ['film', 'price', 'open', 'features', 'download', 'community']) {
    expect(html.includes(`id="${section}"`), `${section} section exists in both locales`)
  }
  expectBefore(html, 'id="film"', 'id="price"', 'film slot sits right under the hero')
  expectBefore(html, 'id="price"', 'id="open"', '01 price comes before 02 yours')
  expectBefore(html, 'id="open"', 'id="features"', '02 yours comes before 03 flow')
  expectBefore(html, 'id="features"', 'id="download"', 'the download band follows 03 flow')
  expect((html.match(/<h1[ >]/g) || []).length === 1, 'exactly one H1 per locale')
  expect(!html.includes('role="tab"'), 'retired cost/workflow tabs are gone')
  expect(html.includes('class="hero-actions"'), 'hero actions remain present')
  expect(html.includes('data-github-hero'), 'hero GitHub CTA is marked for verification')
  expect(html.includes('https://github.com/aqm857886159/Nomi'), 'hero GitHub CTA uses the canonical repository')
  expect(html.includes('target="_blank" rel="noreferrer"'), 'external links open safely')

  // 宣传片位：海报（结尾画面）一直在，预加载的就是它；片子文件进了仓库才出对应的循环底片 / 播放键，没进就只放海报、不报错。
  const posterSrc = `/assets/home-2026-12-07/poster-${locale === 'en' ? 'en' : 'zh'}.webp`
  expect(html.includes(`<link rel="preload" as="image" href="${posterSrc}" fetchpriority="high" />`), 'the head preloads the film-slot poster')
  expect(new RegExp(`<div class="film-frame" data-film-frame><img src="${posterSrc}" alt="[^"]+" width="1600" height="900" fetchpriority="high"`).test(html), 'the film slot shows the poster with its intrinsic size')
  const localFilm = shared.promoFilm[locale]
  const localLoop = shared.promoLoop[locale]
  const filmOnDisk = Boolean(localFilm) && fs.existsSync(path.join(root, 'marketing', localFilm))
  const loopOnDisk = Boolean(localLoop) && fs.existsSync(path.join(root, 'marketing', localLoop))
  expect(html.includes('<a class="film-play" data-film-play') === filmOnDisk, `the play control appears exactly when ${localFilm ?? 'this locale’s film'} is in the repo`)
  expect(html.includes('<video class="film-loop" data-film-loop') === loopOnDisk, `the muted loop appears exactly when ${localLoop ?? 'this locale’s loop'} is in the repo`)
  expect(html.includes('"@type":"VideoObject"') === filmOnDisk && (!filmOnDisk || html.includes('"duration":"PT1M30S"')), 'VideoObject JSON-LD matches the 90s film presence')
  expect(!html.includes('data-segment') && !html.includes('data-open-dialog="launch-film"'), 'retired feature segments and launch-film dialog are gone')

  // 价格：只有 prices.mjs 那张对照表能写价（D-1207-site-style-a），表里带核对日期和「金额为预估」；块外一个报价都没有。
  expect((html.match(/data-price-table/g) || []).length === 1, 'one price table on the homepage')
  expect(html.includes(PRICE_NOTES[locale]), 'the price table carries the checked date and the estimate note')
  expect(priceBlockProblems(html).length === 0, `price table is clean: ${priceBlockProblems(html).join('; ')}`)
  expect(findPriceMentions(pageText(html)).length === 0, 'no price outside the price table')
  expect(/<td class="price-official"><s>\$[\d.]+<\/s><\/td>/.test(html), 'the official price is struck through')

  // 02 是你的：三种接法（内置 APIMart、中转站 / 自定义 API、ComfyUI），开源仓库地址直接写出来。
  for (const way of contentByLocale[locale].yours.ways) expect(html.includes(`id="way-${way.id}"`), `${way.id} way card exists`)
  expect(html.includes('github.com/aqm857886159/Nomi · AGPL-3.0'), 'the open-source repo box names the license')
  // 截图只用当前真界面（out-ui2 裁出来的 WebP，见设计卡），每张都在仓库里、写明尺寸。
  for (const [, src, width, height] of html.matchAll(/<img src="(\/assets\/home-2026-12-07\/[^"]+\.webp)" alt="[^"]*" width="(\d+)" height="(\d+)"/g)) {
    expect(fs.existsSync(path.join(root, 'marketing', src)) && Number(width) > 0 && Number(height) > 0, `${src} exists with an intrinsic size`)
  }

  expect(html.includes('<dialog id="author-dialog"'), 'maintainer contact dialog exists')
  expect(html.includes('<dialog id="download-dialog"'), 'ambiguous platforms get an in-page download chooser')
  expect((html.match(/data-mac-install-guide/g) || []).length === 2, 'dialog and no-JS fallback explain macOS first launch')
  expect(html.includes('xattr -dr com.apple.quarantine "/Applications/Nomi.app"'), 'macOS damaged-app recovery uses the scoped quarantine command')
  expect(!html.includes('spctl --master-disable'), 'macOS guidance never disables Gatekeeper globally')
  expect((html.match(/data-download-nomi href="#download-options"/g) || []).length === 4, 'nav, hero, demo Open-in-Nomi and download-band buttons use the in-page fallback')
  expect((html.match(/data-direct-download href=/g) || []).length === 6, 'dialog and no-JS fallback both expose three direct installers')
  expect(!/<a[^>]+href="https:\/\/github\.com\/aqm857886159\/Nomi\/releases\/latest"/.test(html), 'no download button links to the Releases listing')
  for (const installer of ['Nomi-windows-setup.exe', 'Nomi-mac-arm64.dmg', 'Nomi-mac-intel.dmg']) {
    expect(html.includes(`/releases/latest/download/${installer}`), `${installer} direct link exists`)
  }
  expect(html.includes('business_inquiry.yml'), 'business CTA destination exists')
  expect(html.includes('https://github.com/aqm857886159/Nomi/discussions'), 'community Discussions link exists')
  expect(html.includes('https://github.com/aqm857886159/Nomi/issues'), 'community Issues link exists')
  expect(html.includes(`<figure class="qr" id="community-qr"><img src="${shared.groupQr}"`), 'current group QR is directly rendered in the community section')
  expect(!/日前有效|天内.*有效/.test(html), 'homepage text carries no expiry date (the date lives only in the QR image)')
  expect(!html.includes('data-open-dialog="group'), 'community QR does not require a dialog trigger')
  expect(html.includes('/assets/qingyang-wechat.jpg'), 'maintainer QR destination exists')
  expect(html.includes('<link rel="icon" type="image/svg+xml" href="/assets/nomi-logo.svg" />'), 'official Nomi mark stays the favicon')
  // 03 好用：轻量零花费可交互画布演示（三个真实镜头节点、模型选择、预估花费胶囊、引导在 Nomi 中打开）+ 页脚教程链接。
  expect(html.includes('data-demo-canvas') && (html.match(/<button class="demo-node/g) || []).length === 3, 'interactive canvas demo renders three shot nodes')
  expect(html.includes('data-demo-model') && html.includes('data-demo-capsule') && html.includes('data-demo-generate') && html.includes('data-demo-open-nomi'), 'interactive canvas demo includes model selector, cost capsule, generate CTA and Open-in-Nomi guidance')
  expect(html.includes(`href="${locale === 'en' ? '/en/docs' : '/docs'}"`), 'footer links to docs')
  expect(!html.includes('AI 剪辑') && !html.includes('AI editing.'), 'community copy dropped the retired AI-editing narrative')
  expect(html.includes(`macOS ${macFloor}+`), `macOS minimum version matches what Electron ${electronMajor} requires`)
  expect(html.includes(`"softwareVersion":"${releaseVersion}"`), 'structured data matches the release version')
  expect(html.includes('navigator.languages') && html.includes('find(Boolean)'), 'browser locale priority logic is embedded')
  expectBefore(html, "if (location.pathname !== '/') return", '<link rel="stylesheet"', 'browser locale resolves before styles and body can paint')
  expect(html.includes('localStorage.setItem(localeKey'), 'explicit locale preference is persisted')
  expect(html.includes("params.get('download') === '1'"), 'one-shot website download intent is embedded')
  expect(html.includes("for (const key of ['download', 'source', 'platform', 'arch'])"), 'one-shot download parameters are cleared')
  expect(html.includes("matchMedia('(prefers-reduced-motion: reduce)')") && html.includes('navigator.connection?.saveData'), 'the film loop respects reduced motion and save-data')
}

expect(zh.includes('中转站') && zh.includes('ComfyUI') && zh.includes('APIMart'), 'Chinese bring-your-own routes are explicit')
expect(en.includes('relay') && en.includes('ComfyUI') && en.includes('APIMart'), 'English bring-your-own routes are explicit')
expect(zh.includes('TZ857886159') && en.includes('TZ857886159'), 'direct WeChat fallback is textual')
expect(zh.includes('href="/en/"') && en.includes('href="/"'), 'locale switch uses real locale URLs')
expect(zh.includes('rel="canonical" href="https://nomiaqm.com/"'), 'Chinese canonical')
expect(en.includes('rel="canonical" href="https://nomiaqm.com/en/"'), 'English canonical')

// 快速上手：中英两页，互为 hreflang，下载直链与版本号在页上。
expect(zhQuickstart.includes('rel="canonical" href="https://nomiaqm.com/quickstart"'), 'Chinese quickstart canonical')
expect(enQuickstart.includes('rel="canonical" href="https://nomiaqm.com/en/quickstart"'), 'English quickstart canonical')
for (const html of [zhQuickstart, enQuickstart]) {
  expect(html.includes('hreflang="zh-CN" href="https://nomiaqm.com/quickstart"') && html.includes('hreflang="en" href="https://nomiaqm.com/en/quickstart"'), 'quickstart pages point at each other')
  expect(html.includes(`data-latest-version>v${releaseVersion}<`), 'quickstart version matches the release')
  expect(html.includes(`"softwareVersion":"${releaseVersion}"`), 'quickstart structured data matches the release version')
  expect(html.includes(`macOS ${macFloor}+`), `quickstart states the macOS minimum version Electron ${electronMajor} requires`)
  expect(!html.includes("if (location.pathname !== '/') return"), 'quickstart does not redirect by browser language')
  expect(!html.includes('data-film-frame') && !html.includes('author-dialog') && !html.includes('.film-frame {') && !html.includes('.price-table {'), 'quickstart carries no homepage-only markup, script, or styles')
  expect(!/<a[^>]+href="https:\/\/github\.com\/aqm857886159\/Nomi\/releases\/latest"/.test(html), 'quickstart never links to the Releases listing for downloads')
}

// macOS 第一次打开（2026-10-24）：macOS 15 起右键 →「打开」过不了 Gatekeeper，官网只给系统设置里的「仍要打开」。
// 叫法钉系统原文：13 起取自 macOS 26.5.1 自带的本地化表（这个窗格只在「系统设置」里），12 取 Apple《Mac 使用手册》12.0 版；
// 还支持 macOS 12 时才写 12 的叫法。
const macFirstOpen = [
  { locale: 'zh', home: zh, quickstart: zhQuickstart, names: ['隐私与安全性', '仍要打开'], monterey: ['系统偏好设置', '安全性与隐私', '通用'], rightClick: /右键/ },
  { locale: 'en', home: en, quickstart: enQuickstart, names: ['Privacy &amp; Security', 'Open Anyway'], monterey: ['System Preferences', 'Security &amp; Privacy', 'General'], rightClick: /right-click|control-click/i },
]
for (const { locale, home, quickstart, names, monterey, rightClick } of macFirstOpen) {
  const guides = [...home.matchAll(/<section class="mac-install-guide" data-mac-install-guide>([\s\S]*?)<\/section>/g)].map((match) => match[1])
  const tip = /<p class="tip">([\s\S]*?)<\/p>/.exec(quickstart)?.[1] ?? ''
  expect(guides.length === 2, `${locale} macOS guide renders in the dialog and the no-JS fallback`)
  for (const [where, text] of [...guides.map((guide) => ['guide', guide]), ['quickstart tip', tip]]) {
    expect(names.every((name) => text.includes(name)), `${locale} ${where} sends a blocked first launch to ${names.join(' → ')}`)
    expect(!rightClick.test(text), `${locale} ${where} does not offer right-click → Open (blocked since macOS 15)`)
  }
  for (const guide of guides) {
    if (macFloor <= 12) expect(monterey.every((name) => guide.includes(name)), `${locale} guide names the macOS 12 path while Electron ${electronMajor} still supports macOS 12`)
    else expect(!guide.includes(monterey[0]), `${locale} guide drops the macOS 12 path once Electron ${electronMajor} requires macOS ${macFloor}`)
  }
}

for (const html of [zh, en, zhQuickstart, enQuickstart]) {
  expect((html.match(/hreflang=/g) || []).length === 3, 'three reciprocal hreflang links')
  expect(html.includes('https://www.gnu.org/licenses/agpl-3.0.html'), 'AGPL metadata URL')
  expect(!html.includes('https://www.apache.org/licenses/LICENSE-2.0'), 'no current Apache metadata')
  expect((html.match(/<meta property="og:locale"/g) || []).length === 1, 'one OG locale')
}

for (const relativePath of files) expect(fs.existsSync(path.join(root, relativePath)), `${relativePath} exists`)
expect(
  fs
    .readFileSync(path.join(root, siteGroupQr))
    .equals(fs.readFileSync(path.join(root, readmeGroupQr))),
  'website and README publish the identical current group QR',
)
expect(
  fs
    .readFileSync(path.join(root, 'marketing/assets/qingyang-wechat.jpg'))
    .equals(fs.readFileSync(path.join(root, 'docs/media/qingyang-wechat.jpg'))),
  'website and README publish the identical non-expiring maintainer QR',
)
for (const dir of ['marketing/assets', 'docs/media']) {
  const groupQrs = fs.readdirSync(path.join(root, dir)).filter((name) => /group-wechat/i.test(name))
  expect(groupQrs.length === 1 && groupQrs[0].includes(groupQrDate), `${dir} keeps only the current group QR, expired ones are deleted (found: ${groupQrs.join(', ')})`)
}
expect(fs.statSync(path.join(root, `marketing${film}`)).size < 15 * 1024 * 1024, 'the web film stays small enough for the static host')
expect(!fs.existsSync(path.join(root, 'marketing/assets/demo.gif')), 'legacy demo GIF remains removed')
expect(!fs.existsSync(path.join(root, 'marketing/assets/vendor/gsap.min.js')), 'GSAP remains removed')
expect(!fs.existsSync(path.join(root, 'marketing/assets/vendor/ScrollTrigger.min.js')), 'ScrollTrigger remains removed')

expect(sitemap.includes('<loc>https://nomiaqm.com/en/</loc>'), 'English route is in sitemap')
expect(sitemap.includes('<loc>https://nomiaqm.com/quickstart</loc>'), 'clean quickstart route is in sitemap')
expect(sitemap.includes('<loc>https://nomiaqm.com/en/quickstart</loc>'), 'English quickstart route is in sitemap')
expect(!sitemap.includes('/handbook'), 'the retired handbook route is not in the sitemap (it 301s to /quickstart)')
expect(!sitemap.includes('/quickstart.html') && !sitemap.includes('/handbook.html'), 'legacy onboarding routes are absent from sitemap')
expect(zh.includes('social-preview-zh.jpg') && zhQuickstart.includes('social-preview-zh.jpg'), 'Chinese social card')
expect(en.includes('social-preview-en.jpg') && enQuickstart.includes('social-preview-en.jpg'), 'English social card')
expect(headers.includes('/en/index.html'), 'English HTML cache rule')
expect(headers.includes('/assets/video/*') && headers.includes('max-age=3600, must-revalidate'), 'stable media filenames revalidate')

// README：中文保留夸克镜像与转化入口；英文保留社区与团队服务；两边都如实披露签名状态。
for (const label of ['加入用户群', '团队合作', '夸克网盘镜像', 'TZ857886159']) {
  expect(readmeZh.includes(label), `Chinese README conversion survives: ${label}`)
}
expect(readmeZh.includes('docs/media/qingyang-wechat.jpg'), 'Chinese README keeps maintainer QR')
expect(readmeZh.includes('business_inquiry.yml'), 'Chinese README keeps business inquiry')
for (const label of ['Community', 'For Teams', 'Custom builds', 'Integrations', 'AGPL-compliant deployment', 'Ongoing iteration']) {
  expect(readmeEn.includes(label), `English README conversion survives: ${label}`)
}
expect(readmeEn.includes('github.com/aqm857886159/Nomi/discussions'), 'English README keeps GitHub Discussions')
expect(readmeEn.includes('business_inquiry.yml'), 'English README keeps business inquiry')
expect(/href="#download"|\]\(#download\)/.test(readmeEn) && readmeEn.includes('## Download'), 'English README download shortcut leads to direct installers')
expect(/href="#下载"|\]\(#下载\)/.test(readmeZh) && readmeZh.includes('## 下载'), 'Chinese README download shortcut leads to direct installers')
expect(readmeEn.includes('Windows 10 / 11 x64'), 'English README labels the Windows architecture')
expect(readmeEn.includes('not Apple Developer ID signed or notarized'), 'English README discloses macOS signing status')
expect(readmeEn.includes('no Authenticode signature'), 'English README discloses Windows signing status')
expect(readmeEn.includes('System Settings → Privacy & Security'), 'English README prefers the supported macOS opening flow')
expect(readmeZh.includes('“系统设置”→“隐私与安全性”'), 'Chinese README prefers the supported macOS opening flow')
expect(readmeEn.includes('docs/assets/nomi-overview-en.gif'), 'English README embeds the animated v0.25.0 overview GIF')
expect(readmeZh.includes('docs/assets/nomi-overview-zh.gif'), 'Chinese README embeds the animated v0.25.0 overview GIF')
expectBefore(readmeEn, 'docs/assets/nomi-overview-en.gif', '## Download', 'English README places the animated GIF above the Download section')
expectBefore(readmeZh, 'docs/assets/nomi-overview-zh.gif', '## 下载', 'Chinese README places the animated GIF above the Download section')
expect(readmeEn.includes('v0.25.0') && readmeEn.includes('2026-12-10') && readmeEn.includes('3D-BOX'), 'English README covers v0.25.0 highlights, 3D-BOX, and dated comparison')
expect(readmeZh.includes('v0.25.0') && readmeZh.includes('2026-12-10') && readmeZh.includes('3D-BOX'), 'Chinese README covers v0.25.0 highlights, 3D-BOX, and dated comparison')
expectBefore(readmeZh.slice(readmeZh.indexOf('## 下载')), 'atomgit.com/aqm857886159/Nomi', '## 快速上手', 'Chinese README Download section links the AtomGit mirror prominently')
const readmeLocales = [
  { file: 'README.md', label: 'English README', downloadHeading: '## Download', communityHeading: '## Community', content: readmeEn },
  { file: 'README.zh-CN.md', label: 'Chinese README', downloadHeading: '## 下载', communityHeading: '## 社区', content: readmeZh },
  { file: 'README.ja.md', label: 'Japanese README', downloadHeading: '## ダウンロード', communityHeading: '## コミュニティ', content: readmeJa },
  { file: 'README.tr.md', label: 'Turkish README', downloadHeading: '## İndir', communityHeading: '## Topluluk', content: read('README.tr.md') },
  { file: 'README.ko.md', label: 'Korean README', downloadHeading: '## 다운로드', communityHeading: '## 커뮤니티', content: read('README.ko.md') },
  { file: 'README.es.md', label: 'Spanish README', downloadHeading: '## Descargar', communityHeading: '## Comunidad', content: read('README.es.md') },
  { file: 'README.fr.md', label: 'French README', downloadHeading: '## Téléchargement', communityHeading: '## Communauté', content: read('README.fr.md') },
  { file: 'README.de.md', label: 'German README', downloadHeading: '## Download', communityHeading: '## Community', content: read('README.de.md') },
  { file: 'README.pt-BR.md', label: 'Portuguese README', downloadHeading: '## Download', communityHeading: '## Comunidade', content: read('README.pt-BR.md') },
]
const rootReadmes = fs.readdirSync(root).filter((name) => /^README(?:\.[^.]+)?\.md$/.test(name)).sort()
expect(
  rootReadmes.join(',') === readmeLocales.map((entry) => entry.file).sort().join(','),
  `every root README*.md is registered in marketing-home.static.mjs (disk: ${rootReadmes.join(', ')})`,
)
const githubHeadingSlug = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/ /g, '-')

for (const entry of readmeLocales) {
  const { file, label, downloadHeading, communityHeading, content } = entry
  expect(content.includes('xattr -dr com.apple.quarantine "/Applications/Nomi.app"'), `${label} damaged-app recovery uses the scoped quarantine command`)
  expect(!content.includes('spctl --master-disable'), `${label} never disables Gatekeeper globally`)
  const isZhReadme = file === 'README.zh-CN.md'
  const expectedPlayerUrl = isZhReadme ? 'https://nomiaqm.com/?film=1#film' : 'https://nomiaqm.com/en/?film=1#film'
  const expectedMp4Url = isZhReadme ? 'https://nomiaqm.com/assets/video/nomi-promo-zh.mp4' : 'https://nomiaqm.com/assets/video/nomi-promo-en.mp4'
  expect(content.includes(expectedPlayerUrl), `${label} links the 90s film player at ${expectedPlayerUrl}`)
  expect(content.includes(expectedMp4Url), `${label} links the 90s promo MP4 at ${expectedMp4Url}`)
  expect(!content.includes('nomi-0.22-film') && !content.includes('promo-0.22'), `${label} drops retired 0.22 promo assets and links`)
  for (const slogan of retiredSlogans) expect(!content.includes(slogan), `${label} avoids retired slogan: ${slogan}`)
  for (const installer of ['Nomi-windows-setup.exe', 'Nomi-mac-arm64.dmg', 'Nomi-mac-intel.dmg']) {
    expect(content.includes(`/releases/latest/download/${installer}`), `${label} keeps direct link for ${installer}`)
  }
  expect(content.includes('business_inquiry.yml'), `${label} keeps business inquiry link`)
  for (const image of content.matchAll(/(?:src|srcset)="((?:marketing\/assets|docs\/assets|docs\/media)\/[^"]+)"|\]\(((?:marketing\/assets|docs\/assets|docs\/media)\/[^)]+)\)/g)) {
    const relative = image[1] ?? image[2]
    expect(fs.existsSync(path.join(root, relative)), `${label} image ${relative} exists`)
  }
  expectCommunityConversion(content, communityHeading, '\n## ', label)
  expectBefore(content, downloadHeading, communityHeading, `${label} puts downloads before the community section`)
  for (const other of readmeLocales) {
    if (other.file === file) continue
    expect(content.includes(`href="${other.file}"`), `${label} language switcher links to ${other.file}`)
  }
  const headingSlugs = new Set([...content.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => githubHeadingSlug(match[1])))
  for (const anchor of content.matchAll(/(?:href="#([^"]+)"|\]\(#([^)]+)\))/g)) {
    const slug = anchor[1] ?? anchor[2]
    expect(headingSlugs.has(slug), `${label} internal anchor #${slug} matches a heading in ${file}`)
  }
}
expect(
  readmeEn.includes('Linux, Windows arm64, and macOS universal installers are not currently published'),
  'English README scopes supported release targets',
)

console.log('MARKETING HOME STATIC PASS')
