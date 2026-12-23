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

/**
 * timeline 给一张时间轴，或给 (项目目录) => 项目内容（要带画布节点、分镜方案的长片用，见 _longTimeline.mjs）。
 * viewport 是窗口大小，不给就是走查常用的那个。
 */
export function timelineProject(id, timeline, fixtures = [], viewport = { width: 1280, height: 933 }) {
  const generationCanvas = { nodes: [], edges: [], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } }
  const world = buildWorld({
    rootDir: makeTempDir(`nomi-${id}-`),
    projects: [{
      id, name: id,
      payload: { ...(typeof timeline === 'function' ? {} : { timeline }), generationCanvas },
    }],
  })
  const root = world.projects[0].lastKnownRootPath ?? world.projects[0].rootPath
  fs.mkdirSync(path.join(root, 'assets', 'generated'), { recursive: true })
  for (const name of fixtures) fs.copyFileSync(path.join(repoRoot, 'tests/ux/fixtures', name), path.join(root, 'assets', 'generated', name))
  const projectFile = path.join(root, '.nomi', 'project.json')
  if (typeof timeline === 'function') {
    const { nodes, ...content } = timeline(root)
    const record = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
    record.payload = { ...record.payload, ...content, generationCanvas: { ...generationCanvas, nodes } }
    fs.writeFileSync(projectFile, JSON.stringify(record, null, 1))
  }
  return {
    savedTimeline() {
      const saved = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
      return saved.payload?.timeline ?? saved.timeline
    },
    async open(scrollTo) {
      const { app, win } = await launchNomiApp({
        name: id, world, settleMs: 1200, args: ['--disable-gpu'], viewportSize: viewport,
        mainRequire: [path.join(repoRoot, 'tests/ux/_quietWalk.cjs')],
        initialLocalStorage: { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi-color-scheme': SCHEME, 'nomi:locale:v1': LOCALE },
      })
      win.setDefaultTimeout(stationTimeout({ operations: 1 }))
      const card = win.locator('[data-project-card]', { hasText: id }).first()
      await expectVisible(card, `项目库里有「${id}」`)
      await card.dblclick()
      await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '进入预览')
      const panel = win.locator('[data-shortcut-surface="timeline"]:visible').first()
      await expectVisible(panel, '预览页的时间轴')
      // 这个窗口高度下最下面的轨只露一条边，和用户一样先滚过去。
      await panel.locator(scrollTo).scrollIntoViewIfNeeded()
      await win.waitForTimeout(600)
      return { app, win, panel }
    },
  }
}
