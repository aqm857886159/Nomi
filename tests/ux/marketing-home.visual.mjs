import { chromium } from 'playwright'
import { expect } from '@playwright/test'
import { hash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { expectAbsent, proveProbe } from './_assert.mjs'

import { isExpired } from '../../scripts/marketing/community-qr.mjs'
import { shared } from '../../scripts/marketing/content.mjs'
import { readSiteFilmsManifest, siteFilmSrc, validateSiteFilmEntry } from '../../scripts/marketing/site-films-manifest.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const marketingRoot = path.join(repoRoot, 'marketing')
const shotsDir = path.join(repoRoot, 'tests/ux/_marketing')

// 沿用 clips-wall-probe 的仓外片源目录。只读首页实际引用的影片，不把目录挂给浏览器。
function loadHomeFilms() {
  const dir = process.env.NOMI_CLIPS_WORKDIR
  if (!dir || !path.isAbsolute(dir) || /^[\\/]{2}/.test(dir)) {
    throw new Error('请将 NOMI_CLIPS_WORKDIR 设为本机绝对路径，首页原片放在其 out 子目录')
  }
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('NOMI_CLIPS_WORKDIR 必须指向已存在的本地目录，不能是链接')
  }
  const out = path.join(dir, 'out')
  if (!fs.lstatSync(out, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('找不到本地片源目录 NOMI_CLIPS_WORKDIR/out，需使用真实目录')
  }
  const { items } = readSiteFilmsManifest(repoRoot)
  if (!Array.isArray(items)) throw new Error('site-films.json 缺少影片清单 items')
  const films = new Map()
  for (const locale of ['zh-CN', 'en']) {
    for (const url of [shared.promoFilm[locale], shared.promoLoop[locale]]) {
      if (films.has(url)) throw new Error(`中英文整片和循环片不能重复使用同一地址：${url}`)
      const entries = items.filter((entry) => siteFilmSrc(entry?.id) === url)
      if (entries.length !== 1) throw new Error(`首页影片必须在 site-films.json 中唯一登记：${url}`)
      const [entry] = entries
      const errors = validateSiteFilmEntry(entry, url)
      if (errors.length) throw new Error(errors.join('\n'))
      const file = path.join(out, `${entry.id}.mp4`)
      const info = fs.lstatSync(file, { throwIfNoEntry: false })
      if (!info?.isFile()) throw new Error(`缺少首页原片或文件为链接：${entry.id}.mp4`)
      if (info.size !== entry.bytes) throw new Error(`${entry.id}.mp4 长度不符：${info.size}，清单 ${entry.bytes}`)
      // 同一份已验字节供全部 Range 请求使用，校验后不再按路径重新打开。
      const bytes = fs.readFileSync(file)
      if (bytes.length !== entry.bytes || hash('sha256', bytes) !== entry.sha256) {
        throw new Error(`${entry.id}.mp4 与清单不符（长度或 SHA-256）`)
      }
      films.set(url, bytes)
    }
  }
  return films
}

const homeFilms = loadHomeFilms()
fs.mkdirSync(shotsDir, { recursive: true })

// 看得见的码卡：群码未到期时是 [群码, 维护者码]，到期后只剩 [维护者码]（构建时或页面脚本换，同一个 data-expired 标记）。
const visibleQrSources = (scope) => scope.locator('.qr-card img').evaluateAll((images) => images.filter((image) => image.offsetParent).map((image) => image.getAttribute('src') || ''))
const qrSourcesMatch = (sources, expired) => {
  const expected = expired ? [shared.authorQr] : [shared.groupQr.src, shared.authorQr]
  return sources.length === expected.length && sources.every((source, index) => source.startsWith(`${expected[index]}?v=`))
}

const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.jpeg', 'image/jpeg'],
  ['.mp4', 'video/mp4'],
  ['.vtt', 'text/vtt; charset=utf-8'],
  // 活演示（打包的 Nomi 页面）：模块脚本只认 JS 的类型，给错了浏览器直接拒载。
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.glb', 'model/gltf-binary'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json'],
  ['.wasm', 'application/wasm'],
  ['.woff2', 'font/woff2'],
])

