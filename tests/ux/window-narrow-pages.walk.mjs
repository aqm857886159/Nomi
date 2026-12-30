#!/usr/bin/env node
// 真实用户任务（窄窗拍板 WindowNarrow 的页面半边，2026-11-07 用户「可以，开做」）：
//
// 创作者把 Nomi 开在 1100 宽的窗口里，Nomi 停靠在右边（外壳在 1100 把它钳到 340），在创作页写稿；
// 写完去生成页让 Nomi 起草三镜、摆上付费确认卡（本机夹具，零额度），再去预览页、把窗口调到 720 高（MacBook 常见）。
// F2 的触发条件 = 预览页开着时窗口变矮（900 → 720）：Nomi 栏里那张付费卡的「生成」掉到窗外；直接以 720 高打开不出这个问题
// （修前构建两条路都量过）。
//   · board:WindowNarrow/creation.editor-grid —— 正文不被裁：编辑区宽 = 主区，正文宽 min(804, 主区) 居中，不出横向滚动。
//   · board:WindowNarrow/creation.toolbar-overflow —— 格式由正文菜单、选区条和「⋯」承接，撤销、重做保持可见。
//     拉宽和缩窄均保持格式入口，正文按工作面居中。
//   · board:WindowNarrow/creation.toolbar-more-menu —— 「⋯」菜单：图标 + 名字，右边对齐「⋯」；
//     点菜单里的「项目符号」真的把这一段变成列表，撤销真的撤回；Markdown 输入规则（「- 」起列表）照常。
//   · board:WindowNarrow/preview.grid-rows —— 两条路都量：① 直接以 1100×720 打开预览页（协调 11-08 定的验收条件）；
//     ② 预览页开着、窗口从 900 高缩到 720（调研当时的路径）。整页跟窗口一样高，Nomi 栏里付费卡的「生成」「取消」
//     和底部输入框都在窗内，整页不出竖向滚动。
//   · board:WindowNarrow/preview.side-strips —— 片库收起来一点地方都不占，打开钮在播放栏最左边、有名字；播放键和时间轴在窗内。
//   · board:WindowNarrow/preview.min-player-comment —— 1100 宽时右边那张卡先收着，点纸人头叫出来，片子还有 684。
// 中文 · 浅色一轮，英文 · 暗色一轮（截图两轨）。隔离资料 + 本机夹具供应商，一笔都不花（最后在卡上点「取消」）。
//
// NOMI_WALK_PHASE=before：在修复前的构建上跑，只量、只截图、不判（报告里记「改前」的数）；默认 after，全部断言。
// NOMI_WALK_SHOT_DIR：截图另存一份到这个目录（给验收线和报告用）。
import fs from 'node:fs'
import path from 'node:path'
import { applyColorSchemeForShot, clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { AGENT_PANEL, NOMI_ENTRY_COLLAPSED, setAppLanguage, switchWorkspace } from './_shell.mjs'
import { createPresenter } from './_spendCardWalk.mjs'
import { APPROVAL_CARD, closeSpendCard, COMPOSER, createRuntimeWalk, expandResidentPanel, INTERVENTION_CONFIRM, INTERVENTION_REJECT, openCanvas, PREVIEW_PANEL, recorded } from './agent-runtime-walk-support.mjs'

const PHASE = process.env.NOMI_WALK_PHASE === 'before' ? 'before' : 'after'
const AFTER = PHASE === 'after'
const A = {
  grid: 'board:WindowNarrow/creation.editor-grid',
  overflow: 'board:WindowNarrow/creation.toolbar-overflow',
  menu: 'board:WindowNarrow/creation.toolbar-more-menu',
  rows: 'board:WindowNarrow/preview.grid-rows',
  strips: 'board:WindowNarrow/preview.side-strips',
  floor: 'board:WindowNarrow/preview.min-player-comment',
}
const EDITOR = '.workbench-editor'
const EDITOR_TEXT = `${EDITOR} .tiptap[contenteditable="true"]`
const TOOLBAR = '.workbench-editor-toolbar'
const ROW = `${TOOLBAR} [data-nomi-overflow-row]`
const TRIGGER = `${TOOLBAR} [data-overflow-trigger]`
const MENU = '[data-testid="nomi-overflow-menu"]'
const SPEND = `${APPROVAL_CARD}[data-kind="spend"]`
const IMAGE = 'gpt-image-2@apimart'
const STORY = ['第一场　雨后的巷口', '清晨，雨刚停。小女孩阿禾蹲在积水边，把一只折好的纸船放进水里。纸船顺着石板缝慢慢漂向巷口，她跟在后面一路小跑。', '第二场　河边', '纸船漂进小河，阿禾在桥上追着看，直到纸船消失在拐角。她回头，看见爷爷撑着伞站在桥头。']

const facts = {}
const shotDir = process.env.NOMI_WALK_SHOT_DIR
if (shotDir) fs.mkdirSync(shotDir, { recursive: true })

async function shot(walk, win, label) {
  const file = await walk.snap(`${PHASE}-${label}`)
  if (shotDir) fs.copyFileSync(file, path.join(shotDir, `${PHASE}-${label}.png`))
  return file
}

/** 创作页这一刻的几何：编辑区、正文、工具条、哪些按钮收起了、「⋯」、撤销 / 重做。 */
function creationGeometry(win) {
  return win.evaluate(({ editor, toolbar, row, trigger, agentPanel }) => {
    const box = (element) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom), width: Math.round(rect.width) }
    }
    const section = document.querySelector(editor)
    const scroll = section?.querySelector('.workbench-editor__scroll')
    const content = section?.querySelector('.tiptap')
    const legacyButtons = [...document.querySelectorAll(`${toolbar} [data-rich-text-action]`)].map((element) => ({ id: element.getAttribute('data-rich-text-action'), box: box(element) }))
    return {
      innerWidth, innerHeight,
      section: box(section),
      agent: box(document.querySelector(agentPanel)),
      toolbar: box(document.querySelector(toolbar)),
      content: box(content),
      scroll: scroll ? { scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth } : null,
      style: box(document.querySelector(`${toolbar} [data-writing-style]`)),
      legacyButtons,
      trigger: box(document.querySelector(trigger)),
      undo: box(document.querySelector(`${toolbar} [data-rich-text-action="undo"]`)),
      split: box(document.querySelector(`${toolbar} [data-document-storyboard]`)),
      redo: box(document.querySelector(`${toolbar} [data-rich-text-action="redo"]`)),
      undoInRow: Boolean(document.querySelector(`${row} [data-rich-text-action="undo"], ${row} [data-rich-text-action="redo"]`)),
    }
  }, { editor: EDITOR, toolbar: TOOLBAR, row: ROW, trigger: TRIGGER, agentPanel: AGENT_PANEL })
}

