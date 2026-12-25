// 真鼠标走查：项目被更新的 Nomi 加过一条轨、设过整轨静音，用这一版打开。提示说一次、能关掉；把第 1 镜拖到第 2 镜后面照样能存；
// 这一版看不到的一样不少、还在原位；第一次覆盖之前把原文件另留一份，再存、再打开都不多留。
// 再右键切开转场前面那两镜、右键复制一条字幕：新版写在转场、字幕上的内容跟着走，复制出来的字和样式和原来一样。
// 零模型额度：隔离临时资料，仓库里的测试素材，屏外窗口。
// 用法：pnpm run build && node tests/ux/timeline-newer-content.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import fs from 'node:fs'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { closeNomiApp } from './_launchApp.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { assetUrl, LOCALE, snapTo, timelineProject } from './_timelineProject.mjs'

const { newerTimeline } = tsxRequire('../../src/workbench/timeline/kernel/timelineNewerFile.testkit.ts', import.meta.url)
const PROJECT_ID = 'timeline-newer-content'
const FILES = { video: 'real-shot-640x360.mp4', image: 'test-upload.png', audio: 'real-narration.mp3' }
const NOTICE = '[data-testid="timeline-newer-content"]'
const SAYS = LOCALE === 'en' ? 'added in a newer version of Nomi' : '新版 Nomi 加的内容'

const timeline = newerTimeline()
// 复制的那条字幕挪过位置、放大过、换过字体：复制出来有没有带上，一眼看得出。
Object.assign(timeline.textClips.find((line) => line.id === 'line-2'), { position: { x: 0.35, y: 0.3 }, scale: 1.6, fontFamily: 'songti' })
for (const track of timeline.tracks) for (const clip of track.clips) clip.url = assetUrl(PROJECT_ID, FILES[clip.type])
const project = timelineProject(PROJECT_ID, timeline, Object.values(FILES))
const projectFile = path.join(project.nomiDir, 'project.json')
const originals = () => fs.readdirSync(project.nomiDir).filter((name) => name.startsWith('project.original-'))
const poll = (read, message) => expect.poll(read, { message, timeout: stationTimeout({ operations: 1 }) })
const step = (message) => console.log(`  ✓ ${message}`)

/** 这一版没画出来的东西：连同它在文件里排第几，一起拿来比。 */
const unseen = ({ version, resolution, markers, tracks, textClips, transitions }) => ({
  version, resolution, markers,
  tracks: tracks.map((track) => Object.entries(track).filter(([key]) => key !== 'clips')),
  otherTrack: tracks[2].clips,
  stillOnMain: tracks[0].clips.find((clip) => clip.id === 'still-on-main'),
  blend: tracks[0].clips.find((clip) => clip.id === 'shot-2').blend,
  unreadableLine: textClips[1],
  outline: textClips.find((clip) => clip.id === 'line-2').outline,
  glitch: transitions.find((transition) => transition.type === 'glitch'),
})
const pickFromMenu = async (win, target, item) => {
  await target.click()
  await target.click({ button: 'right' })
  await clickOrFail(win.locator(`[data-menu-item="${item}"]:visible`), `右键菜单里的 ${item}`)
}
const startOf = (id) => project.savedTimeline().tracks[0].clips.find((clip) => clip.id === id).startFrame

