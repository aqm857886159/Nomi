import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
// 片段还挂在网页链接上时点「导出 MP4」——R13 零额度真机走查，用登记过的真素材。
// 2026-12-23 实测旧代码：时间轴 4 秒，成片 5.25 秒、没有声音，却报「已导出」；链接失效只说「导出失败」。
//
//   ① 视频和配乐都是网页链接、打开项目时没存下来：点导出就存好，成片画面、声音、时间轴一样长，配乐真的听得到；
//      同一条地址只取一遍；再导一次一遍都不取。
//   ② 全在本机：一遍都不取，成片同样三个数一样长（本机素材不许被重新下载）。
//   ③ 链接死了、本机文件被删：不出成片、不建任务，一次点名全部，中英各一份。
//
// 用法：pnpm run build && node tests/ux/export-web-media.walk.mjs [--only <情形>]
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import ffprobe from '@ffprobe-installer/ffprobe'
import { launchNomiApp } from './_launchApp.mjs'
import { screenshotSettled } from './_assert.mjs'
import { switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'
import { requireRealMediaAssets } from './fixtures/realMedia.mjs'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
const outDir = walkEvidenceDir()
const root = makeTempDir('nomi-export-web-media-')
const video = requireRealMediaAssets(['video-canvas-follow-hand-1080p15']).assets.get('video-canvas-follow-hand-1080p15').file
const music = path.join(root, 'music.m4a')
execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', video, '-vn', '-c:a', 'copy', music])

const MIN = JSON.parse(fs.readFileSync(new URL('../../electron/shared/mainWindowSize.json', import.meta.url), 'utf8'))
const FPS = 24, CLIP_FRAMES = 96, SECONDS = CLIP_FRAMES / FPS
const ID = 'export-web-media'
const local = (name) => `nomi-local://asset/${ID}/assets/imported/${name}`
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null

let passed = 0
function check(ok, label, detail) {
  if (!ok) throw new Error(`WALK FAIL: ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  passed += 1
  console.log(`  ✓ ${label}`)
}

/** 片段：[编号, 类型, 名字, 地址, 画布上还有没有来源节点]。视频自己的声音关掉，成片里听到的只能是配乐。 */
function seedWorld(rootDir, clips) {
  const nodes = clips.filter(([, , , , onCanvas]) => onCanvas).map(([id, type, title, url], index) => ({
    id: `n-${id}`, kind: type, categoryId: 'shots', title, position: { x: 160 + index * 420, y: 160 }, status: 'success',
    result: { id: `r-${id}`, type, url, createdAt: 1 },
  }))
  const track = (type) => ({
    id: `${type}Track`, type, label: type,
    clips: clips.filter(([, clipType]) => clipType === type).map(([id, , label, url], index) => ({
      id: `c-${id}`, type, sourceNodeId: `n-${id}`, label, url, startFrame: index * CLIP_FRAMES, endFrame: (index + 1) * CLIP_FRAMES,
      frameCount: 360, offsetStartFrame: 0, offsetEndFrame: 360 - CLIP_FRAMES, ...(type === 'video' ? { audio: { muted: true } } : {}),
    })),
  })
  return buildWorld({ rootDir, builtinSeeds: false, projects: [{ id: ID, name: '网页片段导出', payload: {
    timeline: { version: 1, fps: FPS, scale: 4, playheadFrame: 0, textClips: [], transitions: [], tracks: ['image', 'video', 'audio'].map(track) },
    generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } },
  } }] })
}

function measure(file) {
  const { streams } = JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-show_entries', 'stream=codec_type,start_time,duration', '-of', 'json', file], { encoding: 'utf8' }))
  const seconds = (type) => { const one = streams.find((stream) => stream.codec_type === type); return one ? Number(one.start_time) + Number(one.duration) : null }
  const loudness = spawnSync(ffmpeg, ['-hide_banner', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
  return { 画面: seconds('video'), 声音: seconds('audio'), 平均响度: Number(/mean_volume: (-?[\d.]+) dB/.exec(loudness)?.[1] ?? Number.NEGATIVE_INFINITY) }
}

async function until(label, read) {
  const end = Date.now() + stationTimeout({ operations: 4 })
  while (!read()) {
    if (Date.now() > end) throw new Error(`WALK FAIL: 等不到「${label}」`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

async function scene(name, { locale = 'zh-CN', clips, whileOpening, whileExporting }, steps) {
  if (only && only !== name) return
  console.log(`\n${name}`)
  let status = whileOpening
  const taken = []
  const server = http.createServer((req, res) => {
    // 只数主进程：页面自己也会拿网页地址去放，那不是「存到本机」。
    if (!String(req.headers['user-agent'] ?? '').includes('Electron')) taken.push(req.url)
    if (status !== 200) { res.writeHead(status); res.end(); return }
    const file = req.url.startsWith('/music') ? music : video
    res.writeHead(200, { 'Content-Type': file === music ? 'audio/mp4' : 'video/mp4', 'Content-Length': fs.statSync(file).size })
    fs.createReadStream(file).pipe(res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  const seeded = clips(origin)
  const world = seedWorld(path.join(root, name), seeded)
  const home = world.projects[0].lastKnownRootPath, imported = path.join(home, 'assets', 'imported')
  fs.mkdirSync(imported, { recursive: true })
  fs.copyFileSync(video, path.join(imported, 'video.mp4'))
  fs.copyFileSync(music, path.join(imported, 'music.m4a'))
  const { app, win } = await launchNomiApp({
    name: `export-web-media-${name}`, world, viewportSize: { width: 1440, height: 900 }, settleMs: 1500,
    initialLocalStorage: {
      'nomi:locale:v1': locale, 'nomi-color-scheme': 'light',
      'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
    },
    args: ['--no-proxy-server'],
    env: {
      NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: origin,
      HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1',
    },
  })
  try {
    const card = win.locator('[data-project-card="true"]').first()
    await card.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await card.hover()
    await card.getByRole('button', { name: /继续创作|Continue/ }).first().click()
    await switchWorkspace(win, 'preview')
    // 导出按钮在顶栏，比预览先画出来；接它的是预览，舞台出来了才接得住。
    await win.locator('.workbench-preview-player__stage').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    // 打开项目时那一轮先走完，再换链接的死活：不然分不清是打开时存的，还是导出时存的。
    const onCanvas = [...new Set(seeded.filter(([, , , url, node]) => node && url.startsWith(origin)).map(([, , , url]) => url.slice(origin.length)))]
    await until('打开项目时来取过一轮', () => onCanvas.every((url) => taken.includes(url)))
    const button = win.locator('[data-export-busy]').first()
    const exports = path.join(home, 'exports')
    const films = () => (fs.existsSync(exports) ? fs.readdirSync(exports).filter((file) => file.endsWith('.mp4')) : [])
    const exportFilm = async () => {
      taken.length = 0
      status = whileExporting
      await win.locator('[data-export-busy="false"]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
      await win.evaluate(() => {
        window.__nomiExportWasBusy = false
        new MutationObserver((_changes, self) => {
          if (!document.querySelector('[data-export-busy="true"]')) return
          window.__nomiExportWasBusy = true
          self.disconnect()
        }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-export-busy'] })
      })
      await button.click()
      await win.waitForFunction(
        () => window.__nomiExportWasBusy && document.querySelector('[data-export-busy="false"]'),
        undefined, { timeout: stationTimeout({ operations: 12 }) },
      )
    }
    await steps({
      win, exportFilm, films, taken,
      measure: (file) => measure(path.join(exports, file)),
      jobs: () => fs.readdirSync(path.join(home, '.nomi'), { recursive: true }).filter((file) => String(file).endsWith('job.json')),
      shot: (label) => screenshotSettled(win, { path: path.join(outDir, `${name}-${label}.png`) }),
    })
  } catch (error) {
    await win.screenshot({ path: path.join(outDir, `${name}-failure.png`) }).catch(() => {})
    throw error
  } finally {
    await app.close().catch(() => {})
    server.closeAllConnections()
    server.close()
  }
}

/** 时间轴、画面流、声音流三个数对齐（差不到一帧），而且配乐真的有声响。 */
function checkFilm(got, label) {
  const near = (value) => value !== null && Math.abs(value - SECONDS) < 1 / FPS
  check(near(got.画面), `${label}：画面和时间轴一样长（${got.画面} / ${SECONDS} 秒）`, got)
  check(near(got.声音), `${label}：声音和时间轴一样长（${got.声音} / ${SECONDS} 秒）`, got)
  check(got.平均响度 > -60, `${label}：配乐听得到（平均 ${got.平均响度} dB）`, got)
}

try {
  await scene('web', {
    whileOpening: 503, whileExporting: 200,
    clips: (origin) => [['video', 'video', '镜头一', `${origin}/video.mp4`, true], ['music', 'audio', '配乐', `${origin}/music.m4a`, true]],
  }, async ({ exportFilm, films, taken, measure: read, shot }) => {
    await exportFilm()
    check(films().length === 1, '网页片段：点一次就导出了成片', films())
    checkFilm(read(films()[0]), '网页片段')
    check([...taken].sort().join() === '/music.m4a,/video.mp4', '导出时每条地址只取一遍', taken)
    await shot('exported')
    await exportFilm()
    check(films().length === 2 && taken.length === 0, '再导一次：一遍都不取', taken)
  })

  await scene('local', {
    whileOpening: 200, whileExporting: 200,
    clips: () => [['video', 'video', '镜头一', local('video.mp4'), true], ['music', 'audio', '配乐', local('music.m4a'), true]],
  }, async ({ exportFilm, films, taken, measure: read }) => {
    await exportFilm()
    check(films().length === 1, '全在本机：导出了成片', films())
    checkFilm(read(films()[0]), '全在本机')
    check(taken.length === 0, '全在本机：一遍都不取', taken)
  })

  const LONG = '雨夜书店门口她回头看了一眼路灯下的人影然后慢慢推门走进去'
  const broken = (origin) => [
    ...Array.from({ length: 6 }, (_, index) => [`v${index}`, 'video', `${LONG} ${index + 1}`, `${origin}/video${index}.mp4`, true]),
    ['orphan', 'video', '来源已删的那段', `${origin}/orphan.mp4`, false],
    ['lost', 'video', '车站', local('deleted.mp4'), true],
    ['music', 'audio', '配乐', `${origin}/music.m4a`, true],
  ]
  const says = {
    'zh-CN': [
      `${Array.from({ length: 6 }, (_, index) => `「雨夜书店门口她回头看…门走进去 ${index + 1}」`).join('、')}的视频链接已失效，这次没有开始。到画布重新生成或换掉，再来一次。`,
      '「来源已删的那段」的视频链接已失效，这次没有开始。在时间轴换掉，再来一次。',
      '「车站」的视频文件在本机找不到了，这次没有开始。到画布重新生成或换掉，再来一次。',
      '「配乐」的音频链接已失效，这次没有开始。到画布重新生成或换掉，再来一次。',
    ],
    en: [
      `${Array.from({ length: 6 }, (_, index) => `雨夜书店门口她回头看…门走进去 ${index + 1}`).join(', ')}: the video link has expired, so this didn't start. Regenerate or replace on the canvas, then try again.`,
      "来源已删的那段: the video link has expired, so this didn't start. Replace on the timeline, then try again.",
      "车站: the video file is no longer on this computer, so this didn't start. Regenerate or replace on the canvas, then try again.",
      "配乐: the audio link has expired, so this didn't start. Regenerate or replace on the canvas, then try again.",
    ],
  }
  for (const locale of ['zh-CN', 'en']) {
    await scene(`dead-${locale}`, { locale, whileOpening: 404, whileExporting: 404, clips: broken }, async ({ win, exportFilm, films, jobs, shot }) => {
      await exportFilm()
      const said = (await win.locator('[data-preview-export-error]').first().innerText()).split('\n').filter(Boolean)
      check(says[locale].every((line) => said.includes(line)) && said.length === says[locale].length, `${locale}：一次点名全部，每行说清哪几段、为什么、去哪改`, said)
      check(films().length === 0 && jobs().length === 0, `${locale}：没有半截成片，也没建任务`, { films: films(), jobs: jobs() })
      // 平常窗口和最小窗口，每一行都要看得见，不用滚。
      const seen = () => win.locator('[data-preview-export-error]').first().evaluate((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect()
        const text = el.firstElementChild
        return { inside: left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight, needs: text.scrollHeight, shows: text.clientHeight }
      })
      const allSeen = async (label) => {
        const got = await seen()
        check(got.inside && got.needs <= got.shows, `${locale}：${label}里每一行都看得见`, got)
      }
      await allSeen('平常窗口')
      await shot('named')
      await win.setViewportSize({ width: MIN.minWidth, height: MIN.minHeight })
      await allSeen('最小窗口')
      await shot('named-narrow')
    })
  }
  console.log(`\n✅ 网页片段导出走查通过（${passed} 项断言）\n   截图：${outDir}`)
} finally {
  cleanupTestTemp(root)
}
