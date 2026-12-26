// 「适应」= 让我看全（2026-09-07 拍板，见 model/canvasFitBounds.ts）：点完以后每张卡和框都得整块看得见，
// 不能有一截压在底部停靠条（缩放条、加节点条、迷你画面窗）或浮动 Agent 窗底下。
//
// 2026-12-17 抓到的：三张卡竖排编成一组、什么都不选，点底部「适应」，第三张卡下半截被加节点条盖住。
// 原因是没选中时的全览按**整块舞台**算，选中时那一支才扣停靠条。这条走查只看用户眼睛看到的：
// 判据从 DOM 现量（卡 / 框的矩形对停靠条 / 浮窗的矩形不相交），不调产品里算空地的函数。
//
// 第二幕（同日 #2026 验收第 2 轮）：Agent 浮窗被拉宽（左沿在画面中间偏右），画布缩小到一半左右，在加节点条点「图片」。
// 浮窗左边的空地放得下「标签 + 节点 + 生成框」整块，新卡却落在舞台 38% 处，生成框右段压进浮窗，「连接模型」被盖住。
// 原因是横向落点只取舞台比例、没夹进空地，「先在空地里找空位」那一趟整趟被跳过。判据同样只看 DOM：
// 新卡的标签、节点、生成框不和浮窗 / 停靠条相交、不出舞台；生成框底行每个按钮点得到；新建前后视口一字不变（程序不挪画布）。
// 前提也现量：浮窗左边的空地宽要装得下量到的生成框宽，装不下这一幕就不成立，直接报错，不算过。
//
// 用法：pnpm run build && node tests/ux/canvas-fit-free-area.walk.mjs [--out <证据目录>]
// 默认中文和英文各跑一遍；只跑一种：NOMI_WALK_LOCALE=en node tests/ux/canvas-fit-free-area.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp } from './_launchApp.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { readCanvasViewport, sameCanvasViewport, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { buildWorld } from './_world.mjs'
import { addCanvasNode, canvasFitViewButton, canvasZoomPercent, canvasZoomStep, collapseGenerationTimeline, switchWorkspace } from './_shell.mjs'

const shots = walkEvidenceDir()
console.log(`证据目录：${shots}`)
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

const WIDE_FLOAT_PROJECT = '浮窗拉宽新建卡'

/** 第二幕：空画布。浮窗的位置大小是用户上次拖出来的样子，存在外壳自己的存档里（agentFormStore 的持久化键）。 */
function seedEmptyWorld() {
  return buildWorld({ builtinSeeds: false, projects: [{ name: WIDE_FLOAT_PROJECT, payload: {
    generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } },
  } }] })
}
// 坐标相对生成页画布那一格：左沿约在屏幕 700，宽 560。
const WIDE_FLOAT = { x: 640, y: 160, width: 560, height: 500 }
const wideFloatStorage = () => ({
  'nomi:shell-agent-form:v1': JSON.stringify({ state: { bySurface: { generation: { placement: 'float', collapsed: false, float: WIDE_FLOAT } } }, version: 2 }),
})

