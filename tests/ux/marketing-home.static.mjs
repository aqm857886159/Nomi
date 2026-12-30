import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { findPriceMentions, pageText, priceBlockProblems } from '../../scripts/check-site-pricing.mjs'
import { tagAttributes } from '../../scripts/marketing/html-scan.mjs'
import { formatExpiry, groupQrExpiredForBuild } from '../../scripts/marketing/community-qr.mjs'
import { contentByLocale, macFloorForElectron, shared } from '../../scripts/marketing/content.mjs'
import { PRICE_ESTIMATE_LABELS, PRICE_NOTES } from '../../scripts/marketing/prices.mjs'
import { serifSubset } from '../../scripts/marketing/shell.mjs'
import { renderHomepage } from '../../scripts/marketing/template.mjs'
import { readmeOutputs } from '../../scripts/readme/build.mjs'
import { readmeWords } from '../../scripts/readme/words.mjs'

// 官网首页 + 快速上手 + README 的静态合同。
// 2026-12-07 换成 A 稿「片场暗房」（D-1207-site-style-a，设计卡 docs/plan/2026-12-07-site-style-a.md）：
// 首屏主句「不收订阅费的商业级 AI 视频画布」→ 宣传片位 → 01 价格（官方价 → APIMart 价对照表）→ 02 是你的 → 03 好用 → 下载 → 社区。
// 旧口号（模型按原价 / Models at their real price / no markup / 0 抽成）删掉，不许回来。
// 下载直链、macOS 安全放行、无 JS 兜底、语言偏好、SEO、二维码与 README 同图这些功能/安全断言沿用旧版，不许放松。

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8')
const expect = (value, message) => {
  if (!value) throw new Error(`MARKETING HOME FAIL: ${message}`)
}
const expectBefore = (document, token, boundary, message) => {
  const tokenIndex = document.indexOf(token)
  const boundaryIndex = document.indexOf(boundary)
  expect(tokenIndex >= 0 && boundaryIndex >= 0 && tokenIndex < boundaryIndex, message)
}
// 群码和维护者码只有一个家：marketing/assets/community/（固定文件名），数据在 scripts/marketing/content.mjs 的 shared.groupQr = { src, expires }；
// 官网和 README 引用同一份文件，docs/media 不再放码。过期日不进文件名：换码 = 换图 + 改 expires。
// 群码每 7 天过期，所以右边一直挂维护者码兜底；到期后官网自动只剩维护者码卡（构建时和页面脚本两层）。
const siteGroupQr = `marketing${shared.groupQr.src}`
const siteAuthorQr = `marketing${shared.authorQr}`
expect(/^\d{4}-\d{2}-\d{2}$/.test(shared.groupQr.expires), `shared.groupQr.expires is a YYYY-MM-DD date: ${shared.groupQr.expires}`)