function assertCreationNarrow(g, round) {
  // 编辑区宽 = 主区：右边不越过 Nomi 栏，正文不出横向滚动，正文足宽且不越出编辑区。
  expect(g.section.right, `${A.grid}（${round}）：编辑区右沿不压到 Nomi 栏`).toBeLessThanOrEqual(g.agent.left + 0.5)
  expect(g.scroll.scrollWidth, `${A.grid}（${round}）：正文没有横向溢出`).toBeLessThanOrEqual(g.scroll.clientWidth + 1)
  expect(g.content.right, `${A.grid}（${round}）：正文右沿在编辑区里`).toBeLessThanOrEqual(g.section.right)
  expect(Math.abs(g.content.width - Math.min(804, g.scroll.clientWidth)), `${A.grid}（${round}）：正文宽 min(804, 滚动区可用宽度)`).toBeLessThanOrEqual(1)
  expect(g.toolbar.right, `${A.grid}（${round}）：工具条右沿在编辑区里`).toBeLessThanOrEqual(g.section.right + 0.5)
  expect(Math.abs(g.content.left + g.content.right - g.section.left - g.section.right), `${A.grid}（${round}）：正文居中`).toBeLessThanOrEqual(2)
  expect(g.trigger, `${A.overflow}（${round}）：「⋯」在`).not.toBeNull()
  expect(g.style.right).toBeLessThanOrEqual(g.undo.left)
  expect(g.redo.right).toBeLessThanOrEqual(g.trigger.left)
  expect(g.trigger.right).toBeLessThanOrEqual(g.split.left)
  // 撤销 / 重做永不让：不在可收的那一排里，钉在工具条右端（右边距 12）。
  expect(g.undoInRow, `${A.overflow}（${round}）：撤销 / 重做不在可收的那一排`).toBe(false)
  expect(g.redo.right).toBeLessThanOrEqual(g.split.left)
  expect(g.split.right, `${A.overflow}（${round}）：全文分镜钉在工具条右端`).toBeGreaterThanOrEqual(g.toolbar.right - 13)
  expect(g.redo.right, `${A.overflow}（${round}）：重做在工具条里`).toBeLessThanOrEqual(g.toolbar.right)
  expect(g.undo.right, `${A.overflow}（${round}）：撤销紧挨重做`).toBeLessThanOrEqual(g.redo.left)
}

