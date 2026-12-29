import { makeTempDir } from '../../scripts/_test-temp.mjs'
// R13 验收走查（「素材标签页重叠 + 重复的 Nomi 重新打开入口」）。
//   ① 剪辑页左边那张卡拉到最窄（240px）：「镜头 / 字幕」两个标签的字不越出自己的按钮、不压到旁边的收起钮；
//      再往左拖过最小宽度：那张卡整个收走（一条都不留），播放栏最左边出现打开钮，点它面板回来；
//   ② 生成页侧栏拉到最窄：同上；
//   ③ 剪辑页收起 Nomi：顶栏开关和右下胶囊都能叫回 Nomi，且只有这两处。
// zh / en 各跑一遍（英文标签长 1.5–2 倍，截断只有真截图看得出）。
// 用法: pnpm build && node tests/ux/asset-tab-overlap-and-nomi-entry.walk.mjs [--locale en]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { expect, expectAbsent, proveProbe } from './_assert.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { AGENT_PANEL, NOMI_ENTRY_COLLAPSED, collapseAgentPanel, ensureAgentPanelOpen, openRailDrawer, railDrawer, switchWorkspace } from './_shell.mjs'

const locale = process.argv.includes('--locale') ? process.argv[process.argv.indexOf('--locale') + 1] : 'zh-CN'
const en = locale === 'en'
const shotsDir = path.join(repoRoot, `tests/ux/shots/asset-tab-overlap-and-nomi-entry-${locale}`)
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })

