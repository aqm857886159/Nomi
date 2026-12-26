// 真窗口走查：播放头停在没有画面的地方，大预览和生成页的小窗说的，和时间轴上那一段是同一件事。
// 8 镜的项目：第 2 镜生成到 46%、第 3 镜还没有画面、第 4 镜从时间轴上拿掉（真空隙）、第 5 镜没生成出来也没有上一版、
// 第 6 镜的文件中途被挪走再放回、第 7 镜是连不上的网络地址。最后把画面和字幕全删掉，只剩配乐。
// 零模型额度：隔离临时资料，仓库里的测试素材，屏外窗口。「生成中」由走查写进画布数据，不真的发请求。
// 用法：pnpm run build && node tests/ux/timeline-playhead-notice.walk.mjs [--out <截图目录>]
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark
import fs from 'node:fs'
import path from 'node:path'
import { clickOrFail, expect, expectVisible } from './_assert.mjs'
import { longTimeline, shotClipId } from './_longTimeline.mjs'
import { switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { LOCALE, snapTo, timelineProject } from './_timelineProject.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const PROJECT = 'timeline-playhead-notice'
const GENERATING = 2
const ABSENT = 3
const GAP = 4
const FAILED = 5
const LOST = 6
const REMOTE = 7
const REFUSED = '[vendor-error:{"provider":"apimart","code":"1301","status":400,"message":"内容安全审核拒绝：画面描述含违规敏感元素"}] 内容安全审核拒绝：画面描述含违规敏感元素'
const timeout = stationTimeout({ operations: 1 })
const text = (key, values) => (values ? uiTextWith(LOCALE, key, values) : uiText(LOCALE, key))
const shot = (number) => (LOCALE === 'en' ? `Shot ${String(number).padStart(2, '0')}` : `镜 ${String(number).padStart(2, '0')}`)
async function until(message, read, wrong) {
  await expect.poll(async () => wrong(await read()), { message, timeout }).toEqual([])
  console.log(`  ✓ ${message}`)
}

const project = timelineProject(PROJECT, (projectRoot) => {
  const content = longTimeline({ projectId: PROJECT, projectRoot, locale: LOCALE, shotCount: 8 })
  const video = content.timeline.tracks.find((track) => track.type === 'video')
  const pictureless = [GENERATING, ABSENT, FAILED].map(shotClipId)
  video.clips = video.clips.filter((clip) => clip.id !== shotClipId(GAP)).map(({ url, ...clip }) => {
    if (pictureless.includes(clip.id)) return clip
    return { ...clip, url: clip.id === shotClipId(REMOTE) ? 'https://nomi-walk.invalid/shot-07.mp4' : url }
  })
  return {
    ...content,
    nodes: content.nodes.map(({ result, ...node }) => {
      const number = Number(node.id.slice('node-'.length))
      if (number === GENERATING || number === ABSENT) return { ...node, status: 'idle' }
      if (number === FAILED) return { ...node, status: 'error', error: REFUSED }
      return { ...node, result }
    }),
  }
}, [], { width: 1440, height: 900 })
const lostFile = path.join(project.root, 'assets', 'generated', `${shotClipId(LOST)}.mp4`)
const elsewhere = path.join(path.dirname(project.root), 'moved-away.mp4')

const generating = [shot(GENERATING), text('timelineEditor.clip.generating', { percent: 46 })]
const absent = [text('timelineEditor.clip.absent', { clip: shot(ABSENT) })]
const failed = [text('timelineEditor.toolbar.failed', { clip: shot(FAILED) }), text('generationCommon.observability.error.contentPolicy.requestReason')]
const lost = [text('timelineEditor.clip.lost', { clip: shot(LOST) }), text('timelineEditor.clip.lostHelp')]

const { app, win, panel } = await project.open('[data-track-type="video"]', { __nomiE2E: '1' })
try {
  /** 一扇预览窗：在哪一页、这一页的时间轴、说明从哪读。 */
  const windows = {
    big: { name: '大预览', timeline: panel, stage: win.locator('.workbench-preview-player__stage:visible').first() },
    mini: { name: '小窗', timeline: win.locator('.workbench-generation__timeline .workbench-timeline').first(), stage: win.locator('.workbench-timeline-minipreview:visible').first() },
  }
  const readNotice = ({ stage }) => stage.evaluate((root) => {
    const notice = root.querySelector('[data-playhead-notice]')
    if (!notice?.offsetWidth) return { kind: '', lines: [] }
    const frame = root.getBoundingClientRect()
    const { left, right, top, bottom } = notice.getBoundingClientRect()
    return { kind: notice.dataset.playheadNotice, lines: [...notice.children].map((line) => line.textContent), spills: left < frame.left - 1 || right > frame.right + 1 || top < frame.top - 1 || bottom > frame.bottom + 1 }
  })
  const clipAt = (view, number) => view.timeline.locator(`[data-testid="timeline-clip"][data-clip-id="${shotClipId(number)}"]`)
  const stateOf = (view, number) => clipAt(view, number).evaluate((clip) => ({ state: clip.dataset.clipState ?? '', head: clip.querySelector('[data-clip-layer="head"]').innerText, warned: Boolean(clip.querySelector('.tabler-icon-alert-triangle')) }))
  /** 和用户一样点标尺：落在这一镜正中；空隙就落在前后两镜之间。 */
  async function park(view, number) {
    const box = async (which) => (await clipAt(view, which).boundingBox())
    const from = number === GAP ? await box(number - 1) : await box(number)
    const to = number === GAP ? await box(number + 1) : from
    const x = number === GAP ? (from.x + from.width + to.x) / 2 : from.x + from.width / 2
    const ruler = await view.timeline.locator('.workbench-timeline__ruler-content').boundingBox()
    await win.mouse.click(x, ruler.y + ruler.height / 2)
    await win.mouse.move(5, 5)
  }
  const says = (kind, lines) => (seen) => (seen.kind === kind && lines.every((line, index) => seen.lines[index]?.includes(line)) && !seen.spills ? [] : [JSON.stringify(seen)])

  async function stations(key) {
    const view = windows[key]
    console.log(`\n【${view.name}】`)
    for (const [number, kind, lines, what] of [
      [GENERATING, 'generating', generating, '正在生成的那一镜：写哪一镜、走到 46%'],
      [ABSENT, 'absent', absent, '还没有画面的那一镜：说哪一镜还没有，不说是空隙'],
      [FAILED, 'failed', failed, '没生成出来的那一镜：说哪一镜、为什么'],
    ]) {
      await park(view, number)
      await until(what, () => readNotice(view), says(kind, lines))
      expect((await stateOf(view, number)).state, '时间轴上那一段是同一个状态').toBe(kind)
      await snapTo(win, `30-${key}-${kind}`)
    }
    await park(view, GAP)
    // 小窗只留一句，大预览上面还有「画面」两个字。
    await until('真的空隙：照旧说是空隙、导出时是黑场', () => readNotice(view), ({ kind, lines }) => (kind === 'gap' && lines.at(-1) === text('timelinePreview.gapHint') ? [] : [kind, ...lines]))
    await snapTo(win, `30-${key}-gap`)
    await park(view, REMOTE)
    await until('连不上的网络地址：时间轴上不标红，也不说找不到', () => stateOf(view, REMOTE), ({ state, warned }) => (state === '' && !warned ? [] : [state]))
    expect((await readNotice(view)).kind, '预览也不说找不到').toBe('')
  }
  /** 切走再切回 Nomi：窗口拿回焦点那一刻会重新问一遍文件在不在。 */
  const comeBack = async () => {
    await win.waitForTimeout(1_200)
    await win.evaluate(() => window.dispatchEvent(new Event('focus')))
  }
  async function moveAwayAndBack(key) {
    const view = windows[key]
    await park(view, LOST)
    await until('文件还在：第 6 镜放得出画面', () => readNotice(view), ({ kind }) => (kind === '' ? [] : [kind]))
    fs.renameSync(lostFile, elsewhere)
    await comeBack()
    await until('文件被挪走、切回 Nomi：预览写「镜 06 的素材找不到」和怎么办', () => readNotice(view), says('lost', lost))
    await until('时间轴上那一段名字条变红、带警告；别的镜都不标红', async () => Promise.all([1, LOST, REMOTE, 8].map(async (number) => [number, await stateOf(view, number)])), (seen) => seen.flatMap(([number, { state, warned }]) => ((number === LOST ? state === 'lost' && warned : state === '' && !warned) ? [] : [`${number} ${state}`])))
    await snapTo(win, `31-${key}-lost`)
    fs.renameSync(elsewhere, lostFile)
    await comeBack()
    await until('放回原处、切回 Nomi：不用重开项目就好了', async () => [await readNotice(view), await stateOf(view, LOST)], ([{ kind }, { state, warned }]) => (kind === '' && state === '' && !warned ? [] : [kind, state]))
    await until('画面也重新抽出来了', () => clipAt(view, LOST).locator('[data-clip-layer="picture"] [style*="background-image"]').count(), (count) => (count > 0 ? [] : ['还是空的']))
    await snapTo(win, `32-${key}-back`)
  }

  await win.evaluate((id) => {
    const updatedAt = Date.now()
    window.__nomiCanvasStore.getState().updateNode(id, { status: 'running', runs: [{ id: 'walk-run', status: 'running', startedAt: updatedAt, updatedAt }], progress: { heartbeat: { phase: 'generating', updatedAt }, report: { percent: 46, updatedAt }, updatedAt } })
  }, `node-${GENERATING}`)
  await stations('big')
  await moveAwayAndBack('big')

  await switchWorkspace(win, 'generation', '去生成页')
  await clickOrFail(win.locator('[data-timeline-strip]').first(), '点开时间轴')
  await expectVisible(windows.mini.timeline, '生成页下面的时间轴')
  await clickOrFail(win.locator('.workbench-timeline-minipreview__pill:visible').first(), '点开画面小窗')
  await expectVisible(windows.mini.stage, '小窗里的画面')
  await stations('mini')
  await moveAwayAndBack('mini')

  console.log('\n【画面和字幕全删，只剩配乐】')
  // 生成页不画字幕那一行，回预览页才删得到它们。
  await switchWorkspace(win, 'preview', '回预览页')
  const rest = panel.locator('[data-track-type="video"] [data-testid="timeline-clip"], [data-text-clip-id]')
  await expectVisible(panel.locator('[data-text-clip-id]').first(), '片子里有字幕')
  for (let left = await rest.count(); left > 0; left -= 1) {
    await rest.first().click()
    await win.keyboard.press('Backspace')
    await expect(rest).toHaveCount(left - 1, { timeout })
  }
  await expect(panel.locator('[data-track-type="audio"] [data-testid="timeline-clip"]'), '配乐还在').toHaveCount(1)
  const blank = ({ kind, lines }) => (kind === 'empty' && lines.at(-1) === text('timelinePreview.emptyHint') ? [] : [kind, ...lines])
  await until('大预览是平常的空状态，不说是空隙', () => readNotice(windows.big), blank)
  await win.mouse.move(5, 5)
  await snapTo(win, '33-big-music-only')
  const musicOnly = await readNotice(windows.big)
  await switchWorkspace(win, 'generation', '去生成页')
  await until('小窗也是', () => readNotice(windows.mini), blank)
  await snapTo(win, '33-mini-music-only')
  await switchWorkspace(win, 'preview', '回预览页')
  await panel.locator('[data-track-type="audio"] [data-testid="timeline-clip"]').click()
  await win.keyboard.press('Backspace')
  await expect(panel.locator('[data-timeline-empty]'), '一段都没有了').toBeVisible({ timeout })
  expect(await readNotice(windows.big), '和一段都没有时是同一句话').toEqual(musicOnly)
  await snapTo(win, '34-big-nothing')
  console.log('\n✅ 预览说的和时间轴说的是同一件事，走查通过')
} catch (error) {
  await snapTo(win, '98-error-notice').catch(() => {})
  console.error(`\n❌ ${error.message}`)
  process.exitCode = 1
} finally {
  await app.close()
}