async function typeStory(win) {
  const text = win.locator(EDITOR_TEXT)
  await expect(text).toBeVisible()
  const examples = win.locator('[data-board="u3.creation.empty-starter"]')
  await expect(examples).toBeVisible()
  await clickOrFail(text.locator('p').first(), '点进空白正文的首行')
  await expect(text).toBeFocused()
  await win.keyboard.insertText(STORY[0][0])
  await expect(text).toHaveText(STORY[0][0])
  await expect(examples).toBeHidden()
  await win.keyboard.insertText(STORY[0].slice(1))
  for (const paragraph of STORY.slice(1)) {
    await win.keyboard.press('Enter')
    await win.keyboard.insertText(paragraph)
  }
  await expect(text.locator('p')).toHaveText(STORY)
}

async function creationStation(walk, win, round) {
  const report = (facts[round] = {})
  await switchWorkspace(win, 'creation', `${round}：创作页`)
  await expandResidentPanel(win)
  report.window = await walk.resizeWindow(1100, 900).then(() => ({ width: 1100, height: 900 }))
  await win.waitForTimeout(400)
  const narrow = await creationGeometry(win)
  report.creation1100 = { section: narrow.section, agent: narrow.agent, content: narrow.content, scroll: narrow.scroll, toolbar: narrow.toolbar, undo: narrow.undo, redo: narrow.redo, trigger: narrow.trigger, style: narrow.style, legacyButtons: narrow.legacyButtons.map((item) => `${item.id}@${item.box?.left}-${item.box?.right}`) }
  await shot(walk, win, `${round}-creation-1100x900`)
  if (!AFTER) return
  assertCreationNarrow(narrow, round)

  await walk.resizeWindow(1440, 900)
  await expect(win.locator(TRIGGER)).toBeVisible()
  const wide = await creationGeometry(win)
  report.creation1440 = wide
  assertCreationNarrow(wide, round)
  await shot(walk, win, `${round}-creation-1440x900`)
  await walk.resizeWindow(1100, 900)
  await expect.poll(async () => (await creationGeometry(win)).section.width).toBe(narrow.section.width)
  assertCreationNarrow(await creationGeometry(win), round)

  await clickOrFail(win.locator(TRIGGER), `${A.menu}（${round}）：点「⋯」`)
  const menu = win.locator(MENU)
  await expect(menu, `${A.menu}（${round}）：菜单打开`).toBeVisible()
  const menuFacts = await win.evaluate(({ menuSelector, triggerSelector }) => {
    const root = document.querySelector(menuSelector)
    const trigger = document.querySelector(triggerSelector).getBoundingClientRect()
    const rect = root.getBoundingClientRect()
    const rows = [...root.children].map((child) => (child.getAttribute('role') === 'separator'
      ? { kind: 'separator' }
      : { kind: 'item', id: child.getAttribute('data-menu-item'), label: child.textContent.trim(), icon: Boolean(child.querySelector('svg')) }))
    return { rows, menuRight: rect.right, menuLeft: rect.left, menuTop: rect.top, triggerRight: trigger.right, triggerBottom: trigger.bottom, triggerActive: document.querySelector(triggerSelector).getAttribute('data-active') }
  }, { menuSelector: MENU, triggerSelector: TRIGGER })
  report.menu = menuFacts
  expect(menuFacts.rows.map(row => row.kind === 'separator' ? '|' : row.id), `${A.menu}（${round}）：格式按段分隔`).toEqual([
    'bold', 'italic', 'strike', 'code', 'highlight', '|', 'blockquote', 'horizontal-rule',
    '|', 'bullet-list', 'ordered-list', 'task-list', '|', 'table', 'link',
  ])
  const itemRows = menuFacts.rows.filter((row) => row.kind === 'item')
  expect(itemRows.every((row) => row.icon && row.label), `${A.menu}（${round}）：每一项都有图标和名称`).toBe(true)
  expect(Math.abs(menuFacts.menuRight - menuFacts.triggerRight), `${A.menu}（${round}）：菜单右边对齐「⋯」`).toBeLessThanOrEqual(1.5)
  expect(menuFacts.menuTop, `${A.menu}（${round}）：菜单在「⋯」下面`).toBeGreaterThanOrEqual(menuFacts.triggerBottom)
  expect(menuFacts.triggerActive, `${A.menu}（${round}）：开着时「⋯」是按下的样子`).toBe('true')
  await shot(walk, win, `${round}-creation-menu`)

  // 菜单里的「项目符号」真的起列表，撤销（钉在右端的那颗）真的撤回。
  {
    await clickOrFail(menu.locator('[data-menu-item="bullet-list"]'), `${A.menu}（${round}）：点「项目符号」`)
    await expect(win.locator(`${EDITOR_TEXT} ul`), `${A.menu}（${round}）：光标所在段变成列表`).toHaveCount(1)
    const listProof = await proveProbe(win.locator(`${EDITOR_TEXT} ul`), `${A.menu}（${round}）：菜单里点「项目符号」起了列表`)
    await expect(menu, `${A.menu}（${round}）：选完菜单关上`).toBeHidden()
    await clickOrFail(win.locator(`${TOOLBAR} [data-rich-text-action="undo"]`), `${A.overflow}（${round}）：点撤销`)
    await expectAbsent(win.locator(`${EDITOR_TEXT} ul`), { provenBy: listProof, message: `${A.overflow}（${round}）：撤销撤回了列表` })
  }
  // 收起不影响 Markdown 输入规则：新起一段打「- 」照样起列表。
  await win.locator(EDITOR_TEXT).click()
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+End' : 'Control+End')
  await win.keyboard.press('Enter')
  await win.keyboard.type('- ')
  await win.keyboard.insertText('rule')
  await expect(win.locator(`${EDITOR_TEXT} ul`), `${A.menu}（${round}）：收起之后「- 」输入规则照常起列表`).toHaveCount(1)
  const ruleProof = await proveProbe(win.locator(`${EDITOR_TEXT} ul`), `${round}：「- 」输入规则起了列表`)
  // 撤到列表没了为止（输入规则和随后打的字可能合成一步，也可能两步）；不多撤，免得撤掉前面的稿子。
  for (let step = 0; step < 3 && (await win.locator(`${EDITOR_TEXT} ul`).count()) > 0; step += 1) {
    await clickOrFail(win.locator(`${TOOLBAR} [data-rich-text-action="undo"]`), `${round}：撤销输入规则（第 ${step + 1} 下）`)
    await win.waitForTimeout(120)
  }
  await expectAbsent(win.locator(`${EDITOR_TEXT} ul`), { provenBy: ruleProof, message: `${round}：输入规则起的列表撤掉了` })
}

