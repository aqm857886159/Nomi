// 真鼠标走查：三镜、三句字幕、一段配音、一段配乐。手拖第 1 镜换到第 2 镜后面，字幕和配音还压在自己那一镜上，配乐一帧不动；
// 按一次撤销全回来。每一步看屏幕上的位置，再读一遍项目文件。
// 零模型额度：隔离临时资料，仓库里的测试素材，屏外窗口。
// 用法：pnpm run build && node tests/ux/timeline-follow-shot.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import { expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { assetUrl, LOCALE, snapTo, timelineProject } from './_timelineProject.mjs'

const PROJECT_ID = 'timeline-follow-shot'
const SHOT = 150
const media = (type, id, startFrame, endFrame, name) => ({
  id, type, sourceNodeId: `node-${id}`, label: id, url: assetUrl(PROJECT_ID, name),
  startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
})
/** 字要短：片段窄，长了截图里只剩省略号，看不出是哪一句。 */
const line = (id, zh, en, startFrame, endFrame) => ({ id, text: LOCALE === 'en' ? en : zh, style: 'caption', startFrame, endFrame })
const project = timelineProject(PROJECT_ID, {
  version: 1, fps: 30, scale: 1, playheadFrame: 0, transitions: [],
  textClips: [line('line-1', '一镜', '1st', 20, 90), line('line-2', '二镜', '2nd', 170, 240), line('line-3', '三镜', '3rd', 320, 390)],
  tracks: [
    { id: 'imageTrack', type: 'image', label: 'Image', clips: [] },
    { id: 'videoTrack', type: 'video', label: 'Video', clips: [1, 2, 3].map((n) => media('video', `shot-${n}`, (n - 1) * SHOT, n * SHOT, 'real-shot-640x360.mp4')) },
    // 配音在第 1 镜上；配乐从第 3 镜开头起、比画面长出一截，所以是铺底。
    { id: 'audioTrack', type: 'audio', label: 'Audio', clips: [media('audio', 'voice', 30, 130, 'real-narration.mp3'), media('audio', 'music', 300, 700, 'real-narration.mp3')] },
  ],
}, ['real-shot-640x360.mp4', 'real-narration.mp3'])

const BEFORE = { 'shot-1': 0, 'shot-2': 150, 'shot-3': 300, voice: 30, music: 300, 'line-1': 20, 'line-2': 170, 'line-3': 320 }
const AFTER = { ...BEFORE, 'shot-1': 150, 'shot-2': 0, voice: 180, 'line-1': 170, 'line-2': 20 }

const { app, win, panel } = await project.open('[data-text-clip-id="line-1"]')
const at = (id) => panel.locator(id.startsWith('line') ? `[data-text-clip-id="${id}"]` : `[data-testid="timeline-clip"][data-clip-id="${id}"]`)
/** 第 3 镜从头到尾不动，拿它当尺子把像素换成帧。每一段的右边留着 1 像素的缝，尺子要把它算回来。 */
async function ruler() {
  const box = await at('shot-3').boundingBox()
  const length = box.width + 1
  return { perFrame: length / SHOT, zero: box.x - length * 2 }
}
async function starts() {
  const { perFrame, zero } = await ruler()
  return Object.fromEntries(await Promise.all(Object.keys(BEFORE).map(async (id) => [id, Math.round(((await at(id).boundingBox()).x - zero) / perFrame)])))
}
async function check(message, want) {
  await expect.poll(async () => {
    const now = await starts()
    return Object.keys(want).every((id) => Math.abs(now[id] - want[id]) <= 1) || JSON.stringify(now)
  }, { message, timeout: stationTimeout({ operations: 1 }) }).toBe(true)
  console.log(`  ✓ ${message}`)
}
const saved = () => {
  const { tracks, textClips } = project.savedTimeline()
  return Object.fromEntries([...tracks.flatMap((track) => track.clips), ...textClips].map((clip) => [clip.id, clip.startFrame]))
}
const checkSaved = async (message, want) => {
  await expect.poll(saved, { message, timeout: stationTimeout({ operations: 1 }) }).toEqual(want)
  console.log(`  ✓ ${message}`)
}

try {
  await check('开项目：三镜、三句字幕、配音、配乐都在存盘时的位置', BEFORE)
  await snapTo(win, '01-open')

  const box = await at('shot-1').boundingBox()
  const { perFrame } = await ruler()
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  for (let step = 1; step <= 16; step += 1) await win.mouse.move(from.x + (170 * perFrame * step) / 16, from.y)
  await check('按住时字幕和配音就跟着换过去，配乐不动', AFTER)
  await snapTo(win, '02-dragging')
  await win.mouse.up()
  await check('松手：第 1 镜排到第 2 镜后面，各句字幕和配音还在自己那一镜上，配乐不动', AFTER)
  await snapTo(win, '03-dropped')
  await checkSaved('项目文件里也是这样', AFTER)

  await win.keyboard.press('ControlOrMeta+z')
  await check('按一次撤销：镜头、字幕、配音全回来', BEFORE)
  await snapTo(win, '04-undone')
  await checkSaved('项目文件也回来了', BEFORE)

  // 项目打开先到生成页、再切来剪辑页：点一下时间轴，空格就能放（藏起来的画布曾把空格接走）。
  await at('shot-3').click()
  const playhead = () => panel.locator('.workbench-timeline__playhead').evaluate((el) => el.style.transform)
  const parked = await playhead()
  await win.keyboard.press('Space')
  await expect.poll(playhead, { message: '点过片段后按空格开始播放', timeout: stationTimeout({ operations: 1 }) }).not.toBe(parked)
  await win.keyboard.press('Space')
  console.log('  ✓ 点过片段后按空格开始播放')
  console.log('\n✅ 跟着镜头走，走查通过')
} catch (error) {
  console.error(`\n❌ ${error.message}`)
  await snapTo(win, '99-error').catch(() => {})
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
}
