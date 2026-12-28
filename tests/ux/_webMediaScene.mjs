// 网页素材走查共用的场景：一个本机 HTTPS 服务当「网页那头」，一个种好的项目，一个真的 Nomi。
// 谁在用：export-web-media（四个导出入口）、web-media-length（时长、片段是什么、小图）。
//
// 网页那头是本机的 HTTPS 服务：真实素材链接都是 HTTPS，HTTP 会被页面的安全策略先拦掉，看不到播放器的反应。
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import https from 'node:https'
import { createRequire } from 'node:module'
import path from 'node:path'
import ffprobe from '@ffprobe-installer/ffprobe'
import { generate } from 'selfsigned'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { screenshotSettled } from './_assert.mjs'
import { switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'
import { requireRealMediaAssets } from './fixtures/realMedia.mjs'
import { createAgentRuntimeFixture } from './agent-runtime-fixture.mjs'
import { startPreviewExport } from './_previewExport.mjs'
import { uiTextWith } from './full-walk/invariants.mjs'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
export const outDir = walkEvidenceDir()
export const root = makeTempDir('nomi-export-web-media-')
export const video = requireRealMediaAssets(['video-canvas-follow-hand-1080p15']).assets.get('video-canvas-follow-hand-1080p15').file
const music = path.join(root, 'music.m4a')
execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', video, '-vn', '-c:a', 'copy', music])
export const PICTURE_AT = 7
export const picture = path.join(root, 'picture.png')
execFileSync(ffmpeg, ['-v', 'error', '-y', '-ss', String(PICTURE_AT), '-i', video, '-frames:v', '1', picture])

const pems = await generate([{ name: 'commonName', value: '127.0.0.1' }], {
  keySize: 2048, algorithm: 'sha256', extensions: [{ name: 'subjectAltName', altNames: [{ type: 7, ip: '127.0.0.1' }] }],
})
const certFile = path.join(root, 'web.pem')
fs.writeFileSync(certFile, pems.cert)

export const FPS = 24, CLIP_FRAMES = 96, SECONDS = CLIP_FRAMES / FPS
export const ID = 'export-web-media'
export const local = (name) => `nomi-local://asset/${ID}/assets/imported/${name}`
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null

let passed = 0
export const passedChecks = () => passed
export const finish = () => cleanupTestTemp(root)

export function check(ok, label, detail) {
  if (!ok) throw new Error(`WALK FAIL: ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  passed += 1
  console.log(`  ✓ ${label}`)
}

/** 夹具中仍在画布上的视频按从左到右补镜号，配乐和已删来源不占号。 */
export const shotLabel = (locale, number) => uiTextWith(locale, 'generationList.shot', { index: String(number).padStart(2, '0') })

/** 片段：[编号, 类型, 名字, 地址, 画布上还有没有来源节点, 几帧]。图片和视频一段接一段；视频自己的声音关掉，成片里听到的只能是配乐。 */
function seedWorld(rootDir, clips, change) {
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
  const payload = {
    timeline: { version: 1, fps: FPS, scale: 4, playheadFrame: 0, textClips: [], transitions: [], tracks: ['image', 'video', 'audio'].map(track) },
    generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } },
  }
  change?.(payload)
  return buildWorld({ rootDir, builtinSeeds: false, projects: [{ id: ID, name: '网页片段导出', payload }] })
}

export function measure(file) {
  const { streams } = JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-show_entries', 'stream=codec_type,start_time,duration', '-of', 'json', file], { encoding: 'utf8' }))
  const seconds = (type) => { const one = streams.find((stream) => stream.codec_type === type); return one ? Number(one.start_time) + Number(one.duration) : null }
  const loudness = spawnSync(ffmpeg, ['-hide_banner', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
  return { 画面: seconds('video'), 声音: seconds('audio'), 平均响度: Number(/mean_volume: (-?[\d.]+) dB/.exec(loudness)?.[1] ?? Number.NEGATIVE_INFINITY) }
}

/** 成片这一秒的画面和素材那一秒像不像：1 = 一模一样。 */
export function likeness(film, at, source, sourceAt) {
  // -frames:v 1 只限制输出。SSIM 可能已累计后续帧，静图更会被重复使用。先各取一帧、对齐时间，再读这一帧的分数。
  // shapes 的素材和成片同为 1080p。直接同步这两帧，避免 scale2ref 在一侧先读完时让另一侧还没到取样点就结束。
  const frame = 'trim=end_frame=1,settb=AVTB,setpts=PTS-STARTPTS,format=yuv420p'
  const filter = `[0:v]${frame},showinfo@film=checksum=0[film];[1:v]${frame},showinfo@source=checksum=0[source];[film][source]ssim=stats_file=-:shortest=1:repeatlast=0`
  const result = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-v', 'info', '-ss', String(at), '-i', film,
    ...(sourceAt ? ['-ss', String(sourceAt)] : []), '-i', source,
    '-an', '-lavfi', filter, '-frames:v', '1', '-f', 'null', '-'], { encoding: 'utf8' })
  const lines = (result.stdout ?? '').trim().split(/\r?\n/)
  const score = Number(/^n:\s*1\b.*\bAll:(-?\d+(?:\.\d+)?)(?:\s|$)/.exec(lines[0])?.[1])
  if (result.error || result.status !== 0 || lines.length !== 1 || !Number.isFinite(score) || Math.abs(score) > 1) {
    // 只列两路对齐后的帧和统计字段，不输出含文件路径的 FFmpeg 日志。空 stdout 拆行后也会有一个空串。
    const frames = (result.stderr ?? '').split(/\r?\n/).filter((line) => /showinfo@(film|source)\b.*\bpts_time:/.test(line))
      .map((line) => line.match(/showinfo@(?:film|source)\b|\b(?:pts_time|fmt|s):\s*[\w.+-]+/g))
    const stats = lines.filter(Boolean)
    const detail = { frames, rows: stats.length, first: stats[0]?.match(/^n:\s*\d+|\bAll:\s*[-+\w.]+/g) ?? [] }
    throw new Error(`WALK FAIL: 无法比较导出和素材的单帧（${at}s / ${sourceAt}s，FFmpeg ${result.error?.code ?? result.signal ?? result.status}） ${JSON.stringify(detail)}`)
  }
  return score
}

export async function until(label, read, operations = 4) {
  const end = Date.now() + stationTimeout({ operations })
  while (!read()) {
    if (Date.now() > end) throw new Error(`WALK FAIL: 等不到「${label}」`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

/**
 * 开一个种好的项目走一遍 steps。
 * change：再改一改种进去的项目内容；prepare：往项目文件夹里再放东西；
 * deaf：页面上的播放器读完文件时一声不响——谁还靠那一下拿时长，这里就露馅；
 * serve：网页那头多放几个视频，() => ({ 地址: { file, slow } })；slow 是页面来要时先晾它几毫秒；
 * probeCanWait：读素材信息那一步（ffprobe）能用 holdProbe 停住，好在开任务之前的空当里点停。
 */
export async function scene(name, { locale = 'zh-CN', clips, whileOpening, agent = false, into = 'preview', deaf = false, probeCanWait = false, serve = () => ({}), change, prepare }, steps) {
  if (only && !only.split(',').includes(name)) return
  console.log(`\n${name}`)
  // 状态码，或者 'half'（给一半就断）、'hold'（存到本机的那一遍给一半停住，等 release；页面照样放得出），或者按地址分别答。
  let status = whileOpening
  let release = () => {}
  // taken：主进程存到本机时取的。inPage：页面里取的，记下是谁要的（video / audio / image 是播放器和图片自己，empty 是我们的代码）。
  const taken = [], inPage = [], served = serve()
  const server = https.createServer({ key: pems.private, cert: pems.cert }, async (req, res) => {
    const fromPage = String(req.headers['user-agent'] ?? '').includes('Electron')
    if (fromPage) inPage.push(`${req.headers['sec-fetch-dest']} ${req.url}`)
    else taken.push(req.url)
    const asked = typeof status === 'function' ? status(req.url) : status
    const answer = fromPage && asked === 'hold' ? 200 : asked
    if (typeof answer === 'number' && answer !== 200) { res.writeHead(answer); res.end(); return }
    const extra = served[req.url]
    const [file, type] = extra ? [extra.file, 'video/mp4'] : req.url.startsWith('/music') ? [music, 'audio/mp4'] : req.url.startsWith('/picture') ? [picture, 'image/png'] : [video, 'video/mp4']
    const bytes = fs.readFileSync(file), half = bytes.length >> 1
    if (fromPage && extra?.slow) await new Promise((resolve) => setTimeout(resolve, extra.slow))
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'Access-Control-Allow-Origin': '*' })
    if (answer === 'half') res.write(bytes.subarray(0, half), () => res.destroy())
    else if (answer === 'hold') {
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
  const world = seedWorld(path.join(root, name), seeded, change && ((payload) => change(payload, origin)))
  const home = world.projects[0].lastKnownRootPath, imported = path.join(home, 'assets', 'imported')
  fs.mkdirSync(imported, { recursive: true })
  fs.copyFileSync(video, path.join(imported, 'video.mp4'))
  fs.copyFileSync(music, path.join(imported, 'music.m4a'))
  prepare?.(home)
  const exports = path.join(home, 'exports')
  const onCanvas = [...new Set(seeded.filter(([, , , url, node]) => node && url.startsWith(origin)).map(([, , , url]) => url.slice(origin.length)))]
  const fixture = agent ? await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: world.settingsDir }) : null
  const probeStops = path.join(root, name, 'probe-stops'), probeStopped = path.join(root, name, 'probe-stopped'), slowProbe = path.join(root, name, 'ffprobe.sh')
  if (probeCanWait) fs.writeFileSync(slowProbe, `#!/bin/sh\nwhile [ -e "${probeStops}" ]; do touch "${probeStopped}"; sleep 0.2; done\nexec "${ffprobe.path}" "$@"\n`, { mode: 0o755 })
  let app, win, failed = true
  const open = async () => {
    ({ app, win } = await launchNomiApp({
      name: `web-media-${name}`, world, viewportSize: { width: 1440, height: 900 }, settleMs: 1500,
      initialLocalStorage: {
        'nomi:locale:v1': locale, 'nomi-color-scheme': 'light',
        'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
      },
      args: ['--no-proxy-server', '--ignore-certificate-errors'],
      env: {
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: origin, NODE_EXTRA_CA_CERTS: certFile,
        ...(probeCanWait ? { NOMI_FFPROBE_PATH: slowProbe } : {}),
        HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1',
      },
    }))
    const card = win.locator('[data-project-card="true"]').first()
    await card.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    if (deaf) await win.evaluate(() => window.addEventListener('loadedmetadata', (event) => event.stopImmediatePropagation(), true))
    await card.hover()
    await card.getByRole('button', { name: /继续创作|Continue/ }).first().click()
    await switchWorkspace(win, into)
    if (into !== 'preview') return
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
    await startPreviewExport(win)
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
      win: () => win, home, origin, taken, inPage, clickExport, exportEnds, fixture,
      exportFilm: async () => { await clickExport(); await exportEnds() },
      /** 从现在起网页那头怎么答；之前取过几遍清零。 */
      web: (next) => { status = next; taken.length = 0 },
      webDown: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }),
      webUp: () => listen(port),
      release: () => release(),
      /** 从现在起读素材信息那一步停住，直到 letGo。 */
      holdProbe: () => { fs.writeFileSync(probeStops, ''); return { stopped: () => fs.existsSync(probeStopped), letGo: () => { fs.rmSync(probeStops); fs.rmSync(probeStopped, { force: true }) } } },
      reopen: async () => { await app.close(); await open() },
      films: () => list(exports).filter((file) => file.endsWith('.mp4')),
      film: (file) => path.join(exports, file),
      assets: () => list(path.join(home, 'assets')),
      /** 存进项目的网页素材，完整路径。 */
      savedFiles: () => list(path.join(home, 'assets', 'generated')).filter((file) => file.endsWith('.meta')).map((file) => path.join(home, 'assets', 'generated', file.slice(0, -'.meta'.length))),
      jobs: () => list(path.join(home, '.nomi')).filter((file) => file.endsWith('job.json')),
      jobEnds: () => list(path.join(home, '.nomi')).filter((file) => file.endsWith('job.json')).map((file) => JSON.parse(fs.readFileSync(path.join(home, '.nomi', file), 'utf8')).status),
      onDisk: () => JSON.parse(fs.readFileSync(path.join(home, '.nomi', 'project.json'), 'utf8')).payload,
      projectFile: path.join(home, '.nomi', 'project.json'),
      clips: onTimeline, deleteAndUndo,
      said: async () => (await win.locator('[data-preview-export-error]').first().innerText()).split('\n').filter(Boolean),
      shot: (label) => screenshotSettled(win, { path: path.join(outDir, `${name}-${label}.png`) }),
    })
    failed = false
  } catch (error) {
    await win?.screenshot({ path: path.join(outDir, `${name}-failure.png`) }).catch(() => {})
    throw error
  } finally {
    await app?.close().catch(() => {})
    await fixture?.close()
    server.closeAllConnections()
    server.close()
    if (!failed) fixture?.assertClean()
  }
}

/** 时间轴、画面流、声音流三个数对齐（差不到一帧），而且配乐真的有声响。 */
export function checkFilm(file, label, seconds = SECONDS) {
  const got = measure(file)
  const near = (value) => value !== null && Math.abs(value - seconds) < 1 / FPS
  check(near(got.画面), `${label}：画面和时间轴一样长（${got.画面} / ${seconds} 秒）`, got)
  check(near(got.声音), `${label}：声音和时间轴一样长（${got.声音} / ${seconds} 秒）`, got)
  check(got.平均响度 > -60, `${label}：配乐听得到（平均 ${got.平均响度} dB）`, got)
}

export const webFilm = (origin) => [['video', 'video', '镜头一', `${origin}/video.mp4`, true], ['music', 'audio', '配乐', `${origin}/music.m4a`, true]]
