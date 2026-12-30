#!/usr/bin/env node
// GitHub 首页那张会动的大图：打开随包片子「冬禾护手霜」，先在画布上看产品图和照它拍的三段画面，再到剪辑页看成片。
// 界面变了就重跑一遍，不手截：
//
//   node tests/ux/readme-hero.record.mjs                 中英、宽屏和手机共四张
//   node tests/ux/readme-hero.record.mjs --only=en-phone  只重拍一张
//
// 拍的是应用自己的页面（vite 起的渲染层，无头浏览器打开），项目由 firstFilmProject.ts 摆，和用户第一次打开看到的是同一份。
// 不起桌面窗口，不联网，不调模型。逐格截图：先把视频拨到那一格、等画面到了再截，所以每次拍出来都一样。
// 需要本机装了 Chrome：Playwright 自带的 Chromium 不解 H.264。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { stationTimeout } from './_station-budget.mjs'

const require = createRequire(import.meta.url)
const FFMPEG = require('ffmpeg-static')
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const OUT = path.join(repoRoot, 'docs/assets/readme')
const FPS = 12
const FILM_FPS = 30
const MAX_BYTES = 3 * 1024 * 1024

// 手机上一屏只有三百多像素宽：窗口开窄一点，四张卡摆成两排，缩小以后还认得出是什么。
const SCREENS = {
  wide: { width: 1000, height: 680, scale: 1.6, grid: null, quality: 74 },
  phone: { width: 640, height: 720, scale: 1.2, grid: { columns: 2, x: 430, y: 570 }, quality: 74 },
}
const LOCALES = { zh: 'zh-CN', en: 'en' }

const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7).split(',')
const jobs = Object.keys(LOCALES).flatMap((lang) => Object.keys(SCREENS).map((screen) => ({ id: `${lang}-${screen}`, lang, screen })))
  .filter((job) => !only || only.includes(job.id))
if (!jobs.length) throw new Error(`--only 只认 zh-wide / zh-phone / en-wide / en-phone，收到 ${only}`)