/** 新卡整块（标签 + 节点 + 生成框）对浮窗 / 停靠条 / 舞台边，加生成框底行每个按钮点不点得到。 */
async function readNewCardBlock(win) {
  return win.evaluate(() => {
    const box = (element) => {
      if (!element) return null
      const r = element.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
    const stage = box(document.querySelector('.generation-canvas-v2__stage'))
    const scope = document.querySelector('.workbench-generation') ?? document
    const float = box(scope.querySelector('[data-agent-float]'))
    const overlays = [...scope.querySelectorAll('[data-canvas-bottom-dock], [data-agent-float]')]
      .map((element) => ({ name: element.getAttribute('aria-label') || element.className.toString().slice(0, 40), ...box(element) }))
      .filter((rect) => rect.right > rect.left && rect.bottom > rect.top)
    const card = document.querySelector('.react-flow__node.selected')
    const composer = card?.querySelector('.generation-canvas-v2-node__composer-card') ?? null
    const items = [
      { name: 'label', ...box(card?.querySelector('[data-node-label-row]')) },
      { name: 'node', ...box(card?.querySelector('.generation-canvas-v2-node')) },
      { name: 'composer', ...box(composer) },
    ]
    const hits = []
    for (const item of items) {
      if (!(item.right > item.left)) { hits.push({ item: item.name, by: 'missing' }); continue }
      if (item.left < stage.left - 1 || item.top < stage.top - 1 || item.right > stage.right + 1 || item.bottom > stage.bottom + 1)
        hits.push({ item: item.name, by: 'stage-edge', item_rect: item, stage })
      for (const overlay of overlays) {
        const overlapX = Math.min(item.right, overlay.right) - Math.max(item.left, overlay.left)
        const overlapY = Math.min(item.bottom, overlay.bottom) - Math.max(item.top, overlay.top)
        if (overlapX > 1 && overlapY > 1) hits.push({ item: item.name, by: overlay.name, overlapX: Math.round(overlapX), overlapY: Math.round(overlapY) })
      }
    }
    const footer = composer?.querySelector('[data-node-composer-footer]')
    const buttons = [...(footer?.querySelectorAll('button') ?? [])].map((button) => {
      const r = button.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { label: button.getAttribute('aria-label') || (button.textContent || '').trim().slice(0, 16), ok: r.width > 0 && !!hit && (hit === button || button.contains(hit)) }
    })
    const composerRect = items[2]
    return {
      stage, float, items, hits, buttons,
      // 前提：浮窗左边的空地（舞台左沿到浮窗左沿）装得下量到的生成框宽，两边各留 16。
      freeLeftOfFloat: float && stage ? float.left - stage.left : null,
      composerWidth: composerRect.right > composerRect.left ? composerRect.right - composerRect.left : null,
    }
  })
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
    await expectAbsent(win.locator('.react-flow__node.selected'), {
      provenBy: await proveProbe(win.locator('.react-flow__node'), '适应视图前画布卡片已挂载'), message: '什么都不选',
    })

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

const newCardResults = []
for (const locale of locales) {
  const world = seedEmptyWorld()
  const { app, win } = await launchNomiApp({
    name: `canvas-fit-free-area-wide-float-${locale}`, world, syntheticCredentialStorage: true, settleMs: 0,
    viewportSize: { width: 1280, height: 800 },
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', ...wideFloatStorage() },
  })
  try {
    await win.locator('[data-project-card]', { hasText: WIDE_FLOAT_PROJECT }).first().dblclick()
    await win.locator('[data-shell-content]').waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
    await switchWorkspace(win, 'generation')
    await win.locator('.generation-canvas-v2__stage').waitFor()
    await collapseGenerationTimeline(win)
    await expect(win.locator('[data-agent-float]').first(), 'Agent 浮窗按存档开着').toBeVisible()
    // 缩到一半左右（− 三下：100 → 80 → 64 → 51）：缩小时生成框相对节点更宽，横向落点没夹进空地的毛病才露出来。
    for (let step = 0; step < 3; step += 1) await canvasZoomStep(win, 'out', '缩小画布')
    await waitForCanvasViewportSettled(win)
    const zoomPercent = await canvasZoomPercent(win)
    const before = await readCanvasViewport(win)
    await addCanvasNode(win, 'image')
    await win.locator('.react-flow__node.selected .generation-canvas-v2-node__composer-card').first().waitFor({ state: 'visible' })
    await win.waitForTimeout(700)
    const after = await readCanvasViewport(win)
    const block = await readNewCardBlock(win)
    await win.screenshot({ path: path.join(shots, `${locale}-wide-float-new-card.png`) })
    const fits = block.freeLeftOfFloat !== null && block.composerWidth !== null && block.freeLeftOfFloat >= block.composerWidth + 32
    const blockedButtons = block.buttons.filter((button) => !button.ok).map((button) => button.label)
    const ok = fits && block.hits.length === 0 && block.buttons.length > 0 && blockedButtons.length === 0 && sameCanvasViewport(before, after)
    newCardResults.push({ locale, zoomPercent, fits, viewportHeld: sameCanvasViewport(before, after), before, after, blockedButtons, ...block, ok })
    console.log(`${ok ? '✓' : '✗'} ${locale}：浮窗拉宽、缩到 ${zoomPercent}% 后新建图片卡，标签 + 节点 + 生成框整块在浮窗左边的空地里 — ${JSON.stringify({ fits, freeLeftOfFloat: block.freeLeftOfFloat, composerWidth: block.composerWidth, hits: block.hits, blockedButtons, viewportHeld: sameCanvasViewport(before, after) })}`)
  } finally {
    await app.close().catch(() => undefined)
    world.cleanup()
  }
}

fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify({ results, newCardResults }, null, 2) + '\n')
// 两种语言、两幕都跑完、都截了图再判：改前改后各一组截图要中英齐全。
for (const result of results) expect(result.ok, `${result.locale}：点「适应」后有内容压在停靠条 / 浮窗底下或出了舞台：${JSON.stringify(result.hits)}`).toBe(true)
for (const result of newCardResults) {
  expect(result.fits, `${result.locale}：前提不成立——浮窗左边空地 ${result.freeLeftOfFloat} 装不下生成框 ${result.composerWidth}，这一幕测不了「放得下」`).toBe(true)
  expect(result.ok, `${result.locale}：浮窗拉宽后新建的卡有一截压在浮窗 / 停靠条底下、出了舞台、底行按钮点不到或视口被挪了：${JSON.stringify({ hits: result.hits, blockedButtons: result.blockedButtons, viewportHeld: result.viewportHeld })}`).toBe(true)
}
expect(results.map((result) => result.locale), '每种语言都跑到了').toEqual(locales)
expect(newCardResults.map((result) => result.locale), '第二幕每种语言都跑到了').toEqual(locales)
console.log('\n✅ 全部达标')