/** README 的社区转化块：住在「社区」一节里，用户群码大图在前，维护者码在后兜底，不用会缩小的 Markdown 表格。 */
const expectCommunityConversion = (document, heading, nextHeading, language) => {
  const startIndex = document.indexOf(heading)
  const boundaryIndex = document.indexOf(nextHeading, startIndex + heading.length)
  expect(startIndex >= 0 && boundaryIndex > startIndex, `${language} community block is bounded`)
  const conversion = document.slice(startIndex, boundaryIndex)
  // README 不再直接引用仓库里的码图（静态文件不会自动换）：只放官网上永远有效的地址，由 worker 按到期日回群码或维护者码。
  const qrImage = conversion.match(/<img src="https:\/\/nomiaqm\.com\/community\/qr\.png"[^>]*>/)?.[0]
  expect(qrImage && /width="2\d{2}"/.test(qrImage), `${language} shows the always-valid community QR URL at a scannable size`)
  expect(!/marketing\/assets\/community|docs\/media\/[^\s"')]*wechat/i.test(conversion), `${language} never links a repo QR image directly`)
  expect(!conversion.includes('|:---'), `${language} conversion avoids a shrinking Markdown table`)
  expect(conversion.includes(shared.wechatId), `${language} community block keeps the textual WeChat fallback`)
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
const readmeJa = read('docs/readme/README.ja.md')
const { releasedVersion: releaseVersion, releasedElectronVersion } = JSON.parse(read('marketing/data/site-data.json'))
const macFloor = macFloorForElectron(releasedElectronVersion)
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
  siteAuthorQr,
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
  expect(new RegExp(`<div class="film-frame" data-film-frame data-board="home.film-live-demo" data-live-demo="[^"]+" data-live-demo-title="[^"]+"><img src="${posterSrc}" alt="[^"]+" width="1600" height="900" fetchpriority="high"`).test(html), 'the film slot shows the poster with its intrinsic size')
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
  expect(html.includes(PRICE_NOTES[locale]) && html.includes(PRICE_ESTIMATE_LABELS[locale]), 'the price table carries the source + checked date once and marks the amount column as an estimate')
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

  expect(!html.includes('author-dialog') && !html.includes('data-open-dialog="author'), 'the maintainer WeChat dialog and its button are gone (the QR card and the plain-text ID replace them)')
  expect(html.includes('<dialog id="download-dialog"'), 'ambiguous platforms get an in-page download chooser')
  expect((html.match(/data-mac-install-guide/g) || []).length === 2, 'dialog and no-JS fallback explain macOS first launch')
  expect(html.includes('xattr -dr com.apple.quarantine "/Applications/Nomi.app"'), 'macOS damaged-app recovery uses the scoped quarantine command')
  expect(!html.includes('spctl --master-disable'), 'macOS guidance never disables Gatekeeper globally')
  expect((html.match(/data-download-nomi href="#download-options"/g) || []).length === 3, 'nav, hero and download-band buttons use the in-page fallback')
  expect((html.match(/data-direct-download href=/g) || []).length === 6, 'dialog and no-JS fallback both expose three direct installers')
  expect(!/<a[^>]+href="https:\/\/github\.com\/aqm857886159\/Nomi\/releases\/latest"/.test(html), 'no download button links to the Releases listing')
  for (const installer of ['Nomi-windows-setup.exe', 'Nomi-mac-arm64.dmg', 'Nomi-mac-intel.dmg']) {
    expect(html.includes(`/releases/latest/download/${installer}`), `${installer} direct link exists`)
  }
  expect(html.includes('business_inquiry.yml'), 'business CTA destination exists')
  expect(html.includes('https://github.com/aqm857886159/Nomi/discussions'), 'community Discussions link exists')
  expect(html.includes('https://github.com/aqm857886159/Nomi/issues'), 'community Issues link exists')
  // 群码卡：未过期时两张码卡都在，群码卡带 data-expires；已过期时只剩维护者码卡。committed 的状态两种都算对（日期不能让 CI 变红）。
  const committedExpired = html.includes('data-community-qr data-expired="true"')
  expect(html.includes(`data-community-qr data-expired="${committedExpired}"`), 'the community QR row declares its state')
  expect(committedExpired ? !html.includes('id="community-qr"') : html.includes(`id="community-qr" data-group-qr data-expires="${shared.groupQr.expires}"`), 'the group QR card exists exactly when the committed page is not in the expired state')
  expect(html.includes(`src="${shared.authorQr}?v=`) && (committedExpired || html.includes(`src="${shared.groupQr.src}?v=`)), 'QR images carry a content-hash query so a replaced fixed-name file is not cached forever')
  expect(committedExpired || html.includes(formatExpiry(shared.groupQr.expires, locale)), 'the printed expiry date is computed from groupQr.expires, not hand-written')
  expect(!/天内.*有效|within 7 days/.test(html), 'no WeChat-style "valid for 7 days" copy')
  expect(!html.includes('data-open-dialog="group'), 'community QR does not require a dialog trigger')
  expect(!/qr-content|微信截图|7 天内/.test(html), 'no WeChat screenshot leftovers on the page')
  expect(html.includes('<link rel="icon" type="image/svg+xml" href="/assets/nomi-logo.svg" />'), 'official Nomi mark stays the favicon')
  // 宣传片位与 03 段：真实 Nomi 页面的活演示（build:site 现打包；入口与演示 id 由 check-site-live-demos 守），框里的图就是海报。
  expect(/<div class="film-frame" data-film-frame data-board="home.film-live-demo" data-live-demo="\/assets\/demo\/site-demo\.html\?demo=canvas-tour&amp;lang=(?:zh|en)&amp;scheme=dark/.test(html), 'the film slot carries the live canvas demo over its poster')
  expect(/<figure class="flow-shot live-slot" data-board="home.flow-live-demo" data-live-demo="\/assets\/demo\/site-demo\.html\?demo=list-view&amp;/.test(html), 'section 03 carries the live list-view demo over its still')
  expect(!/data-demo-canvas|class="demo-/.test(html), 'the hand-built fake canvas is gone')
  expect(html.includes(`href="${locale === 'en' ? '/en/docs' : '/docs'}"`), 'footer links to docs')
  expect(!html.includes('AI 剪辑') && !html.includes('AI editing.'), 'community copy dropped the retired AI-editing narrative')
  expect(html.includes(`macOS ${macFloor}+`), `macOS minimum version matches what Electron ${releasedElectronVersion} requires`)
  expect(html.includes(`"softwareVersion":"${releaseVersion}"`), 'structured data matches the release version')
  // 语言建议条取代了按浏览器语言自动跳转：提示条在页面里、默认隐藏，由脚本按首选语言显示；任何地方都没有自动跳转。
  expect(html.includes('data-locale-hint') && html.includes('data-locale-hint-close') && /data-locale-hint[^>]*\bhidden\b/.test(html), 'locale hint bar is in the page and hidden by default')
  expect(html.includes('navigator.languages') && html.includes('data-hint-prefix') && !html.includes("location.replace('/en/'"), 'locale hint reads the browser language but never redirects')
  expect(html.includes('localStorage.setItem(localeKey'), 'explicit locale preference is persisted')
  expect(html.includes('savedLocale === localeHint.dataset.currentLocale'), 'locale hint follows the saved choice first, browser language only when nothing is saved')
  expect(html.includes("params.get('download') === '1'"), 'one-shot website download intent is embedded')
  expect(html.includes("for (const key of ['download', 'source', 'platform', 'arch'])"), 'one-shot download parameters are cleared')
  expect(html.includes("matchMedia('(prefers-reduced-motion: reduce)')") && html.includes('navigator.connection?.saveData'), 'the film loop respects reduced motion and save-data')
}

expect(zh.includes('中转站') && zh.includes('ComfyUI') && zh.includes('APIMart'), 'Chinese bring-your-own routes are explicit')
expect(en.includes('relay') && en.includes('ComfyUI') && en.includes('APIMart'), 'English bring-your-own routes are explicit')
expect(zh.includes(`微信 ${shared.wechatId}`) && en.includes(`WeChat ${shared.wechatId}`), 'the business row carries the WeChat ID as plain text read from shared.wechatId')
expect(!/TZ857886159/.test(fs.readFileSync(path.join(root, 'scripts/marketing/template.mjs'), 'utf8') + fs.readFileSync(path.join(root, 'scripts/marketing/shell.mjs'), 'utf8')), 'templates never hand-write the WeChat ID')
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
  expect(html.includes(`macOS ${macFloor}+`), `quickstart states the macOS minimum version Electron ${releasedElectronVersion} requires`)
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
  { locale: 'ja', home: read('marketing/ja/index.html'), quickstart: read('marketing/ja/quickstart.html'), names: ['プライバシーとセキュリティ', 'このまま開く'], monterey: ['システム環境設定', 'セキュリティとプライバシー', '一般'], rightClick: /右クリック/ },
]
for (const { locale, home, quickstart, names, monterey, rightClick } of macFirstOpen) {
  const requirement = `macOS ${macFloor}${locale === 'ja' ? '以降' : '+'}`
  for (const [page, html] of Object.entries({ home, quickstart })) {
    const downloads = [...html.matchAll(/<a [^>]*href="[^"]*\/Nomi-mac-(arm64|intel)\.dmg"[^>]*>([\s\S]*?)<\/a>/g)]
    for (const arch of ['arm64', 'intel']) {
      const options = downloads.filter(([, cpu]) => cpu === arch)
      expect(options.length > 0 && options.every(([, , label]) => label.includes(requirement)), `${locale} ${page} ${arch} downloads must show ${requirement} for Electron ${releasedElectronVersion}`)
    }
  }
  const guides = [...home.matchAll(/<section class="mac-install-guide" data-mac-install-guide>([\s\S]*?)<\/section>/g)].map((match) => match[1])
  const tip = quickstart.match(/<li [^>]*id="step-install"[^>]*>([\s\S]*?)<\/li>/)?.[1] ?? ''
  expect(guides.length === 2, `${locale} macOS guide renders in the dialog and the no-JS fallback`)
  for (const [where, text] of [...guides.map((guide) => ['guide', guide]), ['quickstart tip', tip]]) {
    expect(names.every((name) => text.includes(name)), `${locale} ${where} sends a blocked first launch to ${names.join(' → ')}`)
    expect(!rightClick.test(text), `${locale} ${where} does not offer right-click → Open (blocked since macOS 15)`)
  }
  for (const guide of guides) {
    if (macFloor <= 12) expect(monterey.every((name) => guide.includes(name)), `${locale} guide names the macOS 12 path while Electron ${releasedElectronVersion} still supports macOS 12`)
    else expect(!guide.includes(monterey[0]), `${locale} guide drops the macOS 12 path once Electron ${releasedElectronVersion} requires macOS ${macFloor}`)
  }
}

for (const html of [zh, en, zhQuickstart, enQuickstart]) {
  expect((html.match(/hreflang=/g) || []).length === 4 && html.includes('hreflang="ja"'), 'four reciprocal hreflang links')
  expect(html.includes('https://www.gnu.org/licenses/agpl-3.0.html'), 'AGPL metadata URL')
  expect(!html.includes('https://www.apache.org/licenses/LICENSE-2.0'), 'no current Apache metadata')
  expect((html.match(/<meta property="og:locale"/g) || []).length === 1, 'one OG locale')
}

for (const relativePath of files) expect(fs.existsSync(path.join(root, relativePath)), `${relativePath} exists`)
// worker 的 /community/qr.png 读构建写出的 current.json：到期时刻与两张图路径必须和 content.mjs 的 groupQr 一致（worker 里不抄日期）。
const communityCurrent = JSON.parse(read('marketing/assets/community/current.json'))
expect(communityCurrent.expires === shared.groupQr.expires && communityCurrent.group === shared.groupQr.src && communityCurrent.author === shared.authorQr && communityCurrent.expiresAt === Date.parse(`${shared.groupQr.expires}T00:00:00+08:00`), 'current.json mirrors content.mjs groupQr')

// 单一来源：码只在 marketing/assets/community/，docs/media 与 marketing/assets 根目录里不能再有第二份。
for (const dir of ['marketing/assets', 'docs/media']) {
  const stray = fs.readdirSync(path.join(root, dir)).filter((name) => /wechat|group-qr|maintainer-qr/i.test(name))
  expect(stray.length === 0, `${dir} holds no second copy of the community QRs (found: ${stray.join(', ')})`)
}
for (const name of fs.readdirSync(root).filter((file) => /^README.*\.md$/.test(file))) {
  const readme = read(name)
  expect(!/docs\/media\/[^\s"')]*wechat/i.test(readme), `${name} does not reference docs/media/*wechat* (the QRs live in marketing/assets/community/)`)
  expect(readme.includes('https://nomiaqm.com/community/qr.png') && !/marketing\/assets\/community/.test(readme), `${name} uses the always-valid QR URL, not repo images`)
}

// 反例：过期日在昨天 → 构建出的首页只剩维护者码卡；在明天 → 两张码卡都在。日期通过参数注入，不改仓库数据。
const beijingDay = (offsetDays) => new Date(Date.now() + 8 * 3600e3 + offsetDays * 86400e3).toISOString().slice(0, 10)
const factsExpiring = (expires) => ({
  ...shared,
  version: releaseVersion,
  groupQr: { ...shared.groupQr, expires },
  groupQrExpired: groupQrExpiredForBuild(expires, { check: false }),
})
for (const locale of ['zh-CN', 'en']) {
  const yesterday = renderHomepage(locale, factsExpiring(beijingDay(-1)))
  expect(yesterday.includes('data-community-qr data-expired="true"') && !yesterday.includes('id="community-qr"') && !yesterday.includes(shared.groupQr.src), `${locale}: a build after the expiry date outputs only the maintainer QR card`)
  expect(yesterday.includes(shared.authorQr) && yesterday.includes(`${shared.wechatId}`), `${locale}: the expired state keeps the maintainer QR and the WeChat ID`)
  const tomorrow = renderHomepage(locale, factsExpiring(beijingDay(1)))
  expect(tomorrow.includes('data-community-qr data-expired="false"') && tomorrow.includes(`id="community-qr" data-group-qr data-expires="${beijingDay(1)}"`) && tomorrow.includes(shared.groupQr.src) && tomorrow.includes(shared.authorQr), `${locale}: before the expiry date both QR cards are rendered`)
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
expect(headers.includes('/ja/index.html'), 'Japanese HTML cache rule')
expect(headers.includes('/assets/video/*') && headers.includes('max-age=3600, must-revalidate'), 'stable media filenames revalidate')

// README：中文保留转化入口；英文保留社区与团队服务；两边都如实披露签名状态。
for (const label of ['加入用户群', '团队合作', 'TZ857886159']) {
  expect(readmeZh.includes(label), `Chinese README conversion survives: ${label}`)
}
expect(readmeZh.includes('https://nomiaqm.com/community/qr.png'), 'Chinese README keeps the community QR URL')
expect(readmeZh.includes('business_inquiry.yml'), 'Chinese README keeps business inquiry')
for (const label of ['Community', 'For Teams', 'Custom builds', 'Integrations', 'AGPL-compliant deployment', 'Ongoing iteration']) {
  expect(readmeEn.includes(label), `English README conversion survives: ${label}`)
}
expect(readmeEn.includes('github.com/aqm857886159/Nomi/discussions'), 'English README keeps GitHub Discussions')
expect(readmeEn.includes('business_inquiry.yml'), 'English README keeps business inquiry')
// 首屏只留「安装说明」这个中性的链接：没签名、第一次会被拦、下载慢怎么办，都得在它落到的那一段里说清。
for (const [readme, label, { installHeading: heading }, words] of [
  [readmeEn, 'English', readmeWords.en, ['not signed', 'Open Anyway', 'Run anyway', 'Slow download?']],
  [readmeZh, 'Chinese', readmeWords.zh, ['没有签名', '仍要打开', '仍要运行', '下载慢怎么办']],
]) {
  const guide = readme.split(`\n### ${heading}\n`)[1]?.split('\n## ')[0] ?? ''
  expect(readme.includes(`href="#${heading.toLowerCase().replaceAll(' ', '-')}"`), `${label} README first screen links to the install guide`)
  for (const word of words) expect(guide.includes(word), `${label} README install guide still says: ${word}`)
}
expect(readmeEn.includes('Windows 10 / 11 x64'), 'English README labels the Windows architecture')
expect(readmeEn.includes('not Apple Developer ID signed or notarized'), 'English README discloses macOS signing status')
expect(readmeEn.includes('no Authenticode signature'), 'English README discloses Windows signing status')
expect(readmeEn.includes('System Settings → Privacy & Security'), 'English README prefers the supported macOS opening flow')
expect(readmeZh.includes('“系统设置”→“隐私与安全性”'), 'Chinese README prefers the supported macOS opening flow')
expect(readmeEn.includes('2026-12-10') && readmeEn.includes('3D-BOX'), 'English README covers 3D-BOX and the dated comparison')
expect(readmeZh.includes('2026-12-10') && readmeZh.includes('3D-BOX'), 'Chinese README covers 3D-BOX and the dated comparison')
// 首屏、下载表和下载按钮由 scripts/readme/build.mjs 生成：这里再算一遍，和仓里的逐字比。手改了、或安装包改名没重新生成，都会红。
for (const lang of Object.keys(readmeWords)) {
  for (const [file, content] of readmeOutputs(lang)) expect(read(file) === content, `${file} matches its generator (run node scripts/readme/build.mjs)`)
}
// 版本号和内置模型数不写进 README：发一次版就过期，也没人记得改。唯一例外是许可证换过的那一版。
const staleReadmeNumber = /\bv?0\.\d+\.\d+\b|(?:内置|built-in)\s*\d+|\d+\+?\s*(?:内置|built-in)|\d+\+\s*(?:视频|video)/i
for (const [name, content] of [['English README', readmeEn], ['Chinese README', readmeZh]]) {
  const found = content.replaceAll('v0.18.1', '').match(staleReadmeNumber)
  expect(!found, `${name} carries no hand-written version or model count: ${found?.[0]}`)
}
expectBefore(readmeZh.slice(readmeZh.indexOf('## 下载')), 'atomgit.com/aqm857886159/Nomi', '## 快速上手', 'Chinese README Download section links the AtomGit mirror prominently')
const readmeLocales = [
  { file: 'README.md', label: 'English README', downloadHeading: '## Download', communityHeading: '## Community', content: readmeEn },
  { file: 'README.zh-CN.md', label: 'Chinese README', downloadHeading: '## 下载', communityHeading: '## 社区', content: readmeZh },
  { file: 'docs/readme/README.ja.md', label: 'Japanese README', downloadHeading: '## ダウンロード', communityHeading: '## コミュニティ', content: readmeJa },
  { file: 'docs/readme/README.tr.md', label: 'Turkish README', downloadHeading: '## İndir', communityHeading: '## Topluluk', content: read('docs/readme/README.tr.md') },
  { file: 'docs/readme/README.ko.md', label: 'Korean README', downloadHeading: '## 다운로드', communityHeading: '## 커뮤니티', content: read('docs/readme/README.ko.md') },
  { file: 'docs/readme/README.es.md', label: 'Spanish README', downloadHeading: '## Descargar', communityHeading: '## Comunidad', content: read('docs/readme/README.es.md') },
  { file: 'docs/readme/README.fr.md', label: 'French README', downloadHeading: '## Téléchargement', communityHeading: '## Communauté', content: read('docs/readme/README.fr.md') },
  { file: 'docs/readme/README.de.md', label: 'German README', downloadHeading: '## Download', communityHeading: '## Community', content: read('docs/readme/README.de.md') },
  { file: 'docs/readme/README.pt-BR.md', label: 'Portuguese README', downloadHeading: '## Download', communityHeading: '## Comunidade', content: read('docs/readme/README.pt-BR.md') },
]
const readmeFiles = ['.', 'docs/readme'].flatMap((dir) => fs.readdirSync(path.join(root, dir)).filter((name) => /^README(?:\.[^.]+)?\.md$/.test(name)).map((name) => path.posix.join(dir, name))).sort()
expect(
  readmeFiles.join(',') === readmeLocales.map((entry) => entry.file).sort().join(','),
  `every README translation is registered in marketing-home.static.mjs (disk: ${readmeFiles.join(', ')})`,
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
  // 中英文首屏由生成器写，片子链接在上面逐字比过；另外七种语言还是老首屏。
  if (!Object.values(readmeWords).some((words) => words.file === file)) {
    for (const url of ['https://nomiaqm.com/en/?film=1#film', 'https://nomiaqm.com/assets/video/nomi-promo-en.mp4']) {
      expect(content.includes(url), `${label} links the 90s film at ${url}`)
    }
  }
  expect(!content.includes('nomi-0.22-film') && !content.includes('promo-0.22'), `${label} drops retired 0.22 promo assets and links`)
  for (const slogan of retiredSlogans) expect(!content.includes(slogan), `${label} avoids retired slogan: ${slogan}`)
  for (const installer of ['Nomi-windows-setup.exe', 'Nomi-mac-arm64.dmg', 'Nomi-mac-intel.dmg']) {
    expect(content.includes(`/releases/latest/download/${installer}`), `${label} keeps direct link for ${installer}`)
  }
  expect(content.includes('business_inquiry.yml'), `${label} keeps business inquiry link`)
  // 仓内的每一条链接和每一张图，都从这份 README 自己所在的目录找得到。
  for (const link of content.matchAll(/(?:src|srcset|href)="([^"]+)"|\]\(([^)\s]+)\)/g)) {
    const target = (link[1] ?? link[2]).split('#')[0]
    if (!target || /^[a-z]+:/i.test(target)) continue
    expect(fs.existsSync(path.join(root, path.posix.dirname(file), target)), `${label} link ${target} exists`)
  }
  expectCommunityConversion(content, communityHeading, '\n## ', label)
  expectBefore(content, downloadHeading, communityHeading, `${label} puts downloads before the community section`)
  for (const other of readmeLocales) {
    if (other.file === file) continue
    expect(content.includes(`href="${path.posix.relative(path.posix.dirname(file), other.file)}"`), `${label} language switcher links to ${other.file}`)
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
