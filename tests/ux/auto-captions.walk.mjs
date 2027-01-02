// 真鼠标走查：说话的片子点一下「自动字幕」，字幕自己上好，逐句能改；再裁、再挪、再删，那一段的字幕跟着裁、跟着挪、跟着没。
// 走两趟点击：第一趟识别文件还没下载，先问，点「先不下」什么都不留；第二趟素材已经听过（稿子由主人的写口放进去），不用等引擎。
// 真的从头听一遍要 574 MB 的识别文件，公共机器上没有，那一趟由做这件事的人在本机走。
// 零模型额度：隔离临时资料，仓库里的测试素材，屏外窗口。
// 用法：pnpm run build && node tests/ux/auto-captions.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import fs from 'node:fs'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'
import { clickOrFail, expect, expectAbsent, expectVisible, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { assetUrl, LOCALE, snapTo, timelineProject } from './_timelineProject.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const { localSpeechEngineForPlatform } = tsxRequire('../../electron/shared/localSpeech/localSpeechAssets.ts', import.meta.url)
const HAS_LOCAL_SPEECH_ENGINE = Boolean(localSpeechEngineForPlatform())

const PROJECT_ID = 'auto-captions'
const SHOT = 150
const FILES = ['talk-1.mp4', 'talk-2.mp4']
/** 每份素材里说了什么：词、第几秒开始、第几秒说完。第 1 镜两句，第 2 镜一句。 */
const SAID = [
  [[['今天', 0.4, 0.8], ['先', 0.8, 1], ['说', 1, 1.2], ['剪辑', 1.2, 1.8]], [['再', 3, 3.2], ['说', 3.2, 3.4], ['字幕', 3.4, 4.2]]],
  [[['最后', 1, 1.5], ['导出', 1.5, 2.3]]],
]
const talk = (index) => ({
  id: `shot-${index + 1}`, type: 'video', sourceNodeId: `node-${index + 1}`, label: `S${index + 1}`, url: assetUrl(PROJECT_ID, FILES[index]),
  startFrame: index * SHOT, endFrame: (index + 1) * SHOT, frameCount: SHOT, offsetStartFrame: 0, offsetEndFrame: 0,
})
const project = timelineProject(PROJECT_ID, (staged) => {
  const dir = path.join(staged, 'assets', 'generated')
  fs.mkdirSync(dir, { recursive: true })
  for (const name of FILES) fs.copyFileSync(new URL('./fixtures/real-shot-640x360.mp4', import.meta.url), path.join(dir, name))
  return { timeline: {
    version: 1, fps: 30, scale: 2, playheadFrame: 0, transitions: [], textClips: [],
    tracks: [
      { id: 'imageTrack', type: 'image', label: 'Image', clips: [] },
      { id: 'videoTrack', type: 'video', label: 'Video', clips: [talk(0), talk(1)] },
      { id: 'audioTrack', type: 'audio', label: 'Audio', clips: [] },
    ],
  } }
})

/** 当作软件以前听过这两份素材：稿子由存稿的那个主人自己写进项目。 */
function heardBefore() {
  const { computeSourceFingerprint, listProjectMediaAssets, persistCachedTranscriptAsset } = tsxRequire('../../electron/video/transcriptCache.ts', import.meta.url)
  const restore = project.world.activate()
  try {
    FILES.forEach((name, index) => {
      const url = assetUrl(PROJECT_ID, name), asset = listProjectMediaAssets(PROJECT_ID).find((each) => each.url === url)
      if (!asset) throw new Error(`项目里找不到 ${name}`)
      persistCachedTranscriptAsset(PROJECT_ID, {
        version: 1, sourceAssetId: asset.id, sourceUrl: url, sourceFingerprint: computeSourceFingerprint(PROJECT_ID, url, asset.data),
        language: 'zh', hasAudio: true, status: 'complete', complete: true, vendorKey: 'local-speech', modelKey: 'whisper-cpp-local', updatedAt: new Date(0).toISOString(),
        segments: SAID[index].map((words) => ({
          start: words[0][1], end: words.at(-1)[2], text: words.map(([text]) => text).join(''), words: words.map(([text, start, end]) => ({ text, start, end })),
        })),
      })
    })
  } finally { restore() }
}

const { app, win, panel } = await project.open('[data-clip-id="shot-1"]')
const step = (message) => console.log(`  ✓ ${message}`)
const notice = (kind) => win.locator(`[data-auto-captions="${kind}"]:visible`)
const autoCaptions = async () => {
  await clickOrFail(win.locator('[data-preview-controls]').getByRole('button', { name: uiText(LOCALE, 'timelinePreview.addText'), exact: true }), '打开「文字」')
  await clickOrFail(win.getByRole('menuitem', { name: uiText(LOCALE, 'timelinePreview.autoCaptions.action') }), '点「自动字幕」')
}
/** 时间轴上的字幕，从左到右：字、从第几帧到第几帧。读项目文件，屏幕上的位置另看。 */
const lines = () => project.savedTimeline().textClips.map(({ text, startFrame, endFrame }) => [text, startFrame, endFrame]).sort((a, b) => a[1] - b[1])
const check = async (message, want) => {
  await expect.poll(lines, { message, timeout: stationTimeout({ operations: 1 }) }).toEqual(want)
  await expect(panel.locator('[data-text-clip-id]'), `${message}：时间轴上看得见的条数`).toHaveCount(want.length)
  step(message)
}
const undo = () => win.keyboard.press('ControlOrMeta+z')
const shot = (id) => panel.locator(`[data-testid="timeline-clip"][data-clip-id="${id}"]`)
async function drag(id, at, frames) {
  const box = await shot(id).boundingBox()
  const { startFrame, endFrame } = project.savedTimeline().tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)
  const perFrame = (box.width + 1) / (endFrame - startFrame)
  const from = { x: at === 'left' ? box.x + 3 : at === 'right' ? box.x + box.width - 3 : box.x + box.width / 2, y: box.y + (at === 'middle' ? box.height / 2 : 6) }
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  for (let move = 1; move <= 16; move += 1) await win.mouse.move(from.x + (frames * perFrame * move) / 16, from.y)
  await win.mouse.up()
}

