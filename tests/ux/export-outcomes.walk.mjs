import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
// 点「导出 MP4」以后只有两种结局：一部对的成片，或者一句说清哪一段、为什么、怎么办的话——R13 零额度真机走查，用登记过的真素材。
// 2026-12-23 以前还有第三种：渲染做不出来就偷偷改录屏，成片低清、没声音，还说「已自动下载备用文件」。
//
//   ① named：一张坏图片、一个只有声音的「视频」：没开始就一次点名两段，中英各一份；换好文件再点一次就导出。
//      （旧代码：坏图片让渲染永远不结束。）
//   ② title：时间轴上只有一张标题卡：导出两秒的成片（旧代码走录屏）。
//   ③ away：渲染中刷新页面、再按 F5 重建窗口（旧窗真关）：导出接着跑完，不留半个文件，也不留在「进行中」。
//   ④ killed：渲染中 Nomi 被强行结束：重开后任务中心说「上次导出还没完成」，不转圈，再导一次就好。
//   ⑤ deleted：渲染中素材文件被删：要么照样导出完整的成片，要么点名是哪一段，不会交一半。
//   ⑥ disk-full：磁盘写满：说磁盘空间不够，不留半个文件；腾出空间再点一次就导出。
//   ⑦ agent：让 Nomi 导出：做不出来时对话里那一步自己说没导成、为什么，它拿到的是同一句；做得出来就真有成片，途中 F5 重建窗口也跑完。
//      agent-empty：空时间轴一样说得清（英文界面）。
//   ⑧ clip-card：从画布上的剪辑卡导出：做不出来，卡片上说的是同一句，没有英文技术前缀；换好文件再点一次就导出。
//   ⑨ unfinished：没下载完的视频（只到了文件头、只到了前 5 秒）：点名是哪一段，不交画面定住、没声音的片子；
//      按那句话裁到好的那一截，就导出。
//   ⑩ edited：导出途中把那段删了：不再点一段已经不在的，说时间轴刚改过；再点一次就导出。中英各一份。
//
// 用法：pnpm run build && node tests/ux/export-outcomes.walk.mjs [--only <情形>]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import ffprobe from '@ffprobe-installer/ffprobe'
import { require as load } from 'tsx/cjs/api'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { clickOrFail, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { switchWorkspace } from './_shell.mjs'
import { requireLiveWin } from './_liveWindow.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { MIN_WINDOW } from './_minWindow.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { walkScenes } from './_walkScenes.mjs'
import { buildWorld } from './_world.mjs'
import { requireRealMediaAssets } from './fixtures/realMedia.mjs'
import { uiTextWith } from './full-walk/invariants.mjs'
import { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { APPROVAL_CARD, COMPOSER_INPUT, COMPOSER_SEND, INTERVENTION_CONFIRM, PREVIEW_PANEL, chooseAssistantModel, expectPreviewExportFailure, finalizeRuntimeWalk, hasToolResult, recorded } from './agent-runtime-walk-support.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { startPreviewExport } from './_previewExport.mjs'

const { desktopT } = load('../../electron/desktopStrings.ts', import.meta.url)
const { timelineTimecodePrecise } = load('../../src/workbench/timeline/timelineTimecode.ts', import.meta.url)
const scenes = walkScenes()
const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
const outDir = walkEvidenceDir()
const root = makeTempDir('nomi-export-outcomes-')
const video = requireRealMediaAssets(['video-canvas-follow-hand-1080p15']).assets.get('video-canvas-follow-hand-1080p15').file
const picture = path.join(root, 'picture.png')
execFileSync(ffmpeg, ['-v', 'error', '-y', '-ss', '7', '-i', video, '-frames:v', '1', picture])
const soundOnly = path.join(root, 'sound-only.mp4')
execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', video, '-vn', '-c:a', 'copy', soundOnly])

const FPS = 30, ID = 'export-outcomes'
const WINDOW = { width: 1440, height: 900 }
/** 一段视频放多长（帧）。LONG：渲染要跑好几秒，来得及在途中刷新、关窗、强行结束。 */
const SHORT = 60, LONG = 450, LONG_CLIPS = 4

let passed = 0
function check(ok, label, detail) {
  if (!ok) throw new Error(`WALK FAIL: ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
  passed += 1
  console.log(`  ✓ ${label}`)
}

async function until(label, read, operations = 12) {
  const end = Date.now() + stationTimeout({ operations })
  for (;;) {
    const got = await read()
    if (got) return got
    if (Date.now() > end) throw new Error(`WALK FAIL: 等不到「${label}」`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

/** 片段：[类型, 本机文件名, 几帧]，一段接一段。名字不带后缀：点名要说时间轴上的名字，不是盘上的文件名。 */
function timelineOf(clips, textClips) {
  let at = 0
  const placed = clips.map(([type, file, frames], index) => {
    const startFrame = at
    at += frames
    const source = type === 'image' ? frames : LONG
    return {
      id: `c${index}`, type, sourceNodeId: `n${index}`, label: path.parse(file).name, url: `nomi-local://asset/${ID}/assets/imported/${file}`,
      startFrame, endFrame: at, frameCount: source, offsetStartFrame: 0, offsetEndFrame: source - frames,
    }
  })
  const track = (type) => ({ id: `${type}Track`, type, label: type, clips: placed.filter((clip) => clip.type === type) })
  return { version: 1, fps: FPS, scale: 1, playheadFrame: 0, textClips, transitions: [], tracks: ['image', 'video', 'audio'].map(track) }
}

