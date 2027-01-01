// 加一镜后马上操作顶栏，保留「撤销」和接下来要点的目标。只打开导出卡，不启动导出。
// pnpm run build && node tests/ux/preview-topbar-toast.walk.mjs [--out <目录>]
import fs from 'node:fs'
import path from 'node:path'
import { clickOrFail, expect, expectAbsent, expectHittable, expectOverlayReachable, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { longTimeline } from './_longTimeline.mjs'
import { setAppLanguage } from './_shell.mjs'
import { resizeWindow, timelineProject } from './_timelineProject.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { uiText } from './full-walk/invariants.mjs'

const out = walkEvidenceDir()
const id = 'preview-topbar-toast'
const project = timelineProject(id, (projectRoot) => {
  const content = longTimeline({ projectId: id, projectRoot, shotCount: 3 })
  // 留第三镜在片库。撤销后前两镜要原样保留。
  content.timeline.tracks.find((track) => track.type === 'video').clips.pop()
  return content
}, [], { width: 1440, height: 900 })

const { app, win, panel } = await project.open('[data-track-type="video"]', { 'nomi:locale:v1': 'zh-CN' })
const tile = win.locator('.workbench-preview [data-media-tile]:has([data-node-id="node-3"])').first()
const clips = panel.locator('[data-track-type="video"] [data-testid="timeline-clip"]')
const clipIds = () => clips.evaluateAll((items) => items.map((item) => item.dataset.clipId))
const notice = win.locator('.mantine-Notification-root:has([data-toast-action])')
const undo = notice.locator('[data-toast-action]')
const observations = []

async function checkPanel(locale, width, name, trigger, surface) {
  const tag = [locale, width, name].join('-')
  const before = await clipIds()
  expect(before, tag + ' 片中已有两镜').toHaveLength(2)
  await tile.hover()
  await clickOrFail(tile.locator('[data-add-to-timeline]'), tag + ' 加入第三镜')
  await expectVisible(undo, tag + ' 显示本次撤销')
  const provenBy = await proveProbe(notice, tag + ' 本次回执')
  await clickOrFail(win.locator('[data-shell-topbar] ' + trigger), tag + ' 打开顶栏浮层')
  const popup = win.locator(surface)
  await expectVisible(popup, tag + ' 浮层已展开')
  await screenshotSettled(win, { path: path.join(out, tag + '.png') })
  const [toast, card] = await Promise.all([notice.boundingBox(), popup.boundingBox()])
  if (!toast || !card) throw new Error(tag + ' 必须在提示和弹层同时可见时量')
  const dx = Math.min(toast.x + toast.width, card.x + card.width) - Math.max(toast.x, card.x)
  const dy = Math.min(toast.y + toast.height, card.y + card.height) - Math.max(toast.y, card.y)
  const overlap = Math.max(0, dx) * Math.max(0, dy)
  observations.push({ tag, toast, card, overlap })
  expect(overlap, tag + ' 提示不得遮住任何一处浮层').toBe(0)
  await expectOverlayReachable(popup, tag + ' 浮层整块可达')
  if (name === 'export') {
    const row = popup.locator('[data-export-aspect="16:9"]')
    await expectOverlayReachable(row, tag + ' 画幅整行')
    const box = row.getByRole('checkbox')
    await clickOrFail(box, tag + ' 取消横版')
    await expect(box).not.toBeChecked()
    await clickOrFail(box, tag + ' 重新选中横版')
    await expect(box).toBeChecked()
  }
  await expectHittable(undo, tag + ' 撤销没有被挡住')
  await expect(clips).toHaveCount(before.length + 1)
  // 按下可能先收掉弹层。跨过一帧再原地松开，不能因提示跳回而点空。
  await clickOrFail(undo, tag + ' 只撤掉第三镜', { delay: 90 })
  await expect.poll(clipIds, { message: tag + ' 原来的镜头和顺序不变' }).toEqual(before)
  await expectAbsent(notice, { provenBy, message: tag + ' 撤销后不留旧回执' })
  await expect(popup).toBeHidden()
}

try {
  for (const locale of ['zh-CN', 'en']) {
    if (locale === 'en') await setAppLanguage(win, locale)
    for (const width of [1440, 1024]) {
      await resizeWindow(app, win, width)
      const layout = uiText(locale, 'timelinePreview.previewLayout.title')
      for (const [name, trigger, surface] of [
        ['export', '[data-shell-export]', '[data-export-card]'],
        ['layout', '[aria-label="' + layout + '"]', '[role="menu"]:visible'],
        ['help', '[data-shell-help]', '[data-shell-help-menu]'],
        ['tasks', '[data-task-center-trigger]', '[data-nomi-right-panel="tasks"]'],
        ['project', '[data-shell-project-menu]', '[role="menu"]:visible'],
      ]) await checkPanel(locale, width, name, trigger, surface)
    }
  }
  console.log('顶栏浮层与加镜撤销全部通过', observations.length)
} finally {
  fs.writeFileSync(path.join(out, 'measurements.json'), JSON.stringify(observations, null, 2) + '\n')
  await app.close()
}