const server = await createServer({ root: repoRoot, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chromium.launch({ channel: 'chrome', headless: true })

/** 建好那份项目，返回它的 id。素材直接指向仓里的文件：浏览器里没有主进程替它写进项目。 */
const createFilmProject = (page, locale, grid) => page.evaluate(async ({ locale, grid, origin }) => {
  const { LOCALE_STORAGE_KEY } = await import('/src/i18n/index.ts')
  localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  const store = await import('/src/workbench/library/localProjectStore.ts')
  const { buildFirstFilmContent } = await import('/src/workbench/onboarding/firstFilmProject.ts')
  const { FIRST_FILM_MEDIA, FIRST_FILM_NAME, FIRST_FILM_STILLS } = await import('/electron/shared/firstFilm.ts')
  const url = (file) => `${origin}/resources/first-film/${file}`
  const stills = { product: FIRST_FILM_MEDIA.product.file, shot1: FIRST_FILM_STILLS.shots[0], shot2: FIRST_FILM_STILLS.shots[1], shot3: FIRST_FILM_STILLS.shots[2] }
  const assets = Object.fromEntries(Object.entries(FIRST_FILM_MEDIA).map(([key, media]) =>
    [key, { url: url(media.file), ...(stills[key] ? { thumbnailUrl: url(stills[key]) } : {}) }]))
  const content = buildFirstFilmContent(assets, locale)
  if (grid) content.generationCanvas.nodes = content.generationCanvas.nodes.map((node, index) => ({
    ...node, position: { x: (index % grid.columns) * grid.x, y: Math.floor(index / grid.columns) * grid.y },
  }))
  const project = await store.createLocalProject(FIRST_FILM_NAME[locale])
  await store.saveLocalProject(project.id, { ...project.payload, ...content }, undefined, { previousRecord: project, expectedRootPath: project.rootPath })
  return project.id
}, { locale, grid, origin })

const showPage = (page, mode) => page.evaluate(async (mode) => {
  (await import('/src/workbench/workbenchStore.ts')).useWorkbenchStore.getState().setWorkspaceMode(mode)
}, mode)

/** 页面上看得见的视频都停在该停的那一格，画面真的到了才返回。 */
const settleVideos = (page) => page.evaluate(async () => {
  const videos = [...document.querySelectorAll('video')].filter((video) => video.getBoundingClientRect().width > 40)
  await Promise.all(videos.map((video) => (video.seeking || video.readyState < 2
    ? new Promise((resolve) => { video.addEventListener('seeked', resolve, { once: true }); setTimeout(resolve, 1500) })
    : null)))
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
})

async function record({ id, lang, screen }) {
  const { width, height, scale, grid, quality } = SCREENS[screen]
  const frames = makeTempDir(`nomi-readme-hero-${id}-`)
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: scale, locale: LOCALES[lang], colorScheme: 'dark',
  })
  const page = await context.newPage()
  await page.goto(origin)
  await page.locator('[data-first-film]').waitFor({ timeout: stationTimeout({ operations: 6 }) })
  const projectId = await createFilmProject(page, LOCALES[lang], grid)
  await page.goto(`${origin}/?film=1#/studio?projectId=${projectId}`)
  await page.locator('.react-flow [data-node-id="first-film-shot-3"] img').waitFor({ timeout: stationTimeout({ operations: 4 }) })
  await page.waitForTimeout(3000)

  let count = 0
  const snap = async (times = 1) => {
    const shot = path.join(frames, `${String(count).padStart(4, '0')}.png`)
    await page.screenshot({ path: shot })
    count += 1
    for (let i = 1; i < times; i += 1, count += 1) fs.copyFileSync(shot, path.join(frames, `${String(count).padStart(4, '0')}.png`))
  }

  // 一、画布：产品图在左，三段画面都照着它拍。指到哪张，哪张就放起来。
  await showPage(page, 'generation')
  const press = async (key) => page.getByRole('button', { exact: true, name: await page.evaluate(async (key) =>
    (await import('/src/i18n/index.ts')).default.t(`generationCommon.navigation.${key}`), key) }).first().click()
  await press('fitView')
  if (grid) {
    // 缩到四成以下，画布上的视频只显示封面、不播放：指着顶边滚三格放大，上面那排不会被推出去。
    await page.waitForTimeout(800)
    await page.mouse.move(width / 2, 52)
    for (let i = 0; i < 3; i += 1) { await page.mouse.wheel(0, -46); await page.waitForTimeout(300) }
  }
  await page.mouse.move(2, height - 2)
  await page.waitForTimeout(1500)
  await snap(FPS)
  for (const [shot, from] of [[1, 0.9], [2, 1.5], [3, 0]]) {
    await page.locator(`.react-flow [data-node-id="first-film-shot-${shot}"]`).hover()
    const video = page.locator(`.react-flow [data-node-id="first-film-shot-${shot}"] video`)
    await video.waitFor()
    await video.evaluate((element) => { element.pause(); element.play = () => Promise.resolve() })
    for (let i = 0; i < FPS * 1.2; i += 1) {
      await video.evaluate((element, time) => { element.currentTime = time }, from + i / FPS)
      await settleVideos(page)
      await snap()
    }
  }

  // 二、剪辑页：从挤霜那一镜放到结尾那句大字。
  await page.mouse.move(2, height - 2)
  await showPage(page, 'preview')
  await page.waitForTimeout(4000)
  const { from, to } = await page.evaluate(async () => {
    const { FIRST_FILM_SHOTS, FIRST_FILM_FRAMES } = await import('/electron/shared/firstFilm.ts')
    return { from: FIRST_FILM_SHOTS[0].frames, to: FIRST_FILM_FRAMES - 1 }
  })
  for (let frame = from; frame <= to; frame += FILM_FPS / FPS) {
    await page.evaluate(async (frame) => {
      (await import('/src/workbench/workbenchStore.ts')).useWorkbenchStore.getState().setTimelinePlayhead(frame)
    }, Math.round(frame))
    await page.waitForTimeout(60)
    await settleVideos(page)
    await snap()
  }
  await context.close()

  const file = path.join(OUT, lang, screen === 'wide' ? 'hero.webp' : 'hero-phone.webp')
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-framerate', String(FPS), '-i', path.join(frames, '%04d.png'),
    '-c:v', 'libwebp_anim', '-quality', String(quality), '-compression_level', '6', '-loop', '0', file])
  const bytes = fs.statSync(file).size
  console.log(`${path.relative(repoRoot, file)}  ${count} 格  ${(bytes / 1024 / 1024).toFixed(2)} MB`)
  if (bytes > MAX_BYTES) throw new Error(`${path.relative(repoRoot, file)} 超过 3 MB，GitHub 上会加载得很慢`)
}

try {
  for (const job of jobs) await record(job)
} finally {
  await browser.close()
  await server.close()
  cleanupTestTemp()
}
