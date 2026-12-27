// 时间轴走查共用：造一个只有时间轴的隔离项目，打开它停在预览页。改动存进项目文件，关掉可以再开。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { clickOrFail, expectVisible, screenshotSettled } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const LOCALE = process.env.NOMI_WALK_LOCALE ?? 'zh-CN'
export const SCHEME = process.env.NOMI_WALK_SCHEME ?? 'light'
const SHOT_DIR = walkEvidenceDir()

/** id 同时是项目名；fixtures 是 tests/ux/fixtures 里要拷进项目的素材，片段用 assetUrl 指它。 */
export const assetUrl = (id, name) => `nomi-local://asset/${id}/assets/generated/${name}`
export const snapTo = (win, name) => screenshotSettled(win, { path: path.join(SHOT_DIR, `${LOCALE}-${SCHEME}-${name}.png`) })

/** 把窗口改成这么宽，等各列重新排好。 */
export async function resizeWindow(app, win, width, height = 900) {
  await (await app.browserWindow(win)).evaluate((window, size) => window.setContentSize(size.width, size.height), { width, height })
  await win.setViewportSize({ width, height })
  await win.waitForTimeout(600)
}

/** 剪辑页片子上的按钮哪里不对：一颗都不许压扁，左右两组不许叠上，全屏要整颗在条里，现在的时间看得全，总长要么写全、要么整个不写。没有不对的就是空的。 */
export const playerBarWrong = (win) => win.locator('[data-preview-controls]:visible').first().evaluate((element) => {
  const box = (part) => part.getBoundingClientRect()
  const time = element.querySelector('[data-preview-timecode]')
  const [bar, whole, current, total, fullscreen] = [element, time, ...time.children, [...element.querySelectorAll('button')].at(-1)].map(box)
  // 挤的时候先吃亏的是播放键和前后一帧：全屏还在，它们却被压成一条。
  const squashed = [...element.querySelectorAll('button')].filter((button) => box(button).width < box(button).height - 0.5)
  const [left, right] = [...element.children].map(box)
  return [
    left.right <= right.left || left.bottom <= right.top ? '' : `左边一组到 ${left.right}，右边一组从 ${right.left} 开始`,
    squashed.length ? `压扁了：${squashed.map((button) => button.getAttribute('aria-label')).join('、')}` : '',
    fullscreen.left >= bar.left && fullscreen.right <= bar.right ? '' : `全屏在 ${fullscreen.left}–${fullscreen.right}，条到 ${bar.right}`,
    current.right <= whole.right ? '' : '现在的时间被切了',
    total.top >= whole.bottom || total.right <= whole.right ? '' : `总长切在 ${whole.right}，要到 ${total.right}`,
  ].filter(Boolean)
})

/**
 * timeline 给一张时间轴，或给 (素材写到哪个目录) => 项目内容（要带画布节点、分镜方案的长片用，见 _longTimeline.mjs）。
 * viewport 是窗口大小，不给就是走查常用的那个。
 */
export function timelineProject(id, timeline, fixtures = [], viewport = { width: 1280, height: 933 }) {
  const generationCanvas = { nodes: [], edges: [], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } }
  // 长片的内容要一次建进项目：建好以后再改项目文件，软件会当成「另一台电脑有新版本」拦在门口。
  const staged = makeTempDir(`nomi-${id}-assets-`)
  const { nodes = [], ...content } = typeof timeline === 'function' ? timeline(staged) : { timeline }
  const world = buildWorld({
    rootDir: makeTempDir(`nomi-${id}-`),
    projects: [{ id, name: id, payload: { ...content, generationCanvas: { ...generationCanvas, nodes } } }],
  })
  const root = world.projects[0].lastKnownRootPath ?? world.projects[0].rootPath
  fs.mkdirSync(path.join(root, 'assets', 'generated'), { recursive: true })
  for (const name of fixtures) fs.copyFileSync(path.join(repoRoot, 'tests/ux/fixtures', name), path.join(root, 'assets', 'generated', name))
  fs.cpSync(staged, root, { recursive: true })
  const projectFile = path.join(root, '.nomi', 'project.json')
  return {
    /** 项目自己的 .nomi 目录：要看项目文件的字节、旁边多了哪些文件时用。 */
    nomiDir: path.join(root, '.nomi'),
    /** 项目目录：要在外面动它的素材文件时用。 */
    root,
    savedTimeline() {
      const saved = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
      return saved.payload?.timeline ?? saved.timeline
    },
    /** storage：这一趟另外要预置的本机开关（例：`__nomiE2E` 让走查够得着画布数据）。 */
    async open(scrollTo, storage = {}) {
      const { app, win } = await launchNomiApp({
        name: id, world, settleMs: 1200, args: ['--disable-gpu'], viewportSize: viewport,
        mainRequire: [path.join(repoRoot, 'tests/ux/_quietWalk.cjs')],
        initialLocalStorage: { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi-color-scheme': SCHEME, 'nomi:locale:v1': LOCALE, ...storage },
      })
      win.setDefaultTimeout(stationTimeout({ operations: 1 }))
      const card = win.locator('[data-project-card]', { hasText: id }).first()
      await expectVisible(card, `项目库里有「${id}」`)
      await card.dblclick()
      await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '进入预览')
      const panel = win.locator('[data-shortcut-surface="timeline"]:visible').first()
      await expectVisible(panel, '预览页的时间轴')
      // 面板矮、行多的时候要看的那一行可能在下面，和用户一样先滚过去。
      await panel.locator(scrollTo).scrollIntoViewIfNeeded()
      await win.waitForTimeout(600)
      return { app, win, panel }
    },
  }
}