function previewGeometry(win) {
  return win.evaluate(({ agent, composer, spend, confirm, reject }) => {
    const box = (element) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom), width: Math.round(rect.width), height: Math.round(rect.height) }
    }
    const reopen = document.querySelector('.workbench-preview [data-preview-source-expand]')
    const source = { box: box(document.querySelector('#editing-surface-source')), reopen: reopen ? { box: box(reopen), name: reopen.getAttribute('aria-label') } : null }
    return {
      innerWidth, innerHeight,
      preview: box(document.querySelector('.workbench-preview')),
      root: box(document.querySelector('#editing-surface-root')),
      agent: box(document.querySelector(agent)),
      composer: box(document.querySelector(`${agent} ${composer}`)),
      spendCard: box(document.querySelector(`${agent} ${spend}`)),
      spendConfirm: box(document.querySelector(`${agent} ${spend} ${confirm}`)),
      spendReject: box(document.querySelector(`${agent} ${spend} ${reject}`)),
      play: box(document.querySelector('[data-preview-play]')),
      player: box(document.querySelector('.workbench-preview .workbench-preview-player')),
      timeline: box(document.querySelector('.workbench-preview .workbench-timeline__ruler-content') ?? document.querySelector('.workbench-preview .workbench-timeline__tracks')),
      source,
      documentScrollHeight: document.scrollingElement.scrollHeight,
    }
  }, { agent: PREVIEW_PANEL, composer: COMPOSER, spend: SPEND, confirm: INTERVENTION_CONFIRM, reject: INTERVENTION_REJECT })
}

