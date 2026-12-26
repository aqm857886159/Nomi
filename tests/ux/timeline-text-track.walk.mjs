// 字幕轨的真鼠标走查：在预览页的时间轴上拖一条字幕、拉它的边、拉过头、压到另一条、右键对齐到镜头、删掉，
// 每一步看三件事：落在哪、另一条字幕动没动、按一次撤销回不回得去。最后关掉项目重开，字幕还在原位。
// 为什么有它：在它之前没有一条走查碰过字幕轨，拉长压住下一条、右键对齐撤销不了都是用户那边才看得到的。
// 零模型额度：隔离临时资料，仓库里的测试图片，屏外窗口。
// 用法：pnpm run build && node tests/ux/timeline-text-track.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { assetUrl, LOCALE, snapTo, timelineProject } from './_timelineProject.mjs'
import { uiText } from './full-walk/invariants.mjs'

const PROJECT_ID = 'timeline-text-track'
const SHOT_FRAMES = 150
const START = { t1: [20, 70], t2: [110, 170] }

const url = assetUrl(PROJECT_ID, 'hires-detail-1024x1792.png')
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

const project = timelineProject(PROJECT_ID, timeline, ['hires-detail-1024x1792.png'])
const open = () => project.open('[data-text-clip-id="t1"]')

let session = await open()
const captionAt = (id) => session.panel.locator(`[data-text-clip-id="${id}"]`)
const box = (locator) => locator.boundingBox()

// 只看屏幕：用没动过的第一镜当尺子，把字幕的像素位置换算成帧。每一段的右边留着 1 像素的缝，量长度时要算回来。
async function frames() {
  const ruler = await box(session.panel.locator('[data-testid="timeline-clip"][data-clip-id="shot-1"]'))
  const perFrame = (ruler.width + 1) / SHOT_FRAMES
  const spans = {}
  for (const id of ['t1', 't2']) {
    if (!(await captionAt(id).count())) continue
    const b = await box(captionAt(id))
    spans[id] = [Math.round((b.x - ruler.x) / perFrame), Math.round((b.x + b.width + 1 - ruler.x) / perFrame)]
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
const snap = (name) => snapTo(session.win, name)

/** 从字幕的某处按下，逐步拖 frames 帧；inside 是抓在离边多远的地方；back 给了就先拖过头再拖回来；release=false 时停在按住。 */
async function drag(id, at, deltaFrames, { back = 0, release = true, inside = 2 } = {}) {
  const { mouse } = session.win
  const b = await box(captionAt(id))
  const { perFrame } = await frames()
  const from = { x: at === 'left' ? b.x + inside : at === 'right' ? b.x + b.width - inside : b.x + b.width / 2, y: b.y + b.height / 2 }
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

  // 把手宽 6：抓在里侧、中间、外侧，拖同样远就该到同一帧，拖回按下的地方就该一帧不差。
  const exact = async (id) => { const now = await box(captionAt(id)); return [now.x, now.width] }
  for (const [edge, delta, want] of [['right', 20, { t1: [20, 90] }], ['right', -40, { t1: [20, 30] }], ['left', -16, { t1: [4, 70] }], ['left', 30, { t1: [50, 70] }]]) {
    const ends = []
    for (const [where, inside] of [['里侧', 5.5], ['中间', 3], ['外侧', 0.5]]) {
      const before = await exact('t1')
      await drag('t1', edge, delta, { inside, release: false })
      await check(`抓住${edge === 'left' ? '左' : '右'}把手${where}拖 ${delta} 帧`, { ...want, t2: START.t2 })
      ends.push(await exact('t1'))
      await session.win.mouse.up()
      await undo()
      await check('　按一次撤销，回到原位', START)
      await drag('t1', edge, delta, { inside, back: delta })
      await expect.poll(() => exact('t1'), { message: '　拖出去再拖回按下的地方：一帧不差', timeout: stationTimeout({ operations: 1 }) }).toEqual(before)
    }
    expect(ends[1], '抓在把手哪里都到同一帧').toEqual(ends[0])
    expect(ends[2], '抓在把手哪里都到同一帧').toEqual(ends[0])
  }

  await drag('t1', 'body', 30)
  await check('先挪一次：t1 到 50–100', { t1: [50, 100], t2: START.t2 })
  for (const inside of [5.5, 3, 0.5]) await drag('t1', 'right', 0, { inside })
  await check('按住把手不拖就松手：长度没变', { t1: [50, 100], t2: START.t2 })
  await undo()
  await check('按下不拖没有记成一步：按一次撤销，退掉的是刚才那次挪', START)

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
  const moved = { t1: [40, 90], t2: START.t2 }
  await check('最后一次改动：t1 到 40–90，t2 不动', moved)
  // 原来的起点 20 也小于 42。等同一次存盘里两条字幕的起止帧都正确再关窗。
  await expect.poll(() => {
    const { textClips } = project.savedTimeline()
    return Object.fromEntries(textClips.map(({ id, startFrame, endFrame }) => [id, [startFrame, endFrame]]))
  }, { message: '改后两条字幕的起止帧存进项目文件', timeout: stationTimeout({ operations: 1 }) }).toEqual(moved)
  await session.app.close()
  session = await open()
  await check('关掉重开：两条字幕都在改后的位置', moved)
  await snap('03-reopened')
  console.log(`\n✅ 字幕轨走查通过：${passed} 项`)
} catch (error) {
  console.error(`\n❌ ${error.message}`)
  await snap('99-error').catch(() => {})
  process.exitCode = 1
} finally {
  await session.app.close().catch(() => {})
}