function assert(condition, label) {
  if (!condition) throw new Error(`MARKETING HOME VISUAL FAIL: ${label}`)
  console.log(`  ✓ ${label}`)
}

function resolveRequestPath(urlPath) {
  const pathname = decodeURIComponent(urlPath)
  if (pathname.startsWith('/clips/')) return null
  const relative =
    pathname === '/' ? 'index.html' : pathname === '/en/' ? 'en/index.html' : pathname.replace(/^\/+/, '')
  const resolved = path.resolve(marketingRoot, relative)
  const insideRoot = resolved === marketingRoot || resolved.startsWith(`${marketingRoot}${path.sep}`)
  return insideRoot ? resolved : null
}

const server = createServer((request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1')
  const film = homeFilms.get(url.pathname)
  const filePath = film ? url.pathname : resolveRequestPath(url.pathname)
  if (!filePath || (!film && (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()))) {
    response.writeHead(404)
    response.end('not found')
    return
  }
  const size = film?.length ?? fs.statSync(filePath).size
  const contentType = contentTypes.get(path.extname(filePath).toLowerCase()) || 'application/octet-stream'
  const range = request.headers.range
  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range)
    const start = match ? Number(match[1]) : 0
    const end = match?.[2] ? Number(match[2]) : size - 1
    if (!match || start > end || end >= size) {
      response.writeHead(416, { 'content-range': `bytes */${size}` })
      response.end()
      return
    }
    response.writeHead(206, {
      'accept-ranges': 'bytes',
      'content-range': `bytes ${start}-${end}/${size}`,
      'content-length': end - start + 1,
      'content-type': contentType,
    })
    if (film) return response.end(film.subarray(start, end + 1))
    fs.createReadStream(filePath, { start, end }).pipe(response)
    return
  }
  response.writeHead(200, { 'content-length': size, 'content-type': contentType })
  if (film) return response.end(film)
  fs.createReadStream(filePath).pipe(response)
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const baseUrl = `http://127.0.0.1:${port}`

const cases = [
  { name: 'zh-desktop', path: '/', locale: 'zh-CN', viewport: { width: 1440, height: 1000 } },
  { name: 'en-desktop', path: '/en/', locale: 'en-US', viewport: { width: 1440, height: 1000 } },
  { name: 'zh-mobile', path: '/', locale: 'zh-CN', viewport: { width: 390, height: 844 } },
  { name: 'en-mobile', path: '/en/', locale: 'en-US', viewport: { width: 390, height: 844 } },
  { name: 'en-320', path: '/en/', locale: 'en-US', viewport: { width: 320, height: 760 } },
]

