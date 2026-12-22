import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 字幕轨的真鼠标走查：在预览页的时间轴上拖一条字幕、拉它的边、拉过头、压到另一条、右键对齐到镜头、删掉，
// 每一步看三件事：落在哪、另一条字幕动没动、按一次撤销回不回得去。最后关掉项目重开，字幕还在原位。
// 为什么有它：在它之前没有一条走查碰过字幕轨，拉长压住下一条、右键对齐撤销不了都是用户那边才看得到的。
// 零模型额度：隔离临时资料，仓库里的测试图片，屏外窗口。
// 用法：pnpm run build && node tests/ux/timeline-text-track.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const LOCALE = process.env.NOMI_WALK_LOCALE ?? 'zh-CN'
const SCHEME = process.env.NOMI_WALK_SCHEME ?? 'light'
const SHOT_DIR = walkEvidenceDir()
const PROJECT_ID = 'timeline-text-track'
const SHOT_FRAMES = 150
const START = { t1: [20, 70], t2: [110, 170] }

const url = `nomi-local://asset/${PROJECT_ID}/assets/generated/fixture.png`
const shot = (index) => ({
  id: `shot-${index}`, type: 'image', sourceNodeId: `node-${index}`, label: `S${index}`, url,
  startFrame: (index - 1) * SHOT_FRAMES, endFrame: index * SHOT_FRAMES, frameCount: SHOT_FRAMES, offsetStartFrame: 0, offsetEndFrame: 0,
})
const caption = (id) => ({ id, text: id === 't1' ? '第一句' : '第二句', style: 'caption', startFrame: START[id][0], endFrame: START[id][1] })
const timeline = {
  version: 1, fps: 30, scale: 1.5, playheadFrame: 0, transitions: [], textClips: [caption('t1'), caption('t2')],
  tracks: [
    { id: 'imageTrack', type: 'image', label: 'Image', clips: [shot(1), shot(2)] },
    { id: 'videoTrack', type: 'video', label: 'Video', clips: [] },
    { id: 'audioTrack', type: 'audio', label: 'Audio', clips: [] },
  ],
}

const world = buildWorld({
  rootDir: makeTempDir('nomi-text-track-'),
  projects: [{
    id: PROJECT_ID, name: PROJECT_ID,
    payload: { timeline, generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } } },
  }],
})
const generatedDir = path.join(world.projects[0].lastKnownRootPath ?? world.projects[0].rootPath, 'assets', 'generated')
fs.mkdirSync(generatedDir, { recursive: true })
fs.copyFileSync(path.join(repoRoot, 'tests/ux/fixtures/hires-detail-1024x1792.png'), path.join(generatedDir, 'fixture.png'))

const open = async () => {
  const { app, win } = await launchNomiApp({
    name: PROJECT_ID, world, settleMs: 1200, args: ['--disable-gpu'], viewportSize: { width: 1280, height: 933 },
    mainRequire: [path.join(repoRoot, 'tests/ux/_quietWalk.cjs')],
    initialLocalStorage: { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi-color-scheme': SCHEME, 'nomi:locale:v1': LOCALE },
  })
  win.setDefaultTimeout(stationTimeout({ operations: 1 }))
  const card = win.locator('[data-project-card]', { hasText: PROJECT_ID }).first()
  await card.waitFor({ state: 'visible' })
  await card.dblclick()
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '进入预览')
  const panel = win.locator('[data-shortcut-surface="timeline"]:visible').first()
  // 这个窗口高度下字幕轨在面板下沿只露一条边，和用户一样先滚过去。
  await panel.locator('[data-text-clip-id="t1"]').scrollIntoViewIfNeeded()
  await win.waitForTimeout(600)
  return { app, win, panel }
}

let session = await open()
const captionAt = (id) => session.panel.locator(`[data-text-clip-id="${id}"]`)
const box = (locator) => locator.boundingBox()

// 只看屏幕：用没动过的第一镜当尺子，把字幕的像素位置换算成帧。
async function frames() {
  const ruler = await box(session.panel.locator('[data-testid="timeline-clip"][data-clip-id="shot-1"]'))
  const perFrame = ruler.width / SHOT_FRAMES
  const spans = {}
  for (const id of ['t1', 't2']) {
    if (!(await captionAt(id).count())) continue
    const b = await box(captionAt(id))
    spans[id] = [Math.round((b.x - ruler.x) / perFrame), Math.round((b.x + b.width - ruler.x) / perFrame)]
  }
  return { perFrame, ...spans }
}

