import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 视频拆解结构表（ShotTableNode）真实用户闭环走查（对齐 ShotTableNode.board.json）。
//
// 旧右侧互斥面板已由画布内 ShotTableNode 替代；本走查用零花费夹具验证现役契约：
//   ① 视频节点浮条「拆解 ▾ → 镜头表」零花费建表（idle 态、不弹报价卡）
//   ② 注入确定性 5 镜结果（含 carriedOver 镜、visionFailed 失败镜与行内单独重试入口 + 摘要提示）
//   ③ 勾选两镜 → 下方栏切换为选区统计并可「取消选择」，且与 Agent 面板同屏共存不互斥
//   ④ 暗色主题切换下拆解表保持可见
//
// 用法：pnpm run build && node tests/ux/deconstruction-panel.walk.mjs
// 产出：tests/ux/shots/deconstruction-panel/*.png
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp, closeNomiApp } from './_launchApp.mjs'
import {
  DEFAULT_TIMEOUT_MS,
  applyColorSchemeForShot,
  clickOrFail,
  expect,
  expectVisible,
  holdAbsent,
  proveProbe,
  screenshotSettled,
} from './_assert.mjs'
import { collapseAgentPanel, ensureAgentPanelOpen, newProjectEntry, switchWorkspace } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { WALK_SKIPPED_EXIT_CODE } from './_walkSkipCode.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/deconstruction-panel')
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })
const tempRoot = makeTempDir('nomi-deconstruct-panel-')
const userDataDir = path.join(tempRoot, 'user-data')
const settingsDir = path.join(tempRoot, 'settings')
const projectsDir = path.join(tempRoot, 'projects')
for (const dir of [userDataDir, settingsDir, projectsDir]) fs.mkdirSync(dir, { recursive: true })

const FIXTURE = path.join(repoRoot, 'tests/ux/fixtures/fixture-video.mp4')
if (!fs.existsSync(FIXTURE)) {
  console.log(`SKIP: 找不到 fixture 视频 ${FIXTURE}`)
  process.exit(WALK_SKIPPED_EXIT_CODE)
}

const COLUMNS = [
  { columnId: 'shotSize', kind: 'builtin', labelKey: 'shotSize', order: 0, visible: true },
  { columnId: 'motion', kind: 'builtin', labelKey: 'motion', order: 1, visible: true },
  { columnId: 'visual', kind: 'builtin', labelKey: 'visual', order: 2, visible: true },
  { columnId: 'dialogue', kind: 'builtin', labelKey: 'dialogue', order: 3, visible: true },
  { columnId: 'onScreenText', kind: 'builtin', labelKey: 'onScreenText', order: 4, visible: true },
  { columnId: 'mood', kind: 'builtin', labelKey: 'mood', order: 5, visible: true },
]

const ROWS = [
  {
    rowId: 'fact-1', order: 1, startSeconds: 0, endSeconds: 0.4, durationSeconds: 0.4, carriedOver: false,
    cells: { shotSize: '特写', motion: '推近', visual: '咖啡杯从暗处缓缓推入画面中心，暖色顶光打在瓶身与热气上。', dialogue: '', onScreenText: '熬夜救星', mood: '温暖' },
    imagePrompt: '特写咖啡杯，暖光顶光，琥珀色背景虚化，热气升腾', motionPrompt: '缓慢推近，从暗到亮',
  },
  {
    rowId: 'fact-2', order: 2, startSeconds: 0.4, endSeconds: 0.9, durationSeconds: 0.5, carriedOver: false,
    cells: { shotSize: '中景', motion: '摇镜', visual: '女主窗边持杯微笑，自然侧光，街景轻微移动。', dialogue: '忙到现在，就想喝口热的', onScreenText: '限时 3 折', mood: '明快' },
    imagePrompt: '中景，女性窗边持杯微笑，自然侧光',
  },
  {
    rowId: 'fact-3', order: 3, startSeconds: 0.9, endSeconds: 1.3, durationSeconds: 0.4, carriedOver: true,
    cells: { shotSize: '近景', motion: '定机位', visual: '手部近景，指尖搅动拉花，奶泡纹路清晰。', dialogue: '这一杯值了', onScreenText: '', mood: '轻松' },
    imagePrompt: '手部近景搅动拉花，奶泡纹理',
  },
  {
    rowId: 'fact-4', order: 4, startSeconds: 1.3, endSeconds: 1.6, durationSeconds: 0.3, carriedOver: false,
    visionFailed: true, failureReason: '视觉模型超时，未读出画面',
    cells: { shotSize: '', motion: '', visual: '', dialogue: '现在下单立减 20', onScreenText: '', mood: '' },
  },
  {
    rowId: 'fact-5', order: 5, startSeconds: 1.6, endSeconds: 2.0, durationSeconds: 0.4, carriedOver: false,
    cells: { shotSize: '全景', motion: '拉远', visual: '拉远至咖啡馆全景，招牌入画，暖黄灯光，人物走向门口。', dialogue: '', onScreenText: 'XX 咖啡 · 就在你楼下', mood: '收束' },
    imagePrompt: '咖啡馆全景，暖黄灯光，门店招牌',
  },
]