async function scene(name, { locale = 'zh-CN', clips = [], textClips = [], nodes = [], files = {}, projectsDir, agent = false }, steps) {
  if (!scenes.includes(name)) return
  console.log(`\n${name}`)
  const world = buildWorld({ rootDir: path.join(root, name), projectsDir, builtinSeeds: false, projects: [{ id: ID, name: '导出结局', payload: {
    timeline: timelineOf(clips, textClips), generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } },
  } }] })
  const home = world.projects[0].lastKnownRootPath, imported = path.join(home, 'assets', 'imported'), exports = path.join(home, 'exports')
  fs.mkdirSync(imported, { recursive: true })
  for (const [file, from] of Object.entries({ 'video.mp4': video, ...files })) fs.copyFileSync(from, path.join(imported, file))
  const fixture = agent ? await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: world.settingsDir }) : null
  let app, win, child, failure
  const open = async () => {
    ({ app, win } = await launchNomiApp({
      name: `export-outcomes-${name}`, world, viewportSize: WINDOW, settleMs: 1500,
      initialLocalStorage: {
        'nomi:locale:v1': locale, 'nomi-color-scheme': 'light',
        'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
      },
      args: ['--no-proxy-server'],
    }))
    child = app.process() // 退出后 Playwright 已经不一定还能交出进程句柄。
    const card = win.locator('[data-project-card="true"]').first()
    await card.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await card.hover()
    await card.getByRole('button', { name: /继续创作|Continue/ }).first().click()
    await switchWorkspace(win, 'preview')
    // 导出按钮在顶栏，比预览先画出来；接它的是预览，舞台出来了才接得住。
    await win.locator('.workbench-preview-player__stage').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
  }
  const button = (busy) => win.locator(`[data-export-busy="${busy}"]`).first()
  const startExport = async () => {
    await button(false).waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await startPreviewExport(win)
  }
  const left = () => (fs.existsSync(exports) ? fs.readdirSync(exports) : [])
  const films = () => left().filter((file) => file.endsWith('.mp4'))
  /** 还没做完的那部：只该待在这次任务自己的目录里，任务一有结局就没了。 */
  const halfMade = () => {
    const folder = path.join(home, '.nomi', 'jobs')
    return (fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true }).map(String) : []).filter((file) => file.endsWith(path.join('work', 'film.mp4'))).map((file) => path.join(folder, file))
  }
  const jobs = () => {
    const folder = path.join(home, '.nomi', 'jobs')
    return (fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true }).map(String) : []).filter((file) => file.endsWith('job.json'))
      .map((file) => JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')))
  }
  try {
    await open()
    await steps({
      win: () => win, home, imported, films, jobs, startExport, fixture,
      // F5 走存盘和主窗重建，旧窗确实销毁。直接 close 最后一窗在 Windows / Linux 会退出整个应用。
      rebuildDuringExport: async (finished) => {
        const old = win
        const timeout = stationTimeout({ operations: 2 })
        await Promise.all([
          old.waitForEvent('close', { timeout }),
          old.keyboard.press('F5').catch((error) => {
            // 按下就会重建，旧窗口可能来不及应答抬键。仍要求收到 close，且同一进程能交出新窗口。
            if (!/Target page, context or browser has been closed/.test(error.message)) throw error
          }),
        ])
        check(old.isClosed() && films().length === finished, '旧窗口已经关闭，导出还没结束')
        win = await requireLiveWin(app)
        await win.locator('[data-task-center-trigger="true"]').first().waitFor({ timeout })
        check(win !== old && !win.isClosed(), '原进程重新建起工作台窗口')
      },
      /** 成片出来，而且没有半个文件留在旁边。 */
      filmEnds: async (count, previous = []) => {
        await until(`第 ${count} 部成片`, () => {
          if (films().length === count) return true
          if (child.exitCode !== null || child.signalCode !== null) throw new Error('WALK FAIL: 成片未交齐，主进程已退出')
          return false
        }, 20)
        await until('不留半个文件', () => left().length === count && halfMade().length === 0, 1)
        const added = films().filter((file) => !previous.includes(file))
        check(added.length === 1, '本次只新增一部成片', added.length)
        return path.join(exports, added[0])
      },
      /** 真的渲染起来了：FFmpeg 已经写出一些字节。 */
      rendering: () => until('渲染到一半', () => halfMade().some((file) => fs.statSync(file).size > 0)),
      said: async () => {
        const line = win.locator('[data-preview-export-error]').first()
        await line.waitFor({ timeout: stationTimeout({ operations: 12 }) })
        await button(false).waitFor({ timeout: stationTimeout({ operations: 2 }) })
        return (await line.innerText()).split('\n').filter(Boolean)
      },
      /** 最小窗口里再看一眼：整句都在，不用滚。 */
      narrow: async (label) => {
        await win.setViewportSize(MIN_WINDOW)
        const got = await win.locator('[data-preview-export-error]').first().evaluate((el) => {
          const { left, right, top, bottom } = el.getBoundingClientRect(), text = el.firstElementChild
          return { inside: left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight, needs: text.scrollHeight, shows: text.clientHeight }
        })
        check(got.inside && got.needs <= got.shows, `${name}：最小窗口里整句看得见`, got)
        await screenshotSettled(win, { path: path.join(outDir, `${name}-${label}-narrow.png`) })
        await win.setViewportSize(WINDOW)
      },
      /** 存进项目文件的时间轴里，这一段从第几帧到第几帧。 */
      savedClip: (id) => JSON.parse(fs.readFileSync(path.join(home, '.nomi', 'project.json'), 'utf8')).payload.timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id),
      left: () => [...left(), ...halfMade()], app: () => app, reopen: open,
      shot: (label) => screenshotSettled(win, { path: path.join(outDir, `${name}-${label}.png`) }),
    })
  } catch (error) {
    failure = error
    await win?.screenshot({ path: path.join(outDir, `${name}-failure.png`) }).catch(() => {})
    throw error
  } finally {
    await app?.close().catch(() => {})
    await fixture?.close()
    if (!failure) fixture?.assertClean()
  }
  scenes.complete(name)
}