/** 整页跟窗口一样高：网格、Nomi 栏、付费卡的「生成 / 取消」、输入框、播放键、时间轴，底边都在窗内。 */
function assertPreviewFits(g, label) {
  const bottom = g.innerHeight + 0.5
  expect(g.root.bottom, `${A.rows}（${label}）：预览网格底边在窗内`).toBeLessThanOrEqual(bottom)
  expect(g.agent.bottom, `${A.rows}（${label}）：Nomi 栏底边在窗内`).toBeLessThanOrEqual(bottom)
  expect(g.composer, `${A.rows}（${label}）：Nomi 输入框在`).not.toBeNull()
  expect(g.composer.bottom, `${A.rows}（${label}）：Nomi 输入框在窗内`).toBeLessThanOrEqual(bottom)
  expect(g.spendConfirm, `${A.rows}（${label}）：付费卡上的「生成」在`).not.toBeNull()
  expect(g.spendConfirm.bottom, `${A.rows}（${label}）：付费卡上的「生成」在窗内（F2 当时掉到窗外）`).toBeLessThanOrEqual(bottom)
  expect(g.spendReject.bottom, `${A.rows}（${label}）：付费卡上的「取消」在窗内`).toBeLessThanOrEqual(bottom)
  expect(g.play.bottom, `${A.rows}（${label}）：播放键在窗内`).toBeLessThanOrEqual(bottom)
  expect(g.timeline.bottom, `${A.rows}（${label}）：时间轴在窗内`).toBeLessThanOrEqual(bottom)
  expect(g.documentScrollHeight, `${A.rows}（${label}）：整页不出竖向滚动`).toBeLessThanOrEqual(g.innerHeight)
}