const ALL = [['今天先说剪辑', 12, 54], ['再说字幕', 90, 126], ['最后导出', 180, 219]]
try {
  await autoCaptions()
  if (HAS_LOCAL_SPEECH_ENGINE) {
    const asked = await proveProbe(notice('ask'), '第一次用：先问要不要下载识别文件')
    await expect(notice('ask')).toContainText(/57\d MB/)
    await snapTo(win, '01-ask')
    await clickOrFail(notice('ask').getByRole('button', { name: uiText(LOCALE, 'timelinePreview.autoCaptions.later') }), '先不下')
    await expectAbsent(notice('ask'), { provenBy: asked, message: '点「先不下」：那一条收走' })
    await check('点「先不下」：一条字幕都没多', [])
  } else {
    // 当前平台（如 Linux CI）未随包提供本机语音引擎：首次触发应如实报告没听成，不加空字幕；已有缓存稿的字幕编辑与跟随仍照常验证。
    await expectVisible(notice('done'), '当前平台无本机语音引擎：如实提示没听成')
    await expect(notice('done')).toContainText(uiTextWith(LOCALE, 'timelinePreview.autoCaptions.failed', { clips: FILES.length }))
    await snapTo(win, '01-unsupported')
    await check('无本机语音引擎：一条字幕都没多', [])
    await clickOrFail(notice('done').getByRole('button', { name: uiText(LOCALE, 'timelinePreview.autoCaptions.close') }), '关掉提示')
  }

  heardBefore()
  await autoCaptions()
  await check('点一下：说话的地方全有字幕，时间对着话', ALL)
  await expectVisible(notice('done'), '加了几句说清楚')
  await snapTo(win, '02-added')
  await autoCaptions()
  await expect(notice('done')).toContainText(uiText(LOCALE, 'timelinePreview.autoCaptions.already'))
  await check('再点一次：不会叠出第二份', ALL)
  await clickOrFail(notice('done').getByRole('button', { name: uiText(LOCALE, 'timelinePreview.autoCaptions.close') }), '关掉那一条')

  await panel.locator('[data-text-clip-id]').first().dblclick()
  const typing = win.locator('textarea:focus')
  await typing.fill('今天先讲剪辑')
  await typing.press('Enter')
  ALL[0][0] = '今天先讲剪辑'
  await check('听错的字双击就改', ALL)

  await shot('shot-1').click()
  await drag('shot-1', 'right', -40)
  // 裁短一镜，后面的镜头跟着往前靠（12-28 起的默认），字幕跟着各自那一镜走。
  await check('裁掉第 1 镜的尾巴：那一句跟着短，后面那句跟着第 2 镜往前靠', [['今天先讲剪辑', 12, 54], ['再说字幕', 90, 110], ['最后导出', 140, 179]])
  await snapTo(win, '03-trimmed')
  await undo()
  await check('撤销：回来', ALL)

  await drag('shot-1', 'middle', 170)
  await check('第 1 镜拖到第 2 镜后面：各句跟着自己那一镜', [['最后导出', 30, 69], ['今天先讲剪辑', 162, 204], ['再说字幕', 240, 276]])
  await snapTo(win, '04-moved')
  await undo()
  await check('撤销：回来', ALL)

  await shot('shot-2').click()
  await win.keyboard.press('Delete')
  await check('删掉第 2 镜：它那一句跟着没', ALL.slice(0, 2))
  await snapTo(win, '05-deleted')
  await undo()
  await check('撤销：回来', ALL)
  await undo()
  await undo()
  await check('撤销改字，再撤销一次：自动上的字幕整批收走，只用一步', [])
  console.log('\n✅ 自动字幕，走查通过')
} catch (error) {
  console.error(`\n❌ ${error.message}`)
  await snapTo(win, '99-error').catch(() => {})
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
}