async function auditStandardCase(browser, testCase) {
  const context = await browser.newContext({ locale: testCase.locale, viewport: testCase.viewport })
  const page = await context.newPage()
  const browserErrors = []
  page.on('pageerror', (error) => browserErrors.push(String(error)))
  // 活演示在 iframe 里：它的报错按来源地址认，算进同一份「零报错」。
  page.on('console', (message) => { if (message.type() === 'error' && message.location().url.includes('/assets/demo/')) browserErrors.push(`live demo: ${message.text()}`) })
  await page.goto(`${baseUrl}${testCase.path}`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(650)
  await page.screenshot({ path: path.join(shotsDir, `home-${testCase.name}-first.png`) })

  const facts = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    lang: document.documentElement.lang,
    h1Count: document.querySelectorAll('h1').length,
    sections: ['film', 'price', 'open', 'features', 'download', 'community'].every((id) => Boolean(document.getElementById(id))),
    businessLink: Boolean(document.querySelector('a[href*="business_inquiry.yml"]')),
    discussionsLink: Boolean(document.querySelector('a[href*="/issues"]')),
    bodyText: document.body.textContent || '',
    posterLoaded: (document.querySelector('.film-frame > img')?.naturalWidth || 0) > 0,
    watchFilmButton: (() => {
      const watch = document.querySelector('.hero-actions [data-watch-film]')
      const download = document.querySelector('.hero-actions [data-download-nomi]')
      if (!watch || !download) return false
      const style = getComputedStyle(watch)
      const downloadStyle = getComputedStyle(download)
      const downloadRect = download.getBoundingClientRect()
      const watchRect = watch.getBoundingClientRect()
      return Boolean(
        style.borderColor !== downloadStyle.borderColor &&
          Math.abs(watchRect.height - downloadRect.height) <= 1 &&
          style.minHeight === downloadStyle.minHeight &&
          style.paddingLeft === downloadStyle.paddingLeft &&
          style.paddingRight === downloadStyle.paddingRight &&
          style.fontSize === downloadStyle.fontSize &&
          Number(style.fontWeight) < Number(downloadStyle.fontWeight) &&
          style.borderRadius === downloadStyle.borderRadius,
      )
    })(),
    filmFrameInteractive: (() => {
      const frame = document.querySelector('.film-frame')
      if (!frame) return false
      return Boolean(
        frame.getAttribute('role') === 'button' &&
          frame.getAttribute('tabindex') === '0' &&
          Boolean(frame.getAttribute('aria-label')) &&
          getComputedStyle(frame).cursor === 'pointer',
      )
    })(),
    filmLoop: Boolean(document.querySelector('.film-frame video[data-film-loop]')),
    priceRows: document.querySelectorAll('[data-price-table] tbody tr').length,
    struckOfficial: Array.from(document.querySelectorAll('[data-price-table] .price-official s')).every((cell) => getComputedStyle(cell).textDecorationLine.includes('line-through')),
    downloadTriggers: document.querySelectorAll('[data-download-nomi]').length,
    directDownloadOptions: document.querySelectorAll('[data-direct-download]').length,
    heroGithub: (() => {
      const link = document.querySelector('.hero .note [data-github-hero]')
      return Boolean(
        link &&
          link.href === 'https://github.com/aqm857886159/Nomi' &&
          link.target === '_blank' &&
          link.rel.includes('noreferrer'),
      )
    })(),
    macNoticeVisible: (() => {
      const notice = document.querySelector('.hero .note')
      return Boolean(notice && getComputedStyle(notice).display !== 'none' && notice.getBoundingClientRect().height > 0)
    })(),
    releasesListingLinks: Array.from(document.querySelectorAll('a')).filter(
      (link) => link.href === 'https://github.com/aqm857886159/Nomi/releases/latest',
    ).length,
    localeLink: Boolean(document.querySelector('[data-locale-choice]')),
    localeLinkVisible: (() => {
      const link = document.querySelector('.nav-actions [data-locale-choice]')
      return Boolean(link && getComputedStyle(link).display !== 'none')
    })(),
    wordmark: document.querySelector('.site-header .wordmark')?.textContent?.trim() || '',
    // 宣传片位：16:9 的有界画框，竖着不超过一屏。
    mediaFrames: Array.from(document.querySelectorAll('.film-frame')).map((frame) => {
      const rect = frame.getBoundingClientRect()
      return { width: rect.width, height: rect.height }
    }),
  }))
  assert(facts.overflow <= 1, `${testCase.name}: no horizontal overflow`)
  assert(
    facts.lang === (testCase.path === '/en/' ? 'en' : 'zh-CN'),
    `${testCase.name}: static document language matches route`,
  )
  assert(facts.h1Count === 1 && facts.sections, `${testCase.name}: one H1 and complete information architecture`)
  const qrExpired = isExpired(shared.groupQr.expires)
  assert(
    qrSourcesMatch(await visibleQrSources(page), qrExpired),
    `${testCase.name}: the visible QR cards match the expiry state (${qrExpired ? 'maintainer only' : 'group + maintainer'})`,
  )
  assert(
    facts.businessLink && facts.discussionsLink && facts.bodyText.includes(shared.wechatId),
    `${testCase.name}: community and project fallbacks remain usable`,
  )
  assert(
    facts.posterLoaded &&
      facts.watchFilmButton &&
      facts.filmFrameInteractive &&
      facts.filmLoop,
    `${testCase.name}: the film slot shows the unobstructed poster/loop with the watch-film CTA in the hero and interactive frame`,
  )
  const filmFrameProof = await proveProbe(page.locator('.film-frame'), `${testCase.name}: the film slot renders`)
  await expectAbsent(page.locator('.film-frame > iframe.live-demo, .film-play, [data-film-play]'), {
    provenBy: filmFrameProof,
    message: `${testCase.name}: no live demo iframe or center play overlay covers the film slot`,
  })
  assert(facts.priceRows >= 3 && facts.struckOfficial, `${testCase.name}: price table lists official prices struck through`)
  assert(
    facts.downloadTriggers === 3 &&
      facts.directDownloadOptions >= 3 &&
      facts.releasesListingLinks === 0 &&
      facts.localeLink &&
      facts.localeLinkVisible,
    `${testCase.name}: direct download path and visible locale switch exist`,
  )
  assert(facts.heroGithub, `${testCase.name}: hero GitHub link lives in the macOS notice line`)
  const dialogTrigger = await proveProbe(page.locator('.hero [data-open-dialog="download-dialog"]'), `${testCase.name}: hero contains the download dialog trigger`)
  await expectAbsent(page.locator('.hero [data-open-dialog="launch-film"]'), {
    provenBy: dialogTrigger,
    message: `${testCase.name}: retired launch-film dialog trigger stays removed`,
  })
  assert(facts.macNoticeVisible, `${testCase.name}: macOS signing warning is visible before download`)
  assert(facts.wordmark === 'Nomi', `${testCase.name}: wordmark renders`)
  assert(
    facts.mediaFrames.length === 1 &&
      facts.mediaFrames.every((frame) => frame.width > frame.height && Math.abs(frame.width / frame.height - 16 / 9) < 0.02),
    `${testCase.name}: the film slot is a bounded 16:9 frame`,
  )
  assert(
    facts.mediaFrames.every((frame) => frame.height <= testCase.viewport.height),
    `${testCase.name}: the film slot never takes more than one screen vertically`,
  )
  assert(browserErrors.length === 0, `${testCase.name}: no page errors`)
  await page.locator('[data-community-qr]').scrollIntoViewIfNeeded()
  const qrImages = page.locator('.qr-card img:visible')
  for (let i = 0, total = await qrImages.count(); i < total; i++) {
    await expect.poll(() => qrImages.nth(i).evaluate((image) => image.complete && image.naturalWidth >= 400)).toBe(true)
  }
  assert(true, `${testCase.name}: visible QR cards load in view`)
  const pageImages = page.locator('main img')
  for (let i = 0, total = await pageImages.count(); i < total; i++) {
    const img = pageImages.nth(i)
    await img.scrollIntoViewIfNeeded()
    await expect.poll(() => img.evaluate((node) => node.complete && node.naturalWidth > 0)).toBe(true)
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.screenshot({ path: path.join(shotsDir, `home-${testCase.name}.png`), fullPage: true })

  assert(await expect(page.locator('[data-github-hero]')).toHaveCount(1).then(() => true, () => false), `${testCase.name}: one hero GitHub CTA exists`)

  if (testCase.name === 'zh-desktop' || testCase.name === 'en-desktop') {
    // 03 段：真实列表视图演示，滚到才挂；挂好后自动播，顶栏字幕跟着拍子走。
    const slot = page.locator('.flow-shot[data-live-demo]')
    await slot.scrollIntoViewIfNeeded()
    await slot.locator('iframe.live-demo.ready').waitFor({ state: 'attached' })
    const listDemo = page.frameLocator('.flow-shot > iframe.live-demo')
    await expect(listDemo.locator('[data-demo="list-view"]')).toHaveCount(1)
    await expect(listDemo.getByRole('status')).not.toBeEmpty()
    await slot.screenshot({ path: path.join(shotsDir, `home-${testCase.name}-list-demo.png`) })
  }

  if (testCase.name === 'zh-desktop') {
    // 真实点击播放已核验的中文整片，不能由循环片或其他样片代替。
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    const play = page.locator('.hero-actions [data-watch-film]')
    const playProof = await proveProbe(play, 'the hero offers full film playback')
    await play.click()
    await page.waitForFunction(() => {
      const video = document.querySelector('.film-video')
      return Boolean(video && !video.paused && video.currentTime > 0.2)
    })
    await expect(page.locator('.film-video')).toHaveAttribute('src', shared.promoFilm['zh-CN'])
    assert(await page.locator('.film-video').evaluate((video) => !video.muted && video.controls), 'promo film plays with sound and controls once the user starts it')
    await expectAbsent(page.locator('.film-frame > iframe.live-demo, [data-film-loop]'), {
      provenBy: playProof, message: 'the loop steps aside once the film is playing',
    })
    await page.locator('.film-video').evaluate((video) => video.pause())

    const pricingNavLink = page.locator('#nav-links a[href="/pricing"]')
    assert((await pricingNavLink.count()) === 1, 'pricing link lives in the desktop top bar')
    await expectAbsent(page.locator('#nav-links a[href="#community"]'), {
      provenBy: await proveProbe(pricingNavLink, 'desktop top bar contains pricing'),
      message: 'community link moved out of the top bar',
    })
    await page.locator('.footer a[href="#community"]').click()
    // 平滑滚动：等二维码真的进了视口，而不是睡一段固定时间。
    // 按页面的实际状态认码卡：群码没过期看群码卡；过期后页面只剩维护者码卡，就看它（不超时、不跳过）。
    const qrSelector = (await page.locator('[data-community-qr]').getAttribute('data-expired')) === 'true' ? '[data-author-qr]' : '#community-qr'
    await page.waitForFunction((selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect()
      return Boolean(rect && rect.top < innerHeight && rect.bottom > 0)
    }, qrSelector)
    const qrInView = await page.locator(qrSelector).evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return rect.top < innerHeight && rect.bottom > 0
    })
    assert(qrInView && new URL(page.url()).hash === '#community', 'footer community link scrolls to the visible QR card (group QR, or the maintainer QR once the group QR has expired)')
    await page.screenshot({ path: path.join(shotsDir, 'home-zh-desktop-community.png') })
  }

  if (testCase.name === 'zh-mobile') {
    const menu = page.getByRole('button', { name: '菜单' })
    await menu.click()
    assert(
      (await menu.getAttribute('aria-expanded')) === 'true' && (await page.locator('#nav-links').isVisible()),
      'mobile menu opens',
    )
    assert((await page.locator('#nav-links a[href="/pricing"]').isVisible()), 'mobile menu shows the pricing link')
    await page.keyboard.press('Escape')
    assert((await menu.getAttribute('aria-expanded')) === 'false', 'mobile menu closes on Escape')
    await page.locator('[data-community-qr] .qr-card').first().scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(shotsDir, 'home-zh-mobile-community.png') })

    await page.locator('.hero .note [data-open-dialog="download-dialog"]').click()
    await page.locator('#download-dialog').waitFor({ state: 'visible' })
    const guideFacts = await page.locator('#download-dialog').evaluate((dialog) => ({
      width: dialog.getBoundingClientRect().width,
      viewportWidth: document.documentElement.clientWidth,
      command: dialog.querySelector('.mac-install-command')?.textContent || '',
      commandFits: (() => {
        const command = dialog.querySelector('.mac-install-command')
        return Boolean(command && command.scrollWidth <= command.clientWidth + 1)
      })(),
      guide: dialog.querySelector('[data-mac-install-guide]')?.textContent || '',
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))
    assert(
      guideFacts.width <= guideFacts.viewportWidth && guideFacts.overflow <= 1 && guideFacts.commandFits,
      'mobile macOS install dialog stays within the viewport',
    )
    assert(
      guideFacts.command.includes('xattr -dr com.apple.quarantine') && guideFacts.guide.includes('官方链接'),
      'mobile macOS install dialog shows the scoped command and official-source qualifier',
    )
    await page.screenshot({ path: path.join(shotsDir, 'home-zh-mobile-mac-install.png') })
    await page.locator('#download-dialog .dialog-close').click()
  }

  await context.close()
}