/** 画面和时间轴一样长（差不到一帧），整条解得开。 */
function checkFilm(file, label, seconds) {
  const { streams } = JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-show_entries', 'stream=codec_type,duration', '-of', 'json', file], { encoding: 'utf8' }))
  const got = Number(streams.find((stream) => stream.codec_type === 'video')?.duration)
  check(Math.abs(got - seconds) < 1 / FPS, `${label}：成片和时间轴一样长（${got} / ${seconds} 秒）`, streams)
  execFileSync(ffmpeg, ['-v', 'error', '-xerror', '-i', file, '-f', 'null', '-'])
  check(true, `${label}：成片从头到尾都解得开`)
}

const longFilm = Array.from({ length: LONG_CLIPS }, () => ['video', 'video.mp4', LONG])
const LONG_SECONDS = LONG_CLIPS * LONG / FPS

const at = (time, name) => uiTextWith('zh-CN', 'runtime.export.media.clip', { time, name })
const unreadable = (clips) => desktopT('export.assetUnreadable', { clips, formats: desktopT('export.imageFormats', {}, 'zh-CN') }, 'zh-CN')
/** 这一句写死原文，不从词典取：词典改错了、占位没填上，这里要红。别处从词典取，只看点的是不是那一段。 */
const says = {
  'zh-CN': '视频没有导出：0:02 处的「定妆照」、0:04 处的「夜景」（只有声音，没有画面）读不出来，文件可能损坏、不完整，或格式不支持（图片请用 PNG、JPG 或 WebP）。在时间轴上换掉，或者重新生成、重新导入，再导出。',
  en: "No video was exported: Nomi can't read \"定妆照\" at 0:02, \"夜景\" at 0:04 (sound only, no picture). The file may be damaged, incomplete, or in an unsupported format (for images, use PNG, JPG, or WebP). Replace it on the timeline, or regenerate or import it again, then export.",
}