const written = fs.readFileSync(projectFile)
const before = unseen(project.savedTimeline())
let opened = await project.open('[data-text-clip-id="line-1"]')
try {
  const { win, panel } = opened
  const notice = win.locator(`${NOTICE}:visible`)
  await expect(notice, '打开就说有新版加的内容').toContainText(SAYS)
  const [box, area] = [await notice.boundingBox(), await panel.boundingBox()]
  if (box.y + box.height > area.y) throw new Error(`提示条压住了时间轴：${JSON.stringify({ box, area })}`)
  await snapTo(win, '01-open')
  step('打开：提示条在，没压住时间轴')
  await win.waitForTimeout(3000)
  if (!fs.readFileSync(projectFile).equals(written)) throw new Error('只是打开，项目文件就变了')
  expect(originals(), '只是打开，不另留原文件').toEqual([])
  step('只是打开：项目文件一个字节没变，也没有多出文件')

  const seen = await proveProbe(notice, '提示条（关掉以后用同一个探针证它没了）')
  await clickOrFail(notice.getByRole('button'), '点提示条上的关闭')
  await expectAbsent(win.locator(`${NOTICE}:visible`), { provenBy: seen, message: '关掉以后提示条不在了' })
  await snapTo(win, '02-dismissed')
  step('点一下就关掉')

  const shot = await panel.locator('[data-testid="timeline-clip"][data-clip-id="shot-1"]').boundingBox()
  const from = { x: shot.x + shot.width / 2, y: shot.y + shot.height / 2 }
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  for (let n = 1; n <= 16; n += 1) await win.mouse.move(from.x + (shot.width * 1.2 * n) / 16, from.y)
  await win.mouse.up()
  await poll(() => startOf('shot-2') === 0 && startOf('shot-1') >= 60, '第 1 镜排到第 2 镜后面，存进了项目文件').toBe(true)
  await snapTo(win, '03-moved')
  expect(unseen(project.savedTimeline()), '看不到的一样不少、还在原位').toEqual(before)
  step('拖第 1 镜能存；这一版看不到的一样不少、还在原位')

  const kept = originals()
  expect(kept, '原文件另留了一份').toHaveLength(1)
  if (!fs.readFileSync(path.join(project.nomiDir, kept[0])).equals(written)) throw new Error('另留的那份和存盘前不一样')
  step(`原文件另留了一份，和存盘前一个字节不差（${kept[0]}）`)

  await win.keyboard.press('ControlOrMeta+z')
  await poll(() => [startOf('shot-1'), startOf('shot-2')], '撤销也存进了项目文件').toEqual([0, 60])
  await closeNomiApp(opened.app)
  opened = await project.open('[data-text-clip-id="line-1"]')
  await expect(opened.win.locator(`${NOTICE}:visible`), '重新打开项目，再说一次').toContainText(SAYS)
  expect(unseen(project.savedTimeline()), '撤销、重开以后还是一样不少').toEqual(before)
  expect(originals(), '没有多留').toEqual(kept)
  step('撤销、关掉重开：一样不少，提示再说一次，原文件没有多留')

  const { win: again, panel: lane } = opened
  // 点在正中间，播放头就落在那里，右键「分割」从那里切。
  for (const id of ['shot-1', 'shot-2']) await pickFromMenu(again, lane.locator(`[data-testid="timeline-clip"][data-clip-id="${id}"]`), 'split')
  const seams = () => project.savedTimeline().transitions
  await poll(() => project.savedTimeline().tracks[0].clips.length, '两镜各切成两段，存进了项目文件').toBe(7)
  const shots = project.savedTimeline().tracks[0].clips
  const tailOf = (id) => shots.find((clip) => clip.startFrame === shots.find((head) => head.id === id).endFrame).id
  expect(seams(), '转场跟到后半段，新版写在上面的内容一样不少').toEqual([
    { ...timeline.transitions[0], fromClipId: tailOf('shot-1') },
    { ...timeline.transitions[1], fromClipId: tailOf('shot-2') },
    timeline.transitions[2],
  ])
  await snapTo(again, '04-split')
  step('右键切开转场前面那两镜：转场跟到后半段，新版写在上面的内容、没见过的类型都还在')

  const line = lane.locator('[data-text-clip-id="line-2"]')
  await pickFromMenu(again, line, 'duplicate')
  const lines = () => project.savedTimeline().textClips
  await poll(() => lines().length, '多了一条字幕，存进了项目文件').toBe(4)
  const copied = lines().find((item) => item.id === 'line-2-copy')
  expect(copied, '字、样式、位置、大小、字体和新版写的内容都带过去了，紧跟在后面').toEqual({ ...timeline.textClips[2], id: 'line-2-copy', startFrame: 110, endFrame: 160 })
  await lane.locator('[data-text-clip-id="line-2-copy"]').click()
  await snapTo(again, '05-copied-line')
  step('右键复制字幕：和原来一样，紧跟在后面')
  console.log('\n✅ 新版加的内容，走查通过')
} catch (error) {
  console.error(`\n❌ ${error.message}`)
  await snapTo(opened.win, '99-error').catch(() => {})
  process.exitCode = 1
} finally {
  await opened.app.close().catch(() => {})
}