const tempRoot = makeTempDir('nomi-asset-tab-')
const projectsDir = path.join(tempRoot, 'projects')
const projectId = 'walk-asset-tab'
const projectName = en ? 'Narrow panels' : '窄栏验收'
const root = path.join(projectsDir, 'walk-asset-tab')
fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
const now = Date.now()
fs.writeFileSync(path.join(root, '.nomi', 'project.json'), JSON.stringify({
  id: projectId, name: projectName, version: 2, createdAt: now, updatedAt: now, savedAt: now, revision: 1, lastKnownRootPath: path.resolve(root),
  payload: { timeline: { version: 1, fps: 30, scale: 1, playheadFrame: 0, tracks: [] }, generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } },
}))

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` · ${detail}` : ''}`)
}
const snap = async (page, name) => {
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) }).catch(() => {})
  console.log(`  [shot] ${name}`)
}

/** 一排标签：每个标签的字是否越出自己的按钮、是否压到同一行的下一个控件。 */
async function measureTabs(page, scopeSelector, labels) {
  return page.evaluate(({ scopeSelector, labels }) => {
    const scope = document.querySelector(scopeSelector)
    if (!scope) return { found: false }
    const tablist = [...scope.querySelectorAll('[role="tablist"]')].find((list) => labels.every((label) => list.textContent?.includes(label)))
    if (!tablist) return { found: false }
    const tabs = [...tablist.querySelectorAll('[role="tab"]')]
    const next = tablist.nextElementSibling
    const nextRect = next?.getBoundingClientRect()
    const rows = tabs.map((tab) => {
      const box = tab.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(tab)
      const text = range.getBoundingClientRect()
      // 按「实际画出来的范围」算：按钮自己裁掉（overflow 非 visible）的那段不算越界。
      const clipped = getComputedStyle(tab).overflowX !== 'visible'
      const drawnLeft = clipped ? Math.max(text.left, box.left) : text.left
      const drawnRight = clipped ? Math.min(text.right, box.right) : text.right
      return {
        label: tab.textContent?.trim(),
        tabWidth: Math.round(box.width),
        textWidth: Math.round(text.width),
        truncated: clipped && text.width > box.width + 0.5,
        spills: drawnLeft < box.left - 0.5 || drawnRight > box.right + 0.5,
        coversNext: Boolean(nextRect && drawnRight > nextRect.left + 0.5 && drawnLeft < nextRect.right),
      }
    })
    return { found: true, tablistWidth: Math.round(tablist.getBoundingClientRect().width), rows }
  }, { scopeSelector, labels })
}

/** 把一条分隔把手往左拖 `dx` 像素（真实鼠标）。 */
async function dragHandle(page, handle, dx) {
  const box = await handle.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx / 2, y, { steps: 6 })
  await page.mouse.move(x + dx, y, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(500)
}

let app
let win
try {
  ;({ app, win } = await launchNomiApp({
    name: `asset-tab-overlap-${locale}`,
    tempRoot,
    projectsDir,
    settleMs: 0,
    viewportSize: { width: 1440, height: 900 },
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' },
  }))
  await win.locator('[data-project-card]', { hasText: projectName }).first().click({ timeout: stationTimeout() })
  for (let i = 0; i < 40 && !app.windows().some((page) => /projectId=/.test(page.url())); i += 1) await win.waitForTimeout(250)
  win = app.windows().find((page) => /projectId=/.test(page.url())) ?? win
  await win.setViewportSize({ width: 1440, height: 900 })
  await win.locator('.nomi-stepper').first().waitFor({ timeout: stationTimeout() })

  // —— ② 生成页侧栏拉到最窄 ——
  const stage = win.locator('.react-flow__pane').first()
  if (!(await stage.isVisible().catch(() => false))) await switchWorkspace(win, 'generation')
  await stage.waitFor({ state: 'visible', timeout: stationTimeout() })
  await openRailDrawer(win, 'assets', '侧栏「素材库」')
  await win.waitForTimeout(800)
  await dragHandle(win, railDrawer(win, 'assets').locator('[data-shell-drawer-resize]').first(), -400)
  const sidebar = await measureTabs(win, '[data-shell-drawer="assets"]', en ? ['All assets', 'Project assets'] : ['全部素材', '项目素材'])
  await snap(win, '01-generation-sidebar-narrow')
  check('② 生成页侧栏最窄：素材来源标签的字不越出按钮、不压旁边的钮', sidebar.found && sidebar.rows.every((row) => !row.spills && !row.coversNext), JSON.stringify(sidebar))

  // —— ① 剪辑页左边那张卡拉到最窄 ——
  await switchWorkspace(win, 'preview')
  await win.waitForTimeout(1500)
  const handle = win.locator('#editing-surface-stage-row [role="separator"]').first()
  const sourcePanel = win.locator('#editing-surface-source')
  const widthBefore = Math.round((await sourcePanel.boundingBox()).width)
  await dragHandle(win, handle, 240 - widthBefore)
  const editing = await measureTabs(win, '#editing-surface-source', [uiText(locale, 'previewSource.tabs.shots'), uiText(locale, 'previewSource.tabs.captions')])
  const widthAtMin = Math.round((await sourcePanel.boundingBox()).width)
  await snap(win, '02-editing-source-min-width')
  check('① 剪辑页左边那张卡最窄（240）：标签的字不越出按钮、不压旁边的收起钮', editing.found && editing.rows.every((row) => !row.spills && !row.coversNext), `width=${widthAtMin} ${JSON.stringify(editing)}`)

  // 再往左拖过最小宽度 → 那张卡整个收走，一条都不留；播放栏最左边出现打开钮。
  // 基线：同一个探针在收起前找得到左栏里的标签栏，后面「收起后没有它」才不是空话。
  const sourceTablists = win.locator('#editing-surface-source [role="tablist"]')
  const tablistProof = await proveProbe(sourceTablists, '展开的卡里有镜头 / 字幕标签栏')
  await dragHandle(win, handle, -300)
  const reopenButton = win.locator('#editing-surface-preview [data-preview-source-expand]').first()
  const gone = { width: await win.evaluate(() => Math.round(document.querySelector('#editing-surface-source')?.getBoundingClientRect().width ?? -1)), reopen: await reopenButton.isVisible() }
  await snap(win, '03-editing-source-drag-collapsed')
  check('① 拖过最小宽度：左边那张卡整个收走，打开钮在播放栏最左边', gone.width === 0 && gone.reopen, JSON.stringify(gone))
  try {
    await expectAbsent(sourceTablists, { provenBy: tablistProof, message: '收起后不该还画着面板（标签栏）' })
    check('① 拖过最小宽度：没有留下挤扁的面板内容', true)
  } catch (error) {
    check('① 拖过最小宽度：没有留下挤扁的面板内容', false, String(error?.message || error).split('\n')[0])
  }
  await reopenButton.click()
  await expect(sourceTablists, '重新展开后镜头和字幕标签栏应可见').toBeVisible({ timeout: stationTimeout() })
  const reopened = await win.evaluate(() => {
    const panel = document.querySelector('#editing-surface-source')
    return { width: Math.round(panel?.getBoundingClientRect().width ?? -1), reopen: Boolean(document.querySelector('#editing-surface-preview [data-preview-source-expand]')) }
  })
  await snap(win, '04-editing-source-drag-reopened')
  check('① 点打开钮：面板完整回来', !reopened.reopen && reopened.width >= 240, JSON.stringify(reopened))

  // —— ③ 剪辑页收起后，两处叫回入口分别能打开面板 ——
  await ensureAgentPanelOpen(win)
  await win.keyboard.press('Meta+Backslash')
  const toggle = win.locator(`${NOMI_ENTRY_COLLAPSED}[data-shape="toggle"]`)
  const capsule = win.locator('[data-shell-agent-collapsed-capsule]')
  await expect(toggle, '顶栏那颗开关').toHaveCount(1)
  await expect(capsule, '片子那张卡右下角的纸人头').toHaveCount(1)
  await expect(capsule).toBeVisible()
  const inset = await capsule.evaluate((button) => {
    const card = document.querySelector('[data-testid="editing-surface-preview"]').getBoundingClientRect()
    const box = button.getBoundingClientRect()
    const beside = [...document.querySelectorAll('.workbench-preview [data-preview-controls] button')].map((one) => one.getBoundingClientRect())
    return {
      right: Math.round(card.right - box.right), bottom: Math.round(card.bottom - box.bottom),
      covers: beside.filter((one) => one.right > box.left && one.left < box.right && one.bottom > box.top && one.top < box.bottom).length,
    }
  })
  check('③ 纸人头从片子那张卡的下边探出来、靠右，不压旁边的按钮', inset.right === 4 && inset.bottom === 0 && inset.covers === 0, JSON.stringify(inset))
  await snap(win, '05-editing-nomi-collapsed')
  for (const entry of [toggle, capsule]) {
    await entry.click()
    await expect(win.locator(AGENT_PANEL).first(), '点叫回入口应展开面板').toBeVisible()
    await collapseAgentPanel(win)
  }
  check('③ 剪辑页收起后，只有顶栏开关与片子右下的纸人头，两者都能叫回 Nomi', true)
} catch (error) {
  console.log(`  FAIL walk crashed: ${error?.stack || error}`)
  results.push({ name: 'crash', ok: false })
  if (win) await snap(win, '99-crash')
} finally {
  await app?.close().catch(() => {})
}
const failed = results.filter((result) => !result.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed · shots: ${path.relative(repoRoot, shotsDir)}`)
process.exit(failed.length ? 1 : 0)