async function auditNoJavaScript(browser, pathName, locale, claim) {
  const context = await browser.newContext({ javaScriptEnabled: false, locale, viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await page.goto(`${baseUrl}${pathName}`, { waitUntil: 'networkidle' })
  const h1 = (await page.locator('h1').textContent()) || ''
  const downloadTriggers = await page.locator('[data-download-nomi][href="#download-options"]').count()
  const directDownloads = page.locator('[data-direct-download][href*="/releases/latest/download/"]')
  await expectAbsent(page.locator('a[href="https://github.com/aqm857886159/Nomi/releases/latest"]'), {
    provenBy: await proveProbe(directDownloads, 'no-JS page contains direct downloads'),
    message: `${locale}: downloads bypass the Releases listing`,
  })
  const heroGithub = page.locator('[data-github-hero]')
  await expectAbsent(page.locator('[data-open-dialog="launch-film"]'), {
    provenBy: await proveProbe(heroGithub, 'no-JS hero contains the GitHub link'),
    message: `${locale}: hero has no script-dependent film dialog trigger`,
  })
  const posterVisible = await page.locator('.film-frame > img').isVisible()
  const watchFilm = page.locator('.hero-actions [data-watch-film]')
  const filmHref = (await watchFilm.count()) ? await watchFilm.getAttribute('href') : null
  const qrState = (await page.locator('[data-community-qr]').getAttribute('data-expired')) === 'true'
  const qrOk = qrSourcesMatch(await visibleQrSources(page), qrState)
  const business = await page.locator('a[href*="business_inquiry.yml"]').count()
  const installGuide = (await page.locator('.download-fallback [data-mac-install-guide]').textContent()) || ''
  assert(h1.includes(claim), `${locale}: no-JS H1 remains`)
  assert(
    downloadTriggers === 3 && (await directDownloads.count()) >= 3,
    `${locale}: no-JS direct downloads remain without a Releases detour`,
  )
  assert((await heroGithub.count()) === 1 && posterVisible && filmHref === shared.promoFilm[locale], `${locale}: no-JS hero keeps the GitHub path, the poster, and a plain link to the full film`)
  assert(qrOk && business > 0, `${locale}: no-JS QR cards and project paths remain`)
  assert(
    installGuide.includes('xattr -dr com.apple.quarantine') && /official|官方/.test(installGuide),
    `${locale}: no-JS macOS recovery stays available and source-qualified`,
  )
  await context.close()
}

async function auditReducedMotion(browser) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    viewport: { width: 1440, height: 1000 },
  })
  const page = await context.newPage()
  // 等 load 不等 networkidle：宽屏会在 load 之后再挂活演示 iframe，networkidle 偶尔等不到（本机 5 次挂 3 次，全在这一步），
  // 而这里断言的只是循环底片不开播和各段高度，都在整页脚本跑完（load）时就定了。
  await page.goto(`${baseUrl}/`, { waitUntil: 'load' })
  // 减少动效档下循环底片根本不开播（client.mjs），整页加载完立刻就能断言，不用等。
  const facts = await page.evaluate(() => ({
    loopPlaying: Array.from(document.querySelectorAll('video[data-film-loop]')).some((video) => !video.paused),
    sectionHeights: Array.from(document.querySelectorAll('main section')).map(
      (section) => section.getBoundingClientRect().height,
    ),
  }))
  assert(!facts.loopPlaying, 'reduced motion: the film loop never autoplays')
  assert(
    facts.sectionHeights.every((height) => height > 0),
    'reduced motion: every section keeps layout',
  )
  await page.screenshot({ path: path.join(shotsDir, 'home-reduced-motion.png'), fullPage: true })
  await context.close()
}