const failures = []
const check = (ok, label) => { console.log(`  ${ok ? '✓' : '✗'} ${label}`); if (!ok) failures.push(label) }

const { app, win } = await launchNomiApp({
  name: 'deconstruction-panel',
  userDataDir,
  settingsDir,
  projectsDir,
  settleMs: 0,
  viewportSize: { width: 1600, height: 1000 },
  initialLocalStorage: {
    'nomi:locale:v1': 'zh-CN',
    'nomi-color-scheme': 'light',
    'nomi:splash:v1': 'seen',
    'nomi:journey-tour:v1': 'seen',
    'nomi:canvas-gesture-hint:v1': 'seen',
    __nomiE2E: '1',
  },
})
const snap = async (name) => { await screenshotSettled(win, { path: path.join(shotsDir, `${name}.png`) }) }

try {
  await clickOrFail(newProjectEntry(win), '新建空白项目', { noWaitAfter: true })
  await win.waitForFunction(() => /projectId=/.test(location.href), undefined, { timeout: DEFAULT_TIMEOUT_MS })
  await switchWorkspace(win, 'generation', '生成 tab')
  await win.waitForFunction(() => Boolean(window.__nomiCanvasStore), undefined, { timeout: DEFAULT_TIMEOUT_MS })

  // 导入真实 fixture 视频并创建视频节点，不碰模型供应商。
  const bytes = fs.readFileSync(FIXTURE)
  const seeded = await win.evaluate(async ({ b64 }) => {
    const activeId = /projectId=([^&]+)/.exec(location.href)?.[1]
    if (!activeId) return { error: 'no active projectId in url' }
    const binary = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const saved = await window.nomiDesktop.assets.importFile({
      projectId: activeId, bytes: binary.buffer, contentType: 'video/mp4', fileName: 'reference.mp4', kind: 'upload',
    })
    if (!saved.ok) return { error: saved.failure.reason }
    const url = saved.asset.data?.url || ''
    if (!url) return { error: 'asset import failed' }
    const store = window.__nomiCanvasStore.getState()
    const node = store.addNode({ kind: 'video', title: '咖啡馆人物镜头', position: { x: 120, y: 160 } })
    const createdAt = Date.now()
    store.updateNode(node.id, { result: { id: `seed-${createdAt}`, type: 'video', url, createdAt }, meta: { durationSeconds: 2 } })
    store.selectNode(node.id)
    return { nodeId: node.id, url }
  }, { b64: bytes.toString('base64') })
  check(Boolean(seeded.nodeId), `seed 源视频节点（${seeded.error || seeded.nodeId}）`)
  if (!seeded.nodeId) throw new Error(`seed 失败：${JSON.stringify(seeded)}`)

  // ① 视频浮条「拆解 ▾ → 镜头表」只建表（idle 态、零花费、不弹报价卡）。
  const breakDownMenu = win.locator('button[data-toolbar-action-menu="break-down"]').first()
  await proveProbe(breakDownMenu, '视频节点浮条「拆解 ▾」菜单按钮可见')
  await clickOrFail(breakDownMenu, '打开拆解菜单')
  await clickOrFail(win.locator('[data-menu-item="shot-table"]').first(), '选择镜头表')

  const tableId = await win.waitForFunction(() => {
    const state = window.__nomiCanvasStore?.getState()
    const table = state?.nodes.find((node) => node.kind === 'shot_table')
    return table && state.selectedNodeIds.includes(table.id) ? table.id : null
  }, undefined, { timeout: DEFAULT_TIMEOUT_MS }).then((handle) => handle.jsonValue())

  const arrival = win.locator('[data-canvas-arrival-hint]')
  if (await arrival.count()) await clickOrFail(arrival.first(), '框入新建的拆解表')

  const tableHost = win.locator(`.react-flow__node[data-id="${tableId}"]`)
  await expectVisible(tableHost.locator('[data-testid="shot-table-node"]'), '拆解表节点在画布上可见')
  const idleBar = tableHost.locator('[data-shot-table-composer="deconstruct"]')
  await expectVisible(idleBar, '拆解表下方拆解栏可见（idle）')
  await expect(idleBar.getByTestId('shot-table-restart-deconstruction')).toHaveText(uiText('zh-CN', 'shotTable.node.deconstruct'))
  await holdAbsent(win.locator('[data-spend-confirm-dialog]'), '建表不弹报价卡')
  await snap('01-shot-table-idle')

  // ② 注入确定性 5 镜结果（含第 4 镜失败、行内单独重试入口与摘要条）。
  await win.evaluate(({ id, columns, rows, sourceNodeId, sourceUrl }) => {
    const store = window.__nomiCanvasStore.getState()
    const current = store.nodes.find((node) => node.id === id)
    const table = {
      schemaVersion: 1,
      source: {
        kind: 'deconstruction',
        sourceNodeId,
        ...(sourceUrl?.startsWith('nomi-local://') ? { sourceAssetRef: sourceUrl } : {}),
        title: '咖啡馆人物镜头',
        durationSeconds: 2,
        status: 'ready',
        failedShotIndexes: [4],
      },
      columnSetId: 'facts',
      columns,
      rows,
      view: { selectedRowIds: [], density: 'full' },
      revision: (current?.meta?.shotTable?.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    }
    store.updateNode(id, { size: { width: 920, height: 420 }, meta: { ...(current?.meta ?? {}), shotTable: table } })
    store.selectNode(id)
  }, { id: tableId, columns: COLUMNS, rows: ROWS, sourceNodeId: seeded.nodeId, sourceUrl: seeded.url })

  // 确认与 Agent 面板同屏共存（打开 Nomi 后拆解表不收起、也不互斥折叠）。
  await ensureAgentPanelOpen(win)
  await expectVisible(win.getByRole('textbox', { name: uiText('zh-CN', 'agentPanelV4.message') }).first(), 'Agent 面板与拆解表同屏共存')
  await expectVisible(tableHost.locator('[data-testid="shot-table-node"]'), '打开 Agent 后拆解表仍在屏')
  await collapseAgentPanel(win)

  const shotRows = tableHost.locator('[data-shot-table-row]')
  await proveProbe(shotRows, '结果表渲染出镜头行')
  check((await shotRows.count()) === 5, `结果表 5 行镜头（实得 ${await shotRows.count()}）`)
  const row4 = tableHost.locator('[data-shot-table-row="fact-4"]')
  await expectVisible(row4.getByTestId('shot-table-row-failure-reason'), '镜 4 诚实显示失败原因')
  await expectVisible(row4.getByRole('button', { name: uiText('zh-CN', 'shotTable.retry'), exact: true }), '镜 4 提供单独重试按钮')
  await expectVisible(tableHost.getByTestId('shot-table-vision-failure-summary'), '表头显示失败镜摘要条')
  await snap('02-shot-table-ready')

  // ③ 勾选两镜 → 下方栏切到选中态并支持「取消选择」。
  const checkboxes = tableHost.locator('[data-shot-table-row] input[type="checkbox"]')
  await clickOrFail(checkboxes.nth(0), '勾选第 1 镜')
  await clickOrFail(checkboxes.nth(1), '勾选第 2 镜')
  const selectionBar = tableHost.locator('[data-shot-table-composer="selection"]')
  await expectVisible(selectionBar, '勾选态下方栏出现')
  await expect(selectionBar).toContainText('2')
  await snap('03-shot-table-selection')
  await clickOrFail(selectionBar.getByRole('button', { name: uiText('zh-CN', 'shotTable.node.clearSelection'), exact: true }), '取消选择')
  await expectVisible(tableHost.locator('[data-shot-table-composer="deconstruct"]'), '取消选择后回到拆解栏')

  // ④ 暗色主题下拆解表保持可见。
  await applyColorSchemeForShot(win, 'dark')
  await expectVisible(tableHost.locator('[data-testid="shot-table-node"]'), '暗色主题下拆解表保持可见')
  await snap('04-shot-table-dark')

  console.log(failures.length ? `\n❌ 未达标 ${failures.length} 项：${failures.join('、')}` : '\n✅ 拆解表节点走查全部达标')
} catch (error) {
  console.error('走查异常：', error)
  await win.screenshot({ path: path.join(shotsDir, 'ERROR.png') }).catch(() => {})
  failures.push(`exception: ${error.message}`)
} finally {
  await closeNomiApp(app).catch(() => {})
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
process.exit(failures.length ? 1 : 0)