const notAnImage = path.join(root, 'broken.png')
fs.writeFileSync(notAnImage, fs.readFileSync(picture).subarray(0, 2_000))
/** 下载断在半路的视频：文件头写着完整长度，画面只到第 `seconds` 秒，断在一帧半当中（真断线几乎都这样）；0 = 只有文件头。 */
function stoppedAt(seconds) {
  const { packets } = JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,pos,size', '-of', 'json', video], { encoding: 'utf8', maxBuffer: 1e8 }))
  const file = path.join(root, `stopped-at-${seconds}.mp4`)
  const { pos, size } = packets.find(({ pts_time }) => Number(pts_time) >= seconds)
  fs.writeFileSync(file, fs.readFileSync(video).subarray(0, Number(pos) + (seconds && Math.floor(size / 2))))
  return file
}

let volume = null
function detachVolume() {
  if (!volume) return
  try { execFileSync('hdiutil', ['detach', '-force', volume], { stdio: 'pipe' }); volume = null } catch (error) { console.log(`  [cleanup] 小磁盘没能卸载：${String(error.message).split('\n')[0]}`) }
}
process.once('exit', detachVolume)

let walkError
try {
  for (const locale of ['zh-CN', 'en']) {
    await scene(`named-${locale}`, {
      locale, clips: [['video', 'video.mp4', SHORT], ['image', '定妆照.png', SHORT], ['video', '夜景.mp4', SHORT]],
      files: { '定妆照.png': notAnImage, '夜景.mp4': soundOnly },
    }, async ({ imported, startExport, said, left, jobs, filmEnds, shot, narrow, win }) => {
      await startExport()
      const lines = await said()
      check(lines.join() === says[locale], `${locale}：没开始就一次点名两段，说清为什么、怎么办`, lines)
      check(left().length === 0 && jobs().length === 0, `${locale}：没有成片，也没建任务`, { left: left(), jobs: jobs() })
      await shot('said')
      await narrow('said')
      fs.copyFileSync(picture, path.join(imported, '定妆照.png'))
      fs.copyFileSync(video, path.join(imported, '夜景.mp4'))
      const error = await proveProbe(win().locator('[data-preview-export-error]').first(), '点名那一行在')
      await win().locator('[data-clip-id="c1"]:visible').click()
      await win().keyboard.press('Delete')
      await expectAbsent(win().locator('[data-preview-export-error]'), { provenBy: error, message: '坏的那段已经删了，那句话还留着' })
      check(true, `${locale}：改了片子，旧的那句就收掉`)
      await win().keyboard.press('ControlOrMeta+z')
      check((await said()).join() === says[locale], `${locale}：撤销回原样，那句又在：那份内容还是没导出来`)
      await startExport()
      checkFilm(await filmEnds(1), `${locale}：两个文件换好、再点一次`, 3 * SHORT / FPS)
      await expectAbsent(win().locator('[data-preview-export-error]'), { provenBy: error, message: '导出成功后，上一次的错还留着' })
      await shot('exported')
    })
  }

  await scene('unfinished', { clips: [['video', 'video.mp4', 372], ['video', '雨夜.mp4', 240]], files: { '雨夜.mp4': stoppedAt(0) } }, async ({ win, imported, startExport, said, left, jobs, savedClip, filmEnds, shot }) => {
    const busy = win().locator('[data-export-busy="true"]').first()
    for (const [index, arrived] of [0, 5].entries()) {
      fs.copyFileSync(stoppedAt(arrived), path.join(imported, '雨夜.mp4'))
      await startExport()
      await busy.waitFor({ timeout: stationTimeout({ operations: 1 }) })
      await busy.waitFor({ state: 'detached', timeout: stationTimeout({ operations: 12 }) })
      const lines = await said()
      check(lines.join() === '视频没有导出：0:12 处的「雨夜」读不出来，文件可能损坏、不完整，或格式不支持。在时间轴上换掉，或者重新生成、重新导入，再导出。', `那段视频只下到第 ${arrived} 秒：点名是它，说怎么办`, lines)
      check(left().length === 0 && jobs().length === index + 1 && jobs().every((job) => job.status === 'failed'), `那段视频只下到第 ${arrived} 秒：没有成片，也不说已导出`, { left: left(), jobs: jobs().map((job) => job.status) })
      await shot(`said-${arrived}`)
    }
    const clip = win().locator('[data-clip-id="c1"]:visible').first()
    await clip.click()
    const { x, width } = await clip.boundingBox()
    const edge = await clip.locator('.workbench-timeline-clip__handle--right').boundingBox()
    await win().mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
    await win().mouse.down()
    await win().mouse.move(x + width * 0.5, edge.y + edge.height / 2, { steps: 12 })
    await win().mouse.up()
    await until('裁短了的那段存进项目', () => savedClip('c1').endFrame < 372 + 150, 2)
    await shot('trimmed')
    await startExport()
    checkFilm(await filmEnds(1), '裁到好的那一截', savedClip('c1').endFrame / FPS)
    await shot('exported')
  })

  for (const locale of ['zh-CN', 'en']) {
    await scene(`edited-${locale}`, { locale, clips: [...longFilm.slice(2), ['video', '雨夜.mp4', 240]], files: { '雨夜.mp4': stoppedAt(5) } }, async ({ win, startExport, rendering, said, left, filmEnds, shot, narrow }) => {
      await startExport()
      await rendering()
      await win().locator('[data-clip-id="c2"]:visible').first().click()
      await win().keyboard.press('Delete')
      await expectAbsent(win().locator('[data-clip-id="c2"]:visible'), { provenBy: await proveProbe(win().locator('[data-clip-id="c1"]:visible').first(), '前一段还在'), message: '导出途中删不掉那段' })
      const lines = await said()
      check(lines.join() === uiTextWith(locale, 'runtime.export.timelineChanged', {}), `${locale}：途中删了坏的那段：说时间轴刚改过，再导一次`, lines)
      check(left().length === 0, `${locale}：途中删了坏的那段：没有成片`, left())
      await shot('said')
      await narrow('said')
      await startExport()
      checkFilm(await filmEnds(1), `${locale}：照说的再点一次`, 2 * LONG / FPS)
    })
  }

  await scene('title', { textClips: [{ id: 'title', text: '第一章 雨夜', style: 'title', startFrame: 0, endFrame: SHORT }] }, async ({ startExport, filmEnds, shot }) => {
    await startExport()
    const film = await filmEnds(1)
    checkFilm(film, '只有一张标题卡', SHORT / FPS)
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-ss', '1', '-i', film, '-frames:v', '1', path.join(outDir, 'title-film.png')])
    await shot('exported')
  })

  const card = {
    id: 'card', kind: 'clip', categoryId: 'shots', title: '画布剪辑', position: { x: 300, y: 260 }, exactPosition: true, size: { width: 760, height: 140 }, status: 'idle',
    meta: { clip: { nodeRole: 'clip', sourceNodeIds: ['still'], clips: [
      { id: 'still', type: 'image', label: '定妆照', url: `nomi-local://asset/${ID}/assets/imported/定妆照.png`, durationSeconds: 2, trimStart: 0, trimEnd: 2 },
    ] } },
  }
  await scene('clip-card', { nodes: [card], clips: [['video', 'video.mp4', SHORT]], files: { '定妆照.png': notAnImage } }, async ({ win, imported, left, filmEnds, shot }) => {
    await switchWorkspace(win(), 'generation')
    const node = win().locator('[data-clip-node="true"][data-node-id="card"]')
    await node.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await clickOrFail(node.getByTestId('clip-node-clip').first(), '剪辑卡：点一下片段')
    const exportCard = async () => {
      const menu = win().getByTestId('clip-node-export-menu')
      if (!(await menu.isVisible())) await clickOrFail(node.getByTestId('clip-node-export'), '剪辑卡：导出')
      await clickOrFail(menu.getByRole('button', { name: '下载', exact: true }), '剪辑卡：下载')
    }
    await exportCard()
    const line = node.getByRole('status').first()
    await line.waitFor({ timeout: stationTimeout({ operations: 4 }) })
    check(await line.innerText() === unreadable(at('0:00', '定妆照')), '剪辑卡上说的是同一句，没有技术前缀', await line.innerText())
    check(left().length === 0, '剪辑卡：没有成片', left())
    await shot('said')
    fs.copyFileSync(picture, path.join(imported, '定妆照.png'))
    await exportCard()
    checkFilm(await filmEnds(1), '剪辑卡：换好文件再点一次', 2)
    await until('剪辑卡说导出好了', async () => (await line.innerText()).includes('已导出 1 个视频文件'), 2)
    await shot('exported')
  })

  await scene('away', { clips: longFilm }, async ({ win, startExport, rendering, filmEnds, jobs, films, rebuildDuringExport }) => {
    await startExport()
    await rendering()
    await win().reload({ waitUntil: 'domcontentloaded' })
    check(films().length === 0, '刷新时还没渲染完')
    checkFilm(await filmEnds(1), '渲染中刷新页面', LONG_SECONDS)
    const previous = films()
    await switchWorkspace(win(), 'preview')
    await win().locator('.workbench-preview-player__stage').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await startExport()
    await rendering()
    await rebuildDuringExport(1)
    checkFilm(await filmEnds(2, previous), '渲染中关掉旧窗口并重建', LONG_SECONDS)
    await until('两个任务都有结局', () => jobs().every((job) => job.status === 'succeeded'), 2)
    check(jobs().length === 2, '两个任务都记成导出成功', jobs().map((job) => job.status))
  })

  await scene('killed', { clips: longFilm }, async ({ win, app, home, startExport, rendering, reopen, jobs, left, filmEnds, shot }) => {
    await startExport()
    await rendering()
    const gone = new Promise((resolve) => app().process().once('exit', resolve))
    process.kill(app().process().pid, 'SIGKILL')
    await gone
    check(jobs()[0].status === 'encoding', '强行结束时，任务记录停在「渲染中」', jobs()[0].status)
    check(!fs.existsSync(path.join(home, 'exports')) || fs.readdirSync(path.join(home, 'exports')).length === 0, '强行结束时，exports 里没有半个文件')
    check(left().length > 0, '还没做完的那部在任务自己的目录里')
    await reopen()
    await clickOrFail(win().locator('[data-task-center-trigger="true"]').first(), '打开任务中心')
    const reason = win().locator('[data-task-result-reason]').first()
    await reason.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    check(await reason.innerText() === desktopT('export.interrupted', {}, 'zh-CN'), '重开后任务中心说清上次没导完、怎么办', await reason.innerText())
    await until('半个文件清掉', () => left().length === 0, 2)
    await shot('task-center')
    await win().keyboard.press('Escape')
    await startExport()
    checkFilm(await filmEnds(1), '重开以后再导一次', LONG_SECONDS)
    await until('上次记成失败，这次记成成功', () => jobs().map((job) => job.status).sort().join() === 'failed,succeeded', 2)
    check(true, '上次记成失败，这次记成成功')
  })

  await scene('deleted', { clips: longFilm }, async ({ imported, home, jobs, startExport, rendering, filmEnds, said, films, left, shot }) => {
    const source = path.join(imported, 'video.mp4')
    if (process.platform === 'win32') {
      // Windows 上 FFmpeg 打开输入后不允许删除。滤镜图是素材预检通过、任务进入 encoding 后才创建的。
      const stop = new AbortController()
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(stationTimeout({ operations: 12 }))])
      const removeWhenEncoding = async () => {
        for await (const { filename } of fs.promises.watch(path.join(home, '.nomi'), { recursive: true, signal })) {
          if (!filename?.endsWith(path.join('work', 'filtergraph.txt'))) continue
          const [job] = jobs()
          check(job?.status === 'encoding', '删除前任务已进入渲染', job?.status)
          fs.rmSync(source)
          return
        }
        throw new Error('WALK FAIL: 未观察到本次渲染的滤镜图')
      }
      try { await Promise.all([removeWhenEncoding(), startExport()]) } finally { stop.abort() }
    } else {
      await startExport()
      await rendering()
      fs.rmSync(source)
    }
    check(!fs.existsSync(source), '渲染中素材文件确实已删除')
    const ended = await Promise.race([filmEnds(1), said()])
    if (Array.isArray(ended)) {
      // 时间轴给每段安排了不同的来源节点，即便指向同一文件也需按起点逐个点名。
      const missing = timelineOf(longFilm, []).tracks.find((track) => track.type === 'video').clips
      const clips = missing.map((clip) => at(timelineTimecodePrecise(clip.startFrame, FPS, true), clip.label))
        .join(desktopT('export.clipSeparator', {}, 'zh-CN'))
      check(ended.length === 1 && ended[0] === desktopT('export.assetGone', { clips }, 'zh-CN'), '渲染中素材被删：按时间点名每一处来源', ended)
      const [job] = jobs()
      check(job?.status === 'failed' && job.error?.code === 'missing_file', '渲染中素材被删：任务记为缺文件', job?.error?.code)
      check(left().length === 0, '渲染中素材被删：不留半个文件', left())
    } else {
      checkFilm(ended, '渲染中素材被删，FFmpeg 已经开着文件：照样导出完整的', LONG_SECONDS)
      check(films().length === 1, '只有一部成片')
    }
    await shot('ended')
  })

  if (process.platform === 'darwin' && scenes.includes('disk-full')) {
    const image = path.join(root, 'small-disk'), mount = `/Volumes/NomiExportWalk-${process.pid}`
    execFileSync('hdiutil', ['create', '-size', '60m', '-fs', 'HFS+', '-volname', path.basename(mount), '-type', 'SPARSE', image], { stdio: 'pipe' })
    execFileSync('hdiutil', ['attach', '-nobrowse', '-owners', 'on', '-mountpoint', mount, `${image}.sparseimage`], { stdio: 'pipe' })
    volume = mount
    await scene('disk-full', { projectsDir: path.join(mount, 'projects'), clips: longFilm }, async ({ startExport, said, left, jobs, filmEnds, shot }) => {
      const ballast = path.join(mount, 'ballast')
      const { bavail, bsize } = fs.statfsSync(mount)
      fs.writeFileSync(ballast, Buffer.alloc(bavail * bsize - 1_500_000))
      await startExport()
      const lines = await said()
      check(lines.join() === desktopT('export.diskFull', {}, 'zh-CN'), '磁盘写满：说磁盘空间不够、怎么办', lines)
      check(left().length === 0, '磁盘写满：不留半个文件', left())
      await shot('said')
      fs.rmSync(ballast)
      await startExport()
      checkFilm(await filmEnds(1), '腾出空间再点一次', LONG_SECONDS)
      await until('两个任务都有结局', () => jobs().every((job) => ['failed', 'succeeded'].includes(job.status)), 2)
      check(true, '没有任务留在「进行中」')
    })
    detachVolume()
  }

  /** 打开 Nomi，叫它导出。 */
  const nomi = async ({ win, fixture }, locale) => {
    const panel = win().locator(PREVIEW_PANEL)
    const entry = win().locator('[data-shell-topbar] [data-shell-nomi-entry][aria-pressed="false"]')
    if (await entry.count()) await clickOrFail(entry.first(), '打开 Nomi 面板')
    await panel.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await chooseAssistantModel(win(), FIXTURE_TEXT_MODEL_LABEL, PREVIEW_PANEL)
    const resultOf = (body, id) => {
      const { content } = body.messages.find((message) => message.role === 'tool' && message.tool_call_id === id)
      return typeof content === 'string' ? content : JSON.stringify(content)
    }
    /** 用户说一句「导出」，Agent 先读时间轴再导出；要点头就点头。返回导出这一步交回给模型的结果。 */
    const ask = async (turn, words) => {
      const read = `read-${turn}`, start = `export-${turn}`
      const reads = fixture.expectText({ label: `${turn}: read the timeline`, match: (body) => flattenRequestText(body).includes(words) && !hasToolResult(body, read), reply: { type: 'tool', id: read, name: 'read_timeline', args: {} } })
      const starts = fixture.expectText({ label: `${turn}: export it`, match: (body) => hasToolResult(body, read) && !hasToolResult(body, start), reply: { type: 'hold' } })
      const ends = fixture.expectText({ label: `${turn}: the outcome returns`, match: (body) => hasToolResult(body, start), reply: { type: 'text', text: `WALK_${turn}_DONE` } })
      await panel.locator(COMPOSER_INPUT).fill(words)
      await clickOrFail(panel.locator(COMPOSER_SEND), `发送：${words}`)
      await recorded(reads.received, 'read_timeline')
      const { body } = await recorded(starts.received, 'export_video')
      starts.release({ type: 'tool', id: start, name: 'export_video', args: { expectedRevision: /"revision"\s*:\s*"([^"]+)"/.exec(resultOf(body, read))[1], resolution: '1080p' } })
      let outcome = null
      void ends.received.then((wire) => { outcome = resultOf(wire.body, start) })
      const confirm = panel.locator(APPROVAL_CARD).first().locator(INTERVENTION_CONFIRM)
      await until('导出那一步的结果', async () => {
        if (!outcome && await confirm.isVisible()) await confirm.click({ noWaitAfter: true })
        return outcome
      })
      await panel.getByText(`WALK_${turn}_DONE`).first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
      return outcome
    }
    const expectRefusal = (sentence) => expectPreviewExportFailure(panel, {
      label: uiText(locale, 'agentResident.toolExport'), sentence, retry: uiText(locale, 'agentPanelV4.retry'),
    })
    const refusedWith = async (outcome, sentence) => {
      check(outcome.startsWith(sentence) && !outcome.includes('The export is running'), '做不出来：Agent 拿到的是同一句原因，不是「正在导出」', outcome)
      await expectRefusal(sentence)
    }
    return { ask, refusedWith, expectRefusal }
  }

  await scene('agent-empty', { agent: true, locale: 'en' }, async ({ jobs, left, shot, ...host }) => {
    const { ask, refusedWith } = await nomi(host, 'en')
    await refusedWith(await ask('empty', uiText('en', 'agentPanelV4.nextExportAsk')), desktopT('export.emptyTimeline', {}, 'en'))
    check(jobs().length === 0 && left().length === 0, '空时间轴：没建任务，没有成片', { jobs: jobs(), left: left() })
    await shot('refused')
  })

  await scene('agent', { agent: true, clips: [['video', 'video.mp4', LONG], ['image', '定妆照.png', SHORT]], files: { '定妆照.png': notAnImage } }, async ({ win, imported, fixture, jobs, left, rendering, filmEnds, shot, rebuildDuringExport }) => {
    const { ask, refusedWith, expectRefusal } = await nomi({ win, fixture }, 'zh-CN')
    const sentence = unreadable(at('0:15', '定妆照'))
    await refusedWith(await ask('one', '把片子导出来'), sentence)
    check(jobs().length === 0 && left().length === 0, '做不出来：没建任务，没有成片', { jobs: jobs(), left: left() })
    await shot('refused')
    fs.copyFileSync(picture, path.join(imported, '定妆照.png'))
    const outcome = await ask('two', '图换好了，再导一次')
    check(outcome.includes('The export is running'), '换好以后：Agent 说正在导出', outcome)
    // 成功时剪辑页不再显示过程。按本轮工具返回、单个任务和实片判成功，再核原失败行没有被覆盖或重复。
    await expectRefusal(sentence)
    await shot('started')
    await rendering()
    await rebuildDuringExport(0)
    checkFilm(await filmEnds(1), 'Agent 导出、途中关掉旧窗口并重建', (LONG + SHORT) / FPS)
    await until('任务有结局', () => jobs().every((job) => job.status === 'succeeded'), 2)
    check(jobs().length === 1, '一个任务，导出成功')
  })
  scenes.checkedCount(passed)
} catch (error) {
  walkError = error
} finally {
  const report = await finalizeRuntimeWalk({ name: ID, outputDir: outDir, only: scenes.only, passed }, {
    error: walkError, cleanup: [detachVolume, () => cleanupTestTemp(root)],
  })
  if (report.result === 'passed') console.log(`\n${passed} 项都过；截图在 ${outDir}`)
}