async function auditBlockedMedia(browser) {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 1000 } })
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort())
  await context.route(/\/(?:assets\/video|clips)\//, (route) => route.abort())
  const page = await context.newPage()
  await page.goto(`${baseUrl}/en/`, { waitUntil: 'networkidle' })
  const facts = await page.evaluate(() => ({
    h1: document.querySelector('h1')?.textContent || '',
    download: Boolean(document.querySelector('[data-download-nomi]')),
    business: Boolean(document.querySelector('a[href*="business_inquiry.yml"]')),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))
  assert(
    facts.h1.includes('Pro-grade AI video canvas.') && facts.download,
    'blocked media: claim and primary action remain',
  )
  assert(
    qrSourcesMatch(await visibleQrSources(page), isExpired(shared.groupQr.expires)) && facts.business,
    'blocked media: community and project paths remain',
  )
  assert(facts.overflow <= 1, 'blocked media: layout remains stable')
  await page.screenshot({ path: path.join(shotsDir, 'home-blocked-media.png'), fullPage: true })
  await context.close()
}

// 模拟安装包的附件响应。中断导航会把页面留在错误页，无法判断下载时安装指引是否仍在。
async function expectInstallerDownload(page, url, platform) {
  const filename = path.basename(new URL(url).pathname)
  await page.route(url, (route) => route.fulfill({
    contentType: 'application/octet-stream',
    headers: { 'Content-Disposition': 'attachment; filename="' + filename + '"' },
    body: 'installer fixture',
  }), { times: 1 })
  const requested = page.waitForEvent('download')
  await page.locator('[data-download-nomi]').first().click()
  const download = await requested
  assert(download.url() === url && download.suggestedFilename() === filename,
    platform + ' click starts the correct installer download')
  expect(await download.failure()).toBeNull()
}

async function auditDirectDownloads(browser) {
  const windowsContext = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } })
  await windowsContext.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'Win32' })
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, get: () => undefined })
  })
  const windowsPage = await windowsContext.newPage()
  const windowsUrl = 'https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe'
  await windowsPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await windowsPage.waitForFunction((url) => document.querySelector('[data-download-nomi]')?.href === url, windowsUrl)
  assert(
    (await windowsPage.locator('[data-download-nomi]').first().getAttribute('href')) === windowsUrl,
    'Windows download button resolves directly to the x64 installer',
  )
  await expectInstallerDownload(windowsPage, windowsUrl, 'Windows')
  await windowsContext.close()

  // 伪装 Mac 时连 userAgent 一起换：在 Windows 机器上跑时，真实 UA 里的 Windows 会先命中 Windows 分支。
  const macUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
  const armContext = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 }, userAgent: macUserAgent })
  await armContext.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'MacIntel' })
    Object.defineProperty(navigator, 'userAgentData', {
      configurable: true,
      get: () => ({ getHighEntropyValues: async () => ({ architecture: 'arm' }) }),
    })
  })
  const armPage = await armContext.newPage()
  await armPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  const armUrl = 'https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg'
  await armPage.waitForFunction((url) => document.querySelector('[data-download-nomi]')?.href === url, armUrl)
  assert(
    (await armPage.locator('[data-download-nomi]').first().getAttribute('href')) === armUrl,
    'Apple silicon download button resolves directly to the arm64 installer',
  )
  await expectInstallerDownload(armPage, armUrl, 'Apple silicon')
  await expect(armPage.locator('#download-dialog[data-started] [data-mac-install-guide] ol')).toBeVisible()
  await armPage.screenshot({ path: path.join(shotsDir, 'home-mac-install-guide.png') })
  await armContext.close()

  const ambiguousContext = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 }, userAgent: macUserAgent })
  await ambiguousContext.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'MacIntel' })
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, get: () => undefined })
  })
  const ambiguousPage = await ambiguousContext.newPage()
  await ambiguousPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  const beforeClick = ambiguousPage.url()
  await ambiguousPage.locator('[data-download-nomi]').first().click()
  await ambiguousPage.locator('#download-dialog').waitFor({ state: 'visible' })
  assert(ambiguousPage.url() === beforeClick, 'unknown Mac architecture keeps the user on the homepage')
  assert(
    (await ambiguousPage.locator('#download-dialog [data-direct-download]').count()) === 3,
    'unknown Mac architecture shows three direct installer choices in-page',
  )
  const macGuide = (await ambiguousPage.locator('#download-dialog [data-mac-install-guide]').textContent()) || ''
  assert(
    macGuide.includes('xattr -dr com.apple.quarantine') && macGuide.includes('官方链接'),
    'download chooser includes safe macOS first-launch recovery',
  )
  await ambiguousPage.screenshot({ path: path.join(shotsDir, 'home-download-chooser.png') })
  await ambiguousContext.close()
}

