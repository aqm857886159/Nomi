#!/usr/bin/env node
// GitHub 首页那张会动的大图：打开随包片子「冬禾护手霜」，先在画布上看产品图和照它拍的三段画面，再到剪辑页看成片。
// 界面变了就重跑一遍，不手截：
//
//   node tests/ux/readme-hero.record.mjs                 中英、宽屏和手机共四张，加首屏顶上的标志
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

// columns 是四张卡排几列：宽屏一排放完，窗口收矮，四张卡就占满画面；手机上一屏只有三百多像素宽，窗口开窄、排成两排。
const SCREENS = {
  wide: { width: 1080, height: 620, scale: 1.5, columns: 4, quality: 74 },
  phone: { width: 640, height: 720, scale: 1.2, columns: 2, quality: 74 },
}
/** 卡和卡之间留多少（画布上的单位），排紧了连线还看得见。 */
const CARD_GAP = { x: 36, y: 50 }
/** 卡片至少占画面高度的几成。少了就是画布空了一大片，直接报错，不出图。 */
const MIN_CARD_SHARE = 0.6
const LOCALES = { zh: 'zh-CN', en: 'en' }

const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7).split(',')
const jobs = [
  { id: 'brand', run: recordBrand },
  ...Object.keys(LOCALES).flatMap((lang) => Object.keys(SCREENS).map((screen) => ({ id: `${lang}-${screen}`, lang, screen, run: record }))),
]
const chosen = jobs.filter((job) => !only || only.includes(job.id))
if (!chosen.length) throw new Error(`--only 只认 ${jobs.map((job) => job.id).join(' / ')}，收到 ${only}`)

