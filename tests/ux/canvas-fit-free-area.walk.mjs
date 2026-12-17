// 「适应」= 让我看全（2026-09-07 拍板，见 model/canvasFitBounds.ts）：点完以后每张卡和框都得整块看得见，
// 不能有一截压在底部停靠条（缩放条、加节点条、迷你画面窗）或浮动 Agent 窗底下。
//
// 2026-12-17 抓到的：三张卡竖排编成一组、什么都不选，点底部「适应」，第三张卡下半截被加节点条盖住。
// 原因是没选中时的全览按**整块舞台**算，选中时那一支才扣停靠条。这条走查只看用户眼睛看到的：
// 判据从 DOM 现量（卡 / 框的矩形对停靠条 / 浮窗的矩形不相交），不调产品里算空地的函数。
//
// 用法：pnpm run build && node tests/ux/canvas-fit-free-area.walk.mjs
// 默认中文和英文各跑一遍；只跑一种：NOMI_WALK_LOCALE=en node tests/ux/canvas-fit-free-area.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { clickOrFail, expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { buildWorld } from './_world.mjs'
import { canvasFitViewButton, collapseGenerationTimeline, switchWorkspace } from './_shell.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shots = path.join(root, 'tests/ux/shots/canvas-fit-free-area')
fs.rmSync(shots, { recursive: true, force: true })
fs.mkdirSync(shots, { recursive: true })
const locales = process.env.NOMI_WALK_LOCALE ? [process.env.NOMI_WALK_LOCALE] : ['zh-CN', 'en']
const GROUP_ID = 'fit-free-area-group'

const PROJECT_NAME = '适应看全验收'

/**
 * 三张没生成过的图片卡竖排成一列、编成一组，什么都不选：组比宽高，全览由高度决定，最下面那张最贴近底部停靠条。
 * 项目交给主人的 createProject 落盘（buildWorld），走查不手写 win.json。
 */
function seedWorld() {
  const nodes = [0, 1, 2].map((index) => ({
    id: `fit-card-${index + 1}`, kind: 'image', title: `图片 ${index + 1}`, categoryId: 'shots',
    position: { x: 400, y: 120 + index * 460 }, groupId: GROUP_ID,
  }))
  return buildWorld({ builtinSeeds: false, projects: [{ name: PROJECT_NAME, payload: {
    generationCanvas: {
      nodes, edges: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 },
      groups: [{ id: GROUP_ID, name: '组 1', categoryId: 'shots', nodeIds: nodes.map((node) => node.id), createdAt: 1, updatedAt: 1 }],
    },
  } }] })
}

/** 用户看到的：每张卡、那个框，各自整块在舞台里，且不和任何停靠条 / 浮窗相交。 */
async function readCoverage(win) {
  return win.evaluate((groupId) => {
    const box = (element) => {
      const r = element.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
    const stage = box(document.querySelector('.generation-canvas-v2__stage'))
    const scope = document.querySelector('.workbench-generation') ?? document
    const overlays = [...scope.querySelectorAll('[data-canvas-bottom-dock], [data-agent-float]')]
      .map((element) => ({ name: element.getAttribute('aria-label') || element.className.toString().slice(0, 40), ...box(element) }))
      .filter((rect) => rect.right > rect.left && rect.bottom > rect.top)
    const items = [
      ...[...document.querySelectorAll('.react-flow__node')].map((element) => ({ name: element.getAttribute('data-id'), ...box(element) })),
      ...[...document.querySelectorAll(`[data-group-id="${groupId}"][data-group-drag-surface]`)].map((element) => ({ name: 'group-frame', ...box(element) })),
    ]
    const hits = []
    for (const item of items) {
      if (item.left < stage.left - 1 || item.top < stage.top - 1 || item.right > stage.right + 1 || item.bottom > stage.bottom + 1)
        hits.push({ item: item.name, by: 'stage-edge', item_rect: item, stage })
      for (const overlay of overlays) {
        const overlapX = Math.min(item.right, overlay.right) - Math.max(item.left, overlay.left)
        const overlapY = Math.min(item.bottom, overlay.bottom) - Math.max(item.top, overlay.top)
        if (overlapX > 1 && overlapY > 1) hits.push({ item: item.name, by: overlay.name, overlapY: Math.round(overlapY) })
      }
    }
    return { cards: items.filter((item) => item.name !== 'group-frame').length, frames: items.filter((item) => item.name === 'group-frame').length, overlays: overlays.length, hits }
  }, GROUP_ID)
}

const results = []
for (const locale of locales) {
  const world = seedWorld()
  const { app, win } = await launchNomiApp({
    name: `canvas-fit-free-area-${locale}`, world, syntheticCredentialStorage: true, settleMs: 0,
    // 1280×800 是 12-17 那张截图的窗口：内容区一矮，全览就贴到底部停靠条上。
    viewportSize: { width: 1280, height: 800 },
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen' },
  })
  try {
    await win.locator('[data-project-card]', { hasText: PROJECT_NAME }).first().dblclick()
    await win.locator('[data-shell-content]').waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
    await switchWorkspace(win, 'generation')
    await win.locator('.generation-canvas-v2__stage').waitFor()
    await collapseGenerationTimeline(win)
    await expect.poll(async () => (await readCoverage(win)).cards, { message: '三张卡都挂出来' }).toBe(3)
    await expect(win.locator('.react-flow__node.selected'), '什么都不选').toHaveCount(0)

    await clickOrFail(canvasFitViewButton(win), '不选中时点底部「适应」')
    const { zoom } = await waitForCanvasViewportSettled(win)
    const coverage = await readCoverage(win)
    await win.screenshot({ path: path.join(shots, `${locale}-fit-group-unselected.png`) })
    const ok = coverage.cards === 3 && coverage.frames === 1 && coverage.overlays > 0 && coverage.hits.length === 0
    results.push({ locale, zoom, ...coverage, ok })
    console.log(`${ok ? '✓' : '✗'} ${locale}：点「适应」后三张卡和框都整块看得见 — ${JSON.stringify({ zoom, ...coverage })}`)
  } finally {
    await app.close().catch(() => undefined)
    world.cleanup()
  }
}
fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify({ results }, null, 2) + '\n')
// 两种语言都跑完、都截了图再判：改前改后各一组截图要中英齐全。
for (const result of results) expect(result.ok, `${result.locale}：点「适应」后有内容压在停靠条 / 浮窗底下或出了舞台：${JSON.stringify(result.hits)}`).toBe(true)
expect(results.map((result) => result.locale), '每种语言都跑到了').toEqual(locales)
console.log('\n✅ 全部达标')