async function auditLocalePreference(browser) {
  const hintAt = (page) => page.locator('[data-locale-hint]')
  const isHintVisible = (page) => hintAt(page).evaluate((node) => !node.hidden)

  // 没存过选择：看浏览器首选语言，只出提示、从不自动跳转
  const englishContext = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 } })
  const englishPage = await englishContext.newPage()
  await englishPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  assert(new URL(englishPage.url()).pathname === '/', 'English browser preference never redirects the default route')
  assert(await isHintVisible(englishPage), 'English browser without a saved choice sees the language hint')
  // 点提示条的叉：记下当前页语言，之后不再提示
  await englishPage.locator('[data-locale-hint-close]').click()
  assert(!(await isHintVisible(englishPage)), 'closing the hint hides it')
  await englishPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  assert(!(await isHintVisible(englishPage)), 'a closed hint stays hidden on the next visit')
  await englishContext.close()

  // 已保存的选择优先于浏览器语言：英文浏览器存了英文，打开中文首页仍提示；存了中文则不提示
  const savedContext = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 } })
  await savedContext.addInitScript(() => localStorage.setItem('nomi_locale', 'en'))
  const savedPage = await savedContext.newPage()
  await savedPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  assert(new URL(savedPage.url()).pathname === '/', 'a saved English choice does not redirect the Chinese home either')
  assert(await isHintVisible(savedPage), 'a saved choice that differs from the page language shows the hint')
  await savedContext.close()

  const savedZhContext = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 } })
  await savedZhContext.addInitScript(() => localStorage.setItem('nomi_locale', 'zh-CN'))
  const savedZhPage = await savedZhContext.newPage()
  await savedZhPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  assert(!(await isHintVisible(savedZhPage)), 'a saved Chinese choice beats the English browser language')
  await savedZhContext.close()

  // 浏览器语言列表取第一个
  const priorityContext = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await priorityContext.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US', 'zh-CN'] })
  })
  const priorityPage = await priorityContext.newPage()
  await priorityPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  assert(new URL(priorityPage.url()).pathname === '/', 'the first browser language does not redirect')
  assert(await isHintVisible(priorityPage), 'the first supported browser language decides the hint')
  await priorityContext.close()

  const directContext = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } })
  const directPage = await directContext.newPage()
  await directPage.goto(`${baseUrl}/en/#community`, { waitUntil: 'networkidle' })
  assert(new URL(directPage.url()).pathname === '/en/', 'a direct English URL is never overridden by browser language')
  const localeLink = directPage.locator('[data-locale-choice="zh-CN"]').first()
  assert((await localeLink.getAttribute('href')) === '/#community', 'language switch preserves the current section')
  await directContext.close()
}

const browser = await chromium.launch({ headless: true })
try {
  for (const testCase of cases) await auditStandardCase(browser, testCase)
  await auditNoJavaScript(browser, '/', 'zh-CN', '不收订阅费的')
  await auditNoJavaScript(browser, '/en/', 'en', 'Pro-grade AI video canvas.')
  await auditReducedMotion(browser)
  await auditBlockedMedia(browser)
  await auditDirectDownloads(browser)
  await auditLocalePreference(browser)
  console.log('\nMARKETING HOME VISUAL PASS')
} finally {
  await browser.close()
  await new Promise((resolve) => server.close(resolve))
}