async function previewStation(walk, win, round) {
  const report = facts[round]
  // ① 先把窗口调到 1100×720，再切到预览页——这一页「直接以 720 高打开」，不是从高窗口缩下来（协调 11-08）。
  await walk.resizeWindow(1100, 720)
  await win.waitForTimeout(300)
  await switchWorkspace(win, 'preview', `${round}：预览页`)
  await expect(win.locator('#editing-surface-root')).toBeVisible()
  await win.waitForTimeout(800)
  // 1100 宽放不下三块，右边那张卡自己收着，纸人头上写着有事等他：点它，付费卡就在里面。
  if (await win.locator(NOMI_ENTRY_COLLAPSED).count()) await clickOrFail(win.locator('.workbench-preview [data-shell-agent-collapsed-capsule]'), `${round}：点右下角的纸人头`)
  await win.waitForTimeout(400)
  await expect(win.locator(`${PREVIEW_PANEL} ${SPEND}`), `${A.rows}（${round}）：预览页 Nomi 栏里那张付费卡在`).toBeAttached()
  const g = await previewGeometry(win)
  report.preview1100x720 = g
  await shot(walk, win, `${round}-preview-1100x720`)
  if (AFTER) {
    assertPreviewFits(g, `${round}，直接以 720 高打开`)
    expect(g.player.width, `${A.floor}（${round}）：1100 停靠时播放器不低于底线 400`).toBeGreaterThanOrEqual(400)
    expect(g.source.box?.width, `${A.strips}（${round}）：1100 停靠时片库整个收走，不留条`).toBe(0)
    expect(g.source.reopen?.name, `${A.strips}（${round}）：打开钮在、有名字`).toBeTruthy()
    expect(g.source.reopen.box.left, `${A.strips}（${round}）：打开钮在片子那张卡里`).toBeGreaterThanOrEqual(g.player.left)
  }
  // ② 调研当时的路径：预览页开着、窗口从 900 高缩到 720（拖窗口下沿 / 半屏平铺 / 拔外接屏都会这样）。
  await walk.resizeWindow(1100, 900)
  await win.waitForTimeout(800)
  report.preview1100x900 = await previewGeometry(win)
  await walk.resizeWindow(1100, 720)
  await win.waitForTimeout(800)
  const shrunk = await previewGeometry(win)
  report.preview900to720 = shrunk
  await shot(walk, win, `${round}-preview-900to720`)
  if (AFTER) assertPreviewFits(shrunk, `${round}，预览页开着从 900 缩到 720`)
}

const present = createPresenter('S_WNARROW_PAGES')
const walk = await createRuntimeWalk('window-narrow-pages', { generationProvider: 'apimart', trustFixtureOrigin: true })
walk.report.phase = PHASE
walk.report.facts = facts
let failure
try {
  const { win } = await walk.start({ first: true })
  await walk.newProject()
  await typeStory(win)
  await creationStation(walk, win, 'zh-light')

  // 生成页：Nomi 停靠，起草三镜、摆上付费卡（夹具，零额度）。卡一直开着，到最后才取消。
  await walk.resizeWindow(1280, 900)
  await openCanvas(win)
  await expandResidentPanel(win)
  const drafted = await present(walk, win, {
    locale: 'zh-CN', kind: 'image', model: IMAGE,
    shots: (tag) => [1, 2, 3].map((index) => ({ title: `${tag} 纸船 ${index}`, prompt: `${tag} 纸船第 ${index} 镜：雨后清晨，纸船顺着水流漂` })),
  })
  await previewStation(walk, win, 'zh-light')

  // 英文 · 暗色：同一个项目、不重载——语言走设置里的语言分段（生产入口），明暗按生产路径翻四个属性。
  await walk.resizeWindow(1280, 900)
  await setAppLanguage(win, 'en', 'en：设置里切英文')
  await applyColorSchemeForShot(win, 'dark')
  await creationStation(walk, win, 'en-dark')
  await previewStation(walk, win, 'en-dark')

  // 收尾：回生成页在卡上点「取消」，一笔不发。
  await walk.resizeWindow(1280, 900)
  await switchWorkspace(win, 'generation', '收尾：回生成页')
  await expandResidentPanel(win)
  await closeSpendCard(drafted.card, '收尾：付费卡点取消')
  await recorded(drafted.turnDone.received, '收尾：generate 在卡取消之后返回')
  expect(walk.fixture.images, '整条走查一笔图片都没提交').toHaveLength(0)
  walk.report.verified = AFTER ? Object.values(A) : ['before-phase-measured-only']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  if (shotDir) fs.writeFileSync(path.join(shotDir, `${PHASE}-facts.json`), JSON.stringify(facts, null, 2))
  await walk.finish(failure)
}
