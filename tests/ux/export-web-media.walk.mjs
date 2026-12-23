import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
// 片段还挂在网页链接上时点「导出 MP4」——R13 零额度真机走查，用登记过的真素材。
// 2026-12-23 实测旧代码：时间轴 4 秒，成片 5.25 秒、没有声音，却报「已导出」；链接失效只说「导出失败」。
//
//   ① 视频和配乐都是网页链接、打开项目时没存下来：点导出就存好，成片画面、声音、时间轴一样长，配乐真的听得到；
//      同一条地址只取一遍；再导一次一遍都不取。
//   ② 全在本机：一遍都不取，成片同样三个数一样长（本机素材不许被重新下载）。
//   ③ 图片、同一条视频链接用三次：各取一遍，成片里每一段都是那一段的画面。
//   ④ 打开项目时就存下来的（来源节点早删了的也算）：链接随后过期照样导得出，我们自己每条地址只取一遍；
//      页面里除了播放器边放边读，没有别的代码去取。
//   ⑤ 存完以后删一段再撤销、关掉重开、链接也过期了：用的还是那份本机文件，不再去网上取。
//      来源节点早删了、片段上只剩网页链接的，一样：预览里视频和配乐都放得出，再导一遍都不取；
//      在素材库里删正在放的那份，会说还在用、文件留着；文件从盘上没了、链接还活着，就只重新存那一份。
//   ⑥ 下到一半断开、整个连不上：不出成片、不留半个文件，点名；网络好了再点一次就导出。
//   ⑦ 下载中取消：时间轴一处没变、没有成片；再点一次接着用已经在下的那一份。
//   ⑧ 链接死了、本机文件被删：不出成片、不建任务，一次点名全部，中英各一份。
//   ⑨ 同一条死链接在画布节点、时间轴预览、右下角小预览里说的是同一个原因，中英各一份。
//
// 网页那头是本机的 HTTPS 服务：真实素材链接都是 HTTPS，HTTP 会被页面的安全策略先拦掉，看不到播放器的反应。
//
// 用法：pnpm run build && node tests/ux/export-web-media.walk.mjs [--only <情形>]
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import https from 'node:https'
import { createRequire } from 'node:module'
import path from 'node:path'
import ffprobe from '@ffprobe-installer/ffprobe'
import { generate } from 'selfsigned'
import { launchNomiApp } from './_launchApp.mjs'
import { expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { closeRailDrawer, openRailDrawer, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'
import { requireRealMediaAssets } from './fixtures/realMedia.mjs'
import { uiText } from './full-walk/invariants.mjs'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
const outDir = walkEvidenceDir()
const root = makeTempDir('nomi-export-web-media-')
const video = requireRealMediaAssets(['video-canvas-follow-hand-1080p15']).assets.get('video-canvas-follow-hand-1080p15').file
const music = path.join(root, 'music.m4a')
execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', video, '-vn', '-c:a', 'copy', music])
const PICTURE_AT = 7
const picture = path.join(root, 'picture.png')
execFileSync(ffmpeg, ['-v', 'error', '-y', '-ss', String(PICTURE_AT), '-i', video, '-frames:v', '1', picture])

const pems = await generate([{ name: 'commonName', value: '127.0.0.1' }], {
  keySize: 2048, algorithm: 'sha256', extensions: [{ name: 'subjectAltName', altNames: [{ type: 7, ip: '127.0.0.1' }] }],
})
const certFile = path.join(root, 'web.pem')
fs.writeFileSync(certFile, pems.cert)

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

/** 片段：[编号, 类型, 名字, 地址, 画布上还有没有来源节点, 几帧]。图片和视频一段接一段；视频自己的声音关掉，成片里听到的只能是配乐。 */
function seedWorld(rootDir, clips) {
  const nodes = clips.filter(([, , , , onCanvas]) => onCanvas).map(([id, type, title, url], index) => ({
    id: `n-${id}`, kind: type, categoryId: 'shots', title, position: { x: 160 + index * 420, y: 160 }, status: 'success',
    result: { id: `r-${id}`, type, url, createdAt: 1 },
  }))
  let pictureEnd = 0
  const placed = clips.map(([id, type, label, url, , frames = CLIP_FRAMES]) => {
    const startFrame = type === 'audio' ? 0 : pictureEnd
    if (type !== 'audio') pictureEnd += frames
    const source = type === 'image' ? frames : 360
    return {
      id: `c-${id}`, type, sourceNodeId: `n-${id}`, label, url, startFrame, endFrame: startFrame + frames,
      frameCount: source, offsetStartFrame: 0, offsetEndFrame: source - frames, ...(type === 'video' ? { audio: { muted: true } } : {}),
    }
  })
  const track = (type) => ({ id: `${type}Track`, type, label: type, clips: placed.filter((clip) => clip.type === type) })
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

/** 成片这一秒的画面和素材那一秒像不像：1 = 一模一样。 */
function likeness(film, at, source, sourceAt) {
  const log = spawnSync(ffmpeg, ['-hide_banner', '-ss', String(at), '-i', film, '-ss', String(sourceAt), '-i', source, '-frames:v', '1',
    '-lavfi', '[1:v][0:v]scale2ref[b][a];[a][b]ssim', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
  return Number(/All:([\d.]+)/.exec(log)?.[1] ?? 0)
}

async function until(label, read) {
  const end = Date.now() + stationTimeout({ operations: 4 })
  while (!read()) {
    if (Date.now() > end) throw new Error(`WALK FAIL: 等不到「${label}」`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

async function scene(name, { locale = 'zh-CN', clips, whileOpening }, steps) {
  if (only && only !== name) return
  console.log(`\n${name}`)
  // 状态码，或者 'half'（给一半就断）、'hold'（给一半停住，等 release）。
  let status = whileOpening
  let release = () => {}
  // taken：主进程存到本机时取的。inPage：页面里取的，记下是谁要的（video / audio / image 是播放器和图片自己，empty 是我们的代码）。
  const taken = [], inPage = []
  const server = https.createServer({ key: pems.private, cert: pems.cert }, (req, res) => {
    if (String(req.headers['user-agent'] ?? '').includes('Electron')) inPage.push(`${req.headers['sec-fetch-dest']} ${req.url}`)
    else taken.push(req.url)
    if (typeof status === 'number' && status !== 200) { res.writeHead(status); res.end(); return }
    const [file, type] = req.url.startsWith('/music') ? [music, 'audio/mp4'] : req.url.startsWith('/picture') ? [picture, 'image/png'] : [video, 'video/mp4']
    const bytes = fs.readFileSync(file), half = bytes.length >> 1
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'Access-Control-Allow-Origin': '*' })
    if (status === 'half') res.write(bytes.subarray(0, half), () => res.destroy())
    else if (status === 'hold') {
      const before = release
      res.write(bytes.subarray(0, half))
      release = () => { before(); res.end(bytes.subarray(half)) }
    } else res.end(bytes)
  })
  const listen = (port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  await listen(0)
  const { port } = server.address()
  const origin = `https://127.0.0.1:${port}`
  const seeded = clips(origin)
  const world = seedWorld(path.join(root, name), seeded)
  const home = world.projects[0].lastKnownRootPath, imported = path.join(home, 'assets', 'imported')
  fs.mkdirSync(imported, { recursive: true })
  for (const [file, from] of [['video.mp4', video], ['music.m4a', music]]) {
    if (seeded.some(([, , , url]) => url === local(file))) fs.copyFileSync(from, path.join(imported, file))
  }
  const exports = path.join(home, 'exports')
  const onCanvas = [...new Set(seeded.filter(([, , , url, node]) => node && url.startsWith(origin)).map(([, , , url]) => url.slice(origin.length)))]
  let app, win
  const open = async () => {
    ({ app, win } = await launchNomiApp({
      name: `export-web-media-${name}`, world, viewportSize: { width: 1440, height: 900 }, settleMs: 1500,
      initialLocalStorage: {
        'nomi:locale:v1': locale, 'nomi-color-scheme': 'light',
        'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
      },
      args: ['--no-proxy-server', '--ignore-certificate-errors'],
      env: {
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: origin, NODE_EXTRA_CA_CERTS: certFile,
        HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1',
      },
    }))
    const card = win.locator('[data-project-card="true"]').first()
    await card.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await card.hover()
    await card.getByRole('button', { name: /继续创作|Continue/ }).first().click()
    await switchWorkspace(win, 'preview')
    // 导出按钮在顶栏，比预览先画出来；接它的是预览，舞台出来了才接得住。
    await win.locator('.workbench-preview-player__stage').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
  }
  const clickExport = async () => {
    await win.locator('[data-export-busy="false"]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await win.evaluate(() => {
      window.__nomiExportWasBusy = false
      new MutationObserver((_changes, self) => {
        if (!document.querySelector('[data-export-busy="true"]')) return
        window.__nomiExportWasBusy = true
        self.disconnect()
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-export-busy'] })
    })
    await win.locator('[data-export-busy]').first().click()
  }
  const exportEnds = () => win.waitForFunction(
    () => window.__nomiExportWasBusy && document.querySelector('[data-export-busy="false"]'),
    undefined, { timeout: stationTimeout({ operations: 12 }) },
  )
  const onTimeline = () => win.locator('[data-testid="timeline-clip"]').evaluateAll((all) => all.map((el) => [el.dataset.clipId, el.style.left, el.style.width].join(' ')))
  const deleteAndUndo = async () => {
    const whole = await onTimeline()
    const one = win.locator('[data-clip-id="c-video"]')
    await one.click()
    await win.keyboard.press('Delete')
    await one.waitFor({ state: 'detached', timeout: stationTimeout({ operations: 1 }) })
    await win.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await one.waitFor({ timeout: stationTimeout({ operations: 1 }) })
    check((await onTimeline()).join() === whole.join(), '删一段再撤销：时间轴和原来一样', await onTimeline())
  }
  const list = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true }).map(String).sort() : [])
  try {
    await open()
    // 打开项目时那一轮先走完，再换链接的死活：不然分不清是打开时存的，还是导出时存的。
    await until('打开项目时来取过一轮', () => onCanvas.every((url) => taken.includes(url)))
    await steps({
      win: () => win, taken, inPage, clickExport, exportEnds,
      exportFilm: async () => { await clickExport(); await exportEnds() },
      /** 从现在起网页那头怎么答；之前取过几遍清零。 */
      web: (next) => { status = next; taken.length = 0 },
      webDown: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }),
      webUp: () => listen(port),
      release: () => release(),
      reopen: async () => { await app.close(); await open() },
      films: () => list(exports).filter((file) => file.endsWith('.mp4')),
      film: (file) => path.join(exports, file),
      assets: () => list(path.join(home, 'assets')),
      /** 存进项目的网页素材，完整路径。 */
      savedFiles: () => list(path.join(home, 'assets', 'generated')).filter((file) => file.endsWith('.meta')).map((file) => path.join(home, 'assets', 'generated', file.slice(0, -'.meta'.length))),
      jobs: () => list(path.join(home, '.nomi')).filter((file) => file.endsWith('job.json')),
      onDisk: () => JSON.parse(fs.readFileSync(path.join(home, '.nomi', 'project.json'), 'utf8')).payload,
      clips: onTimeline, deleteAndUndo,
      /** 在素材库里删这一份，等它说还在用。勾选只有「生成」页有，预览页点素材是放进时间轴。 */
      deleteFromLibrary: async (file) => {
        await switchWorkspace(win, 'generation')
        const panel = await openRailDrawer(win, 'assets')
        await panel.getByRole('tab', { name: uiText(locale, 'assetLibrary.projectAssets') }).click()
        const tile = panel.locator(`[role="button"][aria-label="${path.basename(file)}"]`)
        await tile.hover()
        const box = await tile.boundingBox()
        await win.mouse.click(box.x + box.width - 16, box.y + 16)
        await panel.locator('button', { has: win.locator('svg.tabler-icon-trash') }).filter({ hasText: '1' }).click()
        await win.locator('[role="dialog"] button, [role="alertdialog"] button', { hasText: locale === 'en' ? 'Delete' : '删除' }).last().click()
        await win.locator('[data-asset-library-feedback]', { hasText: uiText(locale, 'assetLibrary.keptInUse_one') }).waitFor({ timeout: stationTimeout() })
        await win.locator('[data-confirm-dialog-cancel]').first().waitFor({ state: 'hidden', timeout: stationTimeout() })
      },
      said: async () => (await win.locator('[data-preview-export-error]').first().innerText()).split('\n').filter(Boolean),
      shot: (label) => screenshotSettled(win, { path: path.join(outDir, `${name}-${label}.png`) }),
    })
  } catch (error) {
    await win?.screenshot({ path: path.join(outDir, `${name}-failure.png`) }).catch(() => {})
    throw error
  } finally {
    await app?.close().catch(() => {})
    server.closeAllConnections()
    server.close()
  }
}

/** 时间轴、画面流、声音流三个数对齐（差不到一帧），而且配乐真的有声响。 */
function checkFilm(file, label, seconds = SECONDS) {
  const got = measure(file)
  const near = (value) => value !== null && Math.abs(value - seconds) < 1 / FPS
  check(near(got.画面), `${label}：画面和时间轴一样长（${got.画面} / ${seconds} 秒）`, got)
  check(near(got.声音), `${label}：声音和时间轴一样长（${got.声音} / ${seconds} 秒）`, got)
  check(got.平均响度 > -60, `${label}：配乐听得到（平均 ${got.平均响度} dB）`, got)
}

const webFilm = (origin) => [['video', 'video', '镜头一', `${origin}/video.mp4`, true], ['music', 'audio', '配乐', `${origin}/music.m4a`, true]]

try {
  await scene('web', { whileOpening: 503, clips: webFilm }, async ({ web, exportFilm, films, film, taken, deleteAndUndo, onDisk, reopen, shot }) => {
    web(200)
    await exportFilm()
    check(films().length === 1, '网页片段：点一次就导出了成片', films())
    checkFilm(film(films()[0]), '网页片段')
    check([...taken].sort().join() === '/music.m4a,/video.mp4', '导出时每条地址只取一遍', taken)
    await shot('exported')
    web(200)
    await exportFilm()
    check(films().length === 2 && taken.length === 0, '再导一次：一遍都不取', taken)

    await deleteAndUndo()
    const saved = () => onDisk().generationCanvas.nodes.map((node) => node.result.url)
    await until('节点的本机地址存进项目文件', () => saved().every((url) => url.startsWith('nomi-local://')))
    const before = saved()
    web(404)
    await reopen()
    await exportFilm()
    check(films().length === 3 && taken.length === 0, '撤销、关掉重开、链接也过期了再导：一遍都不取', taken)
    checkFilm(film(films().at(-1)), '重开以后')
    check(saved().join() === before.join(), '重开以后节点还是那份本机文件', saved())
  })

  await scene('no-source', {
    whileOpening: 503, clips: (origin) => webFilm(origin).map(([id, type, title, url]) => [id, type, title, url, false]),
  }, async ({ win, web, exportFilm, films, film, taken, savedFiles, deleteAndUndo, deleteFromLibrary, reopen, shot }) => {
    await until('打开项目时，来源已删的两段也来取过', () => taken.length === 2)
    web(200)
    await exportFilm()
    check(films().length === 1, '来源节点已删：导出了成片', films())
    check([...taken].sort().join() === '/music.m4a,/video.mp4', '来源节点已删：每条地址只取一遍', taken)
    await deleteAndUndo()
    web(404)
    await reopen()
    for (const kind of ['video', 'audio']) {
      const player = await win().locator(`.workbench-preview-player ${kind}`).first().elementHandle()
      await win().waitForFunction((el) => el.src.startsWith('nomi-local:') && el.readyState >= 2, player, { timeout: stationTimeout({ operations: 2 }) })
    }
    check(true, '撤销、关掉重开、链接过期：预览里视频和配乐放的都是存过的那份')
    await shot('reopened')
    const playing = savedFiles().find((file) => file.endsWith('.mp4'))
    await deleteFromLibrary(playing)
    check(fs.existsSync(playing), '片段上写的还是网页链接：在素材库里删它正在放的那份，说还在用，文件留着')
    await shot('delete-in-use')
    await closeRailDrawer(win(), 'assets')
    await switchWorkspace(win(), 'preview')
    await win().locator('.workbench-preview-player__stage').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await exportFilm()
    check(films().length === 2 && taken.length === 0, '撤销、关掉重开、链接过期再导：一遍都不取', taken)
    checkFilm(film(films().at(-1)), '重开、链接过期')
    fs.rmSync(savedFiles().find((file) => file.endsWith('.mp4')))
    web(200)
    await exportFilm()
    check(films().length === 3 && taken.join() === '/video.mp4', '存下来的视频从盘上没了、链接还活着：只重新存这一份', taken)
    checkFilm(film(films().at(-1)), '重新存过以后')
  })

  await scene('local', {
    whileOpening: 200,
    clips: () => [['video', 'video', '镜头一', local('video.mp4'), true], ['music', 'audio', '配乐', local('music.m4a'), true]],
  }, async ({ exportFilm, films, film, taken }) => {
    await exportFilm()
    check(films().length === 1, '全在本机：导出了成片', films())
    checkFilm(film(films()[0]), '全在本机')
    check(taken.length === 0, '全在本机：一遍都不取', taken)
  })

  const PIECE = 72
  await scene('shapes', {
    whileOpening: 503,
    clips: (origin) => [
      ['picture', 'image', '定妆照', `${origin}/picture.png`, true, PIECE],
      ...['一', '二', '三'].map((order, index) => [`v${index}`, 'video', `镜头${order}`, `${origin}/video.mp4`, true, PIECE]),
      ['music', 'audio', '配乐', `${origin}/music.m4a`, true, PIECE * 4],
    ],
  }, async ({ web, exportFilm, films, film, taken }) => {
    web(200)
    await exportFilm()
    check(films().length === 1, '图片加同一条视频用三次：导出了成片', films())
    checkFilm(film(films()[0]), '图片加同一条视频', PIECE * 4 / FPS)
    check([...taken].sort().join() === '/music.m4a,/picture.png,/video.mp4', '同一条链接用三次只取一遍', taken)
    const alike = [likeness(film(films()[0]), 1, picture, 0), ...[1, 2, 3].map((index) => likeness(film(films()[0]), index * PIECE / FPS + 1, video, 1))]
    check(alike.every((value) => value > 0.9), `四段画面都是各自素材的画面（像的程度 ${alike.join(' / ')}）`, alike)
    const mixed = likeness(film(films()[0]), 1, video, 1)
    check(mixed < 0.9, `图片那段不是视频的画面（对照 ${mixed}）`, mixed)
  })

  await scene('once', {
    whileOpening: 200,
    clips: (origin) => [
      ['video', 'video', '镜头一', `${origin}/video.mp4`, true, CLIP_FRAMES / 2],
      ['orphan', 'video', '来源已删的那段', `${origin}/orphan.mp4`, false, CLIP_FRAMES / 2],
      ['music', 'audio', '配乐', `${origin}/music.m4a`, true],
    ],
  }, async ({ win, web, exportFilm, films, film, taken, inPage, savedFiles }) => {
    await switchWorkspace(win(), 'generation')
    await win().locator('[data-node-id="n-music"]').first().waitFor({ timeout: stationTimeout({ operations: 1 }) })
    await until('三条都存进项目', () => savedFiles().length === 3)
    const onOpen = [...taken]
    web(404)
    await switchWorkspace(win(), 'preview')
    await exportFilm()
    check(films().length === 1, '打开时就存下来、链接随后过期：照样导出了成片', films())
    checkFilm(film(films()[0]), '打开时就存下来的')
    check(onOpen.sort().join() === '/music.m4a,/orphan.mp4,/video.mp4' && taken.length === 0, '从打开到导出，我们自己每条地址只取一遍', { onOpen, taken })
    check(inPage.every((one) => !one.startsWith('empty ')), `页面里去取的只有播放器自己（${inPage.length} 次），没有别的代码`, inPage)
  })

  await scene('broken-off', { whileOpening: 503, clips: webFilm }, async ({ web, webDown, webUp, exportFilm, films, film, jobs, assets, said, shot }) => {
    const before = assets()
    const names = ['「镜头一」的视频链接现在连不上，这次没有开始。检查网络，再来一次。', '「配乐」的音频链接现在连不上，这次没有开始。检查网络，再来一次。']
    const stopped = async (label) => {
      await exportFilm()
      const lines = await said()
      check(lines.join() === names.join(), `${label}：点名哪两段、检查网络再来`, lines)
      check(films().length === 0 && jobs().length === 0 && assets().join() === before.join(), `${label}：没有成片、没建任务、不留半个文件`, { films: films(), jobs: jobs(), assets: assets() })
    }
    web('half')
    await stopped('下到一半断开')
    await shot('named')
    await webDown()
    await stopped('整个连不上')
    await webUp()
    web(200)
    await exportFilm()
    check(films().length === 1, '网络好了再点一次：导出了成片', films())
    checkFilm(film(films()[0]), '网络好了以后')
  })

  await scene('cancel', { whileOpening: 503, clips: webFilm }, async ({ win, web, release, clickExport, exportEnds, exportFilm, films, film, jobs, clips, taken, shot }) => {
    const before = await clips()
    await exportFilm()
    const error = win().locator('[data-preview-export-error]')
    const errorShows = await proveProbe(error, '连不上时导出，出错那一行会出来')
    web('hold')
    await clickExport()
    await until('两条都在下', () => taken.length === 2)
    await shot('downloading')
    await win().locator('[data-export-busy="true"]').first().click()
    await exportEnds()
    check(films().length === 0 && jobs().length === 0, '下载中取消：没有成片，也没建任务', { films: films(), jobs: jobs() })
    check((await clips()).join() === before.join(), '下载中取消：时间轴一处没变', await clips())
    await expectAbsent(error, { provenBy: errorShows, message: '下载中取消：不当成出错' })
    check(true, '下载中取消：不当成出错，上一次的错也收掉了')
    await shot('cancelled')
    release()
    await exportFilm()
    check(films().length === 1 && taken.length === 2, '再点一次：接着用已经在下的那一份', taken)
    checkFilm(film(films()[0]), '取消以后再导')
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
    await scene(`dead-${locale}`, { locale, whileOpening: 404, clips: broken }, async ({ win, exportFilm, films, jobs, said, shot }) => {
      await exportFilm()
      const lines = await said()
      check(says[locale].every((line) => lines.includes(line)) && lines.length === says[locale].length, `${locale}：一次点名全部，每行说清哪几段、为什么、去哪改`, lines)
      check(films().length === 0 && jobs().length === 0, `${locale}：没有半截成片，也没建任务`, { films: films(), jobs: jobs() })
      // 平常窗口和最小窗口，每一行都要看得见，不用滚。
      const seen = () => win().locator('[data-preview-export-error]').first().evaluate((el) => {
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
      await win().setViewportSize({ width: MIN.minWidth, height: MIN.minHeight })
      await allSeen('最小窗口')
      await shot('named-narrow')
    })
  }

  // 链接一问就 404 或 503：报错赶在预览那一页放出来之前。链接失效得慢的话，这条看不出问题。
  const cannotPlay = {
    'cannot-play-zh-CN': '视频链接已失效，播不了。重新生成或换掉。',
    'cannot-play-en': "This clip: the video link has expired, so it can't play. Regenerate or replace it.",
    'cannot-reach-zh-CN': '视频链接现在连不上，播不了。检查网络，再播一次。',
    'cannot-reach-en': "This clip: can't reach the video link right now, so it can't play. Check your network, then play it again.",
  }
  for (const [name, sentence] of Object.entries(cannotPlay)) {
    const expired = name.startsWith('cannot-play')
    await scene(name, { locale: name.endsWith('en') ? 'en' : 'zh-CN', whileOpening: expired ? 404 : 503, clips: webFilm }, async ({ win, web, taken, shot }) => {
      const says = async (where, selector) => {
        const place = win().locator(selector).filter({ hasText: sentence }).first()
        const seen = await place.waitFor({ timeout: stationTimeout({ operations: 1 }) }).then(() => true, () => false)
        check(seen, `${where}说清了为什么播不了`, await win().locator(selector).allInnerTexts())
        return place
      }
      await says('打开后切到预览，时间轴预览', '.workbench-preview-player__media-error')
      await shot('timeline-preview')
      await switchWorkspace(win(), 'generation')
      await win().locator('[data-timeline-strip]').click()
      await win().locator('.workbench-timeline-minipreview__pill').click()
      const mini = await says('右下角小预览', '.workbench-timeline-minipreview')
      // 小预览只有巴掌大：整句都得落在画面那一块里，不许被切掉。
      const room = await mini.getByText(sentence).evaluate((text) => {
        const box = text.parentElement.parentElement.getBoundingClientRect(), words = text.getBoundingClientRect()
        return { above: words.top - box.top, below: box.bottom - words.bottom, left: words.left - box.left, right: box.right - words.right, wide: text.scrollWidth <= text.clientWidth || text.clientWidth === 0 }
      })
      check(Object.values(room).every((side) => side === true || side >= 0), '小预览里整句放得下', room)
      const tries = () => taken.filter((url) => url === '/video.mp4').length
      await says('画布节点', '[data-node-id="n-video"]')
      check(tries() === 1, '切来切去只在打开时取过一次', taken)
      await win().locator('[data-node-id="n-video"]').first().click()
      if (!expired) await until('连不上的，人点了一下节点才再试一次', () => tries() === 2)
      await says('点过以后，画布节点', '[data-node-id="n-video"]')
      await shot('canvas-and-mini-preview')
      check(tries() === (expired ? 1 : 2), expired ? '链接已失效的，点了也不白取' : '连不上的，点一下只多试一次', taken)
      if (expired) return
      web(200)
      await mini.getByText(sentence).click({ force: true })
      const player = win().locator('.workbench-timeline-minipreview video').first()
      await win().waitForFunction((el) => el.src.startsWith('nomi-local:') && el.readyState >= 2, await player.elementHandle(), { timeout: stationTimeout({ operations: 2 }) })
      check(taken.join() === '/video.mp4', '网络好了，人点一下：存一次就放得出', taken)
    })
  }
  console.log(`\n✅ 网页片段导出走查通过（${passed} 项断言）\n   截图：${outDir}`)
} finally {
  cleanupTestTemp(root)
}