const server = await createServer({ root: repoRoot, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chromium.launch({ channel: 'chrome', headless: true })

/** 建好那份项目，返回它的 id。素材直接指向仓里的文件：浏览器里没有主进程替它写进项目。 */
const createFilmProject = (page, locale) => page.evaluate(async ({ locale, origin }) => {
  const { LOCALE_STORAGE_KEY } = await import('/src/i18n/index.ts')
  localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  // 没选过主题时应用按钟点换亮暗：不钉住，白天跑和晚上跑拍出来就不一样。
  ;(await import('/src/theme/colorScheme.ts')).persistColorScheme('dark')
  const store = await import('/src/workbench/library/localProjectStore.ts')
  const { buildFirstFilmContent } = await import('/src/workbench/onboarding/firstFilmProject.ts')
  const { FIRST_FILM_MEDIA, FIRST_FILM_NAME, FIRST_FILM_STILLS } = await import('/electron/shared/firstFilm.ts')
  const url = (file) => `${origin}/resources/first-film/${file}`
  const stills = { product: FIRST_FILM_MEDIA.product.file, shot1: FIRST_FILM_STILLS.shots[0], shot2: FIRST_FILM_STILLS.shots[1], shot3: FIRST_FILM_STILLS.shots[2] }
  const assets = Object.fromEntries(Object.entries(FIRST_FILM_MEDIA).map(([key, media]) =>
    [key, { url: url(media.file), ...(stills[key] ? { thumbnailUrl: url(stills[key]) } : {}) }]))
  const content = buildFirstFilmContent(assets, locale)
  const project = await store.createLocalProject(FIRST_FILM_NAME[locale])
  await store.saveLocalProject(project.id, { ...project.payload, ...content }, undefined, { previousRecord: project, expectedRootPath: project.rootPath })
  return project.id
}, { locale, origin })

/** 照卡片真实的大小把四张排紧，走的是拖卡片那个动作。 */
const packCards = (page, columns) => page.evaluate(async ({ columns, gap }) => {
  const { useGenerationCanvasStore } = await import('/src/workbench/generationCanvas/store/generationCanvasStore.ts')
  const { nodes, moveNodes } = useGenerationCanvasStore.getState()
  const sizes = nodes.map((node) => { const { offsetWidth, offsetHeight } = document.querySelector(`.react-flow [data-node-id="${node.id}"]`); return { width: offsetWidth, height: offsetHeight } })
  const row = Math.max(...sizes.map((size) => size.height)) + gap.y
  const columnWidths = Array.from({ length: columns }, (_, column) => Math.max(...sizes.filter((_, index) => index % columns === column).map((size) => size.width)))
  moveNodes(nodes.map((node, index) => ({
    nodeId: node.id,
    position: {
      x: columnWidths.slice(0, index % columns).reduce((sum, width) => sum + width + gap.x, 0),
      y: Math.floor(index / columns) * row,
    },
  })))
}, { columns, gap: CARD_GAP })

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

/** 首屏顶上的标志：软件里那个 NomiBrand 组件，亮暗各一张，底是透明的。 */
async function recordBrand() {
  const temp = makeTempDir('nomi-readme-brand-')
  for (const [colorScheme, name] of [['light', 'nomi.webp'], ['dark', 'nomi-dark.webp']]) {
    const context = await browser.newContext({ deviceScaleFactor: 6 })
    const page = await context.newPage()
    await page.goto(`${origin}/design-lab.html?screen=primitives-surfaces&frame=1&state=ps-14-identity&scheme=${colorScheme}`)
    const brand = page.locator('.nomi-brand').first()
    await brand.waitFor({ timeout: stationTimeout({ operations: 6 }) })
    await page.evaluate(() => document.fonts.ready)
    await page.addStyleTag({ content: '* { background: transparent !important }' })
    const shot = path.join(temp, `${colorScheme}.png`)
    await brand.screenshot({ path: shot, omitBackground: true })
    await context.close()
    const file = path.join(OUT, name)
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', shot, '-c:v', 'libwebp', '-lossless', '1', '-pix_fmt', 'bgra', file])
    console.log(`${path.relative(repoRoot, file)}  ${fs.statSync(file).size} 字节`)
  }
}

/**
 * 用滚轮把四张卡放大到占满画布（滚轮以指针为中心缩放，所以指针要放在算出来的那一点上）。
 * 返回卡片占了画面高度的几成。
 */
async function fillCanvas(page, { width, height }) {
  const measure = () => page.evaluate(() => {
    const union = (elements) => elements.map((element) => element.getBoundingClientRect()).reduce((all, box) => ({
      left: Math.min(all.left, box.left), top: Math.min(all.top, box.top), right: Math.max(all.right, box.right), bottom: Math.max(all.bottom, box.bottom),
    }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity })
    return { cards: union([...document.querySelectorAll('.react-flow [data-node-id^="first-film-"]')]), canvas: union([...document.querySelectorAll('.react-flow')]) }
  })
  // 上面留给卡片的名字，下面留给工具条。
  const room = { side: 16, top: 26, bottom: 58 }
  let { cards, canvas } = await measure()
  for (let i = 0; i < 4; i += 1) {
    const box = { left: canvas.left + room.side, right: Math.min(canvas.right, width) - room.side, top: canvas.top + room.top, bottom: Math.min(canvas.bottom, height) - room.bottom }
    const zoom = Math.min((box.right - box.left) / (cards.right - cards.left), (box.bottom - box.top) / (cards.bottom - cards.top))
    if (Math.abs(zoom - 1) < 0.004) break
    // 指针停在 p，放大 k 倍后中心从 c 到 p + k(c - p)；要它落在 t，p 就是 (t - kc) / (1 - k)。落在画布外就贴边。
    const pointer = (from, to, low, high) => Math.min(high, Math.max(low, (to - zoom * from) / (1 - zoom)))
    await page.mouse.move(
      pointer((cards.left + cards.right) / 2, (box.left + box.right) / 2, canvas.left + 4, canvas.right - 4),
      pointer((cards.top + cards.bottom) / 2, (box.top + box.bottom) / 2, canvas.top + 4, canvas.bottom - 4),
    )
    await page.mouse.wheel(0, -Math.log2(zoom) / 0.002)
    await page.waitForTimeout(500)
    ;({ cards } = await measure())
  }
  return (Math.min(cards.bottom, height) - cards.top) / height
}

async function record({ id, lang, screen }) {
  const { width, height, scale, columns, quality } = SCREENS[screen]
  const frames = makeTempDir(`nomi-readme-hero-${id}-`)
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: scale, locale: LOCALES[lang],
  })
  const page = await context.newPage()
  await page.goto(origin)
  await page.locator('[data-first-film]').waitFor({ timeout: stationTimeout({ operations: 6 }) })
  const projectId = await createFilmProject(page, LOCALES[lang])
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
  await packCards(page, columns)
  await press('fitView')
  await page.waitForTimeout(800)
  const share = await fillCanvas(page, { width, height })
  if (share < MIN_CARD_SHARE) throw new Error(`${id}：卡片只占画面高度的 ${Math.round(share * 100)}%，画布空得太多`)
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
  console.log(`${path.relative(repoRoot, file)}  卡片占高 ${Math.round(share * 100)}%  ${count} 格  ${(bytes / 1024 / 1024).toFixed(2)} MB`)
  if (bytes > MAX_BYTES) throw new Error(`${path.relative(repoRoot, file)} 超过 3 MB，GitHub 上会加载得很慢`)
}

try {
  for (const job of chosen) await job.run(job)
} finally {
  await browser.close()
  await server.close()
  cleanupTestTemp()
}