const near = (span, [start, end]) => Boolean(span) && Math.abs(span[0] - start) <= 1 && Math.abs(span[1] - end) <= 1
let passed = 0
async function check(message, want) {
  await expect.poll(async () => {
    const now = await frames()
    return Object.entries(want).every(([id, span]) => near(now[id], span)) || JSON.stringify({ t1: now.t1, t2: now.t2 })
  }, { message, timeout: stationTimeout({ operations: 1 }) }).toBe(true)
  passed += 1
  console.log(`  ✓ ${message}`)
}
const snap = (name) => screenshotSettled(session.win, { path: path.join(SHOT_DIR, `${LOCALE}-${SCHEME}-${name}.png`) })

/** 从字幕的某处按下，逐步拖 frames 帧；back 给了就先拖过头再拖回来；release=false 时停在按住。 */
async function drag(id, at, deltaFrames, { back = 0, release = true } = {}) {
  const { mouse } = session.win
  const b = await box(captionAt(id))
  const { perFrame } = await frames()
  const from = { x: at === 'left' ? b.x + 2 : at === 'right' ? b.x + b.width - 2 : b.x + b.width / 2, y: b.y + b.height / 2 }
  await mouse.move(from.x, from.y)
  await mouse.down()
  for (let step = 1; step <= 16; step += 1) await mouse.move(from.x + (deltaFrames * perFrame * step) / 16, from.y)
  if (back) for (let step = 1; step <= 16; step += 1) await mouse.move(from.x + (deltaFrames - (back * step) / 16) * perFrame, from.y)
  if (release) await mouse.up()
}
const undo = () => session.win.keyboard.press('ControlOrMeta+z')

try {
  await check('开项目：两条字幕都在存盘时的位置', START)
  await snap('01-open')

  await drag('t1', 'body', 30)
  await check('整条挪进空位：t1 到 50–100，t2 不动', { t1: [50, 100], t2: START.t2 })
  await undo()
  await check('按一次撤销，t1 回到原位', START)

  await drag('t1', 'right', 90)
  await check('拉长时碰到下一条就停：t1 到 20–110，t2 不动', { t1: [20, 110], t2: START.t2 })
  await snap('02-stops-at-next')
  await undo()
  await check('按一次撤销，长度回来', START)

  await drag('t1', 'right', 90, { back: 90 })
  await check('拉过头再拖回按下的地方：长度和原来一样', START)

  await drag('t2', 'left', -80)
  await check('往左拉也停在上一条的结尾：t2 到 70–170，t1 不动', { t1: START.t1, t2: [70, 170] })
  await undo()
  await check('按一次撤销，t2 回到原位', START)

  await drag('t1', 'body', 60)
  await check('整条挪去压住 t2：停在最近的空位 60–110，不盖住它', { t1: [60, 110], t2: START.t2 })
  await undo()
  await check('按一次撤销，回到原位', START)

  await drag('t1', 'body', 30, { release: false })
  await check('按住时字幕跟着鼠标走', { t1: [50, 100], t2: START.t2 })
  await session.win.keyboard.press('Escape')
  await check('拖到一半按 Esc：回到按下之前', START)
  await session.win.mouse.up()

  await captionAt('t1').click({ button: 'right' })
  const align = session.win.getByRole('menuitem', { name: uiText(LOCALE === 'en' ? 'en' : 'zh-CN', 'timelineEditor.context.alignToShot') })
  await clickOrFail(align, '右键对齐到所在镜头')
  await check('对齐到所在镜头：起点对到镜头开头，结尾停在 t2 前', { t1: [0, 110], t2: START.t2 })
  await undo()
  await check('对齐也能一次撤销', START)

  await captionAt('t2').click()
  const gone = await proveProbe(captionAt('t2'), '第二条字幕在轨上')
  await session.win.keyboard.press('Delete')
  await expectAbsent(captionAt('t2'), { provenBy: gone, message: '删掉第二条字幕' })
  await undo()
  await check('撤销删除：t2 回到原位', START)

  await drag('t1', 'body', 20)
  await check('最后一次改动：t1 到 40–90', { t1: [40, 90], t2: START.t2 })
  const projectFile = path.join(world.projects[0].lastKnownRootPath ?? world.projects[0].rootPath, '.nomi', 'project.json')
  await expect.poll(() => {
    const saved = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
    return (saved.payload?.timeline ?? saved.timeline).textClips.find((clip) => clip.id === 't1')?.startFrame
  }, { message: '改动存进项目文件', timeout: stationTimeout({ operations: 1 }) }).toBeLessThan(42)
  await session.app.close()
  session = await open()
  await check('关掉重开：两条字幕都在改后的位置', { t1: [40, 90], t2: START.t2 })
  await snap('03-reopened')
  console.log(`\n✅ 字幕轨走查通过：${passed} 项`)
} catch (error) {
  console.error(`\n❌ ${error.message}`)
  await snap('99-error').catch(() => {})
  process.exitCode = 1
} finally {
  await session.app.close().catch(() => {})
}
