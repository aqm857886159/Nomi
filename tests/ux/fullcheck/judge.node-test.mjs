// 死按钮判据的目标合同（node:test；文件名不用 *.test.mjs，那个后缀归 vitest 默认车道）。
//   · 已知死的一组：点了 DOM 摘要和截图都没变 → 判据必须说 suspect-dead。
//   · 已知活的一组：点了弹出菜单 / 切了视图 / 聚焦了输入框 → 判据必须说 alive。
//   · 反例：「什么都不做」（全判活）必须让死的那组红；「全部拦下」（全判死）必须让活的那组红。
// 截图差 shotDelta 用真 PNG 喂：只有目标自身框变 / 只有没点时就在动的像素变 → 不算；框外变 → 算。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import { uiText, uiTextWith } from '../full-walk/invariants.mjs'
import { applyRiskOverrides, borrowedInventoryRisks, classifyRisk, confirmDialogOpened, diffDigest, escClosed, focusReturned, judgeClick, matchInventory, buildInventoryIndex, popupOpened, queueRank, riskPolicy, undoRestored, unreachedReason } from './judge.mjs'
import { shotDelta } from './shotDiff.mjs'
import { keyItems } from './explore.mjs'

const require = createRequire(import.meta.url)
const { PNG } = createRequire(require.resolve('playwright/package.json'))('playwright-core/lib/utilsBundle')

const digest = (over = {}) => ({ where: '#/library · ', hash: '#/library', textHash: 't0', layers: [], expanded: 0, statesHash: 's0', visibleCount: 120, active: null, ...over })
const quietShot = { outsidePx: 0, thresholdPx: 80, unusable: false }
// 界面文案按键从词典取（check:test-copy-literals），不在测试里另抄一份。
const zh = (key) => uiText('zh-CN', key)
const NEW_PROJECT = zh('appShell.topbar.newProject')
const DOC_SWITCHER = zh('appShell.docSwitcher.aria')

/** 已知死的：点了什么都没变（包括目标自己的悬停 / 焦点环——那在 shotDelta 里就被扣掉了）。 */
const DEAD = [
  { name: 'button with no handler', obs: { target: {}, dom: { changed: diffDigest(digest(), digest()), idleChanged: [] }, shot: quietShot, focusOnTarget: true } },
  { name: 'icon button: only its own hover ring changed', obs: { target: {}, dom: { changed: [], idleChanged: [] }, shot: { outsidePx: 12, thresholdPx: 80, unusable: false }, focusOnTarget: true } },
  { name: 'link to nowhere on a page with a blinking caret', obs: { target: {}, dom: { changed: [], idleChanged: ['statesHash'] }, shot: { outsidePx: 0, thresholdPx: 80, unusable: false }, focusOnTarget: false } },
]

/** 已知活的：弹了菜单 / 切了视图 / 切了页签 / 聚焦了输入框 / 只有截图看得出变化（画布重绘）。 */
const ALIVE = [
  { name: 'opens a menu', obs: { target: {}, dom: { changed: diffDigest(digest(), digest({ layers: [{ role: 'menu', label: '', rect: [0, 0, 10, 10] }], expanded: 1 })), idleChanged: [] }, shot: { outsidePx: 9000, thresholdPx: 80, unusable: false }, focusOnTarget: true } },
  { name: 'switches the view', obs: { target: {}, dom: { changed: diffDigest(digest(), digest({ where: '#/studio · 生成', hash: '#/studio', textHash: 't1' })), idleChanged: [] }, shot: { outsidePx: 400000, thresholdPx: 80, unusable: false }, focusOnTarget: false } },
  { name: 'focuses a text field (nothing else changes)', obs: { target: { editable: true }, dom: { changed: [], idleChanged: [] }, shot: quietShot, focusOnTarget: true } },
  { name: 'canvas redraw only visible in pixels', obs: { target: {}, dom: { changed: [], idleChanged: [] }, shot: { outsidePx: 5000, thresholdPx: 80, unusable: false }, focusOnTarget: false } },
]

const isDead = (judge, obs) => judge(obs).verdict === 'suspect-dead'
const isAlive = (judge, obs) => judge(obs).verdict === 'alive'
function checkDeadGroup(judge) {
  for (const { name, obs } of DEAD) assert.ok(isDead(judge, obs), `已知死的「${name}」没被判成疑似死按钮（判成 ${judge(obs).verdict}）`)
}
function checkAliveGroup(judge) {
  for (const { name, obs } of ALIVE) assert.ok(isAlive(judge, obs), `已知活的「${name}」没被判成有反应（判成 ${judge(obs).verdict}）`)
}

test('dead-button criterion: the known-dead group is judged suspect-dead', () => checkDeadGroup(judgeClick))
test('dead-button criterion: the known-alive group is judged alive', () => checkAliveGroup(judgeClick))

test('counterexample 「什么都不做」 (judge everything alive) turns the dead group red', () => {
  const doNothing = () => ({ verdict: 'alive', why: [] })
  assert.throws(() => checkDeadGroup(doNothing), /没被判成疑似死按钮/)
  assert.doesNotThrow(() => checkAliveGroup(doNothing))
})

test('counterexample 「全部拦下」 (judge everything dead) turns the alive group red', () => {
  const blockAll = () => ({ verdict: 'suspect-dead', why: [] })
  assert.throws(() => checkAliveGroup(blockAll), /没被判成有反应/)
  assert.doesNotThrow(() => checkDeadGroup(blockAll))
})

test('no-change outcomes that are correct are not called dead: disabled, already-selected tab, idle noise only', () => {
  const still = { dom: { changed: [], idleChanged: [] }, shot: quietShot, focusOnTarget: false }
  assert.equal(judgeClick({ ...still, target: { disabled: true } }).verdict, 'disabled')
  assert.equal(judgeClick({ ...still, target: { selectedLike: true } }).verdict, 'already-selected')
  assert.equal(judgeClick({ target: {}, dom: { changed: ['textHash'], idleChanged: ['textHash'] }, shot: quietShot, focusOnTarget: false }).verdict, 'inconclusive')
  assert.equal(judgeClick({ target: {}, dom: { changed: [], idleChanged: [] }, shot: { outsidePx: 9e5, thresholdPx: 80, unusable: true }, focusOnTarget: false }).verdict, 'suspect-dead', '截图不可用时不能拿截图差判活')
})

// ── 截图差：真 PNG ──

function png(dir, name, paint) {
  const image = new PNG({ width: 200, height: 100 })
  image.data.fill(255)
  paint?.(image)
  const file = path.join(dir, `${name}.png`)
  fs.writeFileSync(file, PNG.sync.write(image))
  return file
}
const block = (x0, y0, x1, y1, value = 0) => (image) => {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
    const i = (y * image.width + x) * 4
    image.data[i] = value; image.data[i + 1] = value; image.data[i + 2] = value
  }
}

test('shotDelta: changes inside the target box or in idle-noise pixels do not count; changes elsewhere do', () => {
  const dir = makeTempDir('fullcheck-shot-')
  try {
    const before = png(dir, 'before')
    const ownRing = png(dir, 'own-ring', block(20, 20, 40, 40))
    const menu = png(dir, 'menu', block(100, 10, 180, 90))
    const idleNoise = png(dir, 'idle', block(150, 50, 160, 60))
    const noiseOnly = png(dir, 'noise-only', block(150, 50, 160, 60))
    const viewport = { width: 200, height: 100 }
    const target = [22, 22, 38, 38]
    assert.equal(shotDelta({ before, after: ownRing, targetRect: target, viewport }).outsidePx, 0)
    assert.equal(shotDelta({ before, after: noiseOnly, idle: idleNoise, targetRect: target, viewport }).outsidePx, 0)
    const opened = shotDelta({ before, after: menu, targetRect: target, viewport })
    assert.ok(opened.outsidePx > opened.thresholdPx, `菜单 80×80 应算变化：${JSON.stringify(opened)}`)
    assert.equal(shotDelta({ before, after: menu, targetRect: target, excludeRects: [[100, 10, 180, 90]], viewport }).outsidePx, 0, '排除区（悬停提示）里的变化不算')
  } finally {
    cleanupTestTemp(dir)
  }
})

// ── 弹层、焦点、风险、清单对账 ──

test('popup open / Esc close / focus return', () => {
  const closed = digest()
  const open = digest({ layers: [{ role: 'menu', label: zh('generationCommon.navigation.viewOptions'), rect: [0, 0, 100, 100] }] })
  assert.equal(popupOpened(closed, open), true)
  assert.equal(escClosed(closed, closed), true)
  assert.equal(escClosed(closed, open), false)
  assert.equal(focusReturned({ rect: [10, 10, 40, 30] }, { x: 20, y: 20 }), true)
  assert.equal(focusReturned({ rect: [100, 10, 140, 30] }, { x: 20, y: 20 }), false)
  assert.equal(focusReturned(null, { x: 20, y: 20 }), false)
})

test('popup: a menu item that closes the menu and opens a confirm dialog is a popup (same layer count), Esc back to the menu-less state closes it', () => {
  const settings = { role: 'dialog', label: '设置', rect: [150, 60, 950, 660] }
  const menuOpen = digest({ layers: [settings, { role: 'menu', label: '', rect: [700, 180, 900, 300] }] })
  const confirm = digest({ layers: [settings, { role: 'dialog', label: '', rect: [360, 292, 740, 427] }] })
  const settingsOnly = digest({ layers: [settings] })
  assert.equal(popupOpened(menuOpen, confirm), true, '菜单换成确认框，总数一样也算弹层')
  assert.equal(confirmDialogOpened(menuOpen, confirm), true)
  assert.equal(confirmDialogOpened(settingsOnly, menuOpen), false, '只开了菜单不算确认框')
  assert.equal(escClosed(menuOpen, settingsOnly), true)
  assert.equal(escClosed(menuOpen, confirm), false, '确认框还在 = 没关掉')
  assert.equal(popupOpened(menuOpen, menuOpen), false, '什么都没变 = 没弹层')
})

test('risk: external is never clicked, spend only in connected, workspace tabs are not spend', () => {
  for (const locale of ['zh-CN', 'en']) {
    assert.equal(classifyRisk({ text: uiText(locale, 'onboardingProviders.apimartConnect.openSite') }).risk, 'external')
  }
  assert.equal(classifyRisk({ tag: 'input', type: 'file' }).risk, 'external')
  assert.equal(classifyRisk({ aria: zh('generationCommon.composer.generateAsset') }).risk, 'spend')
  assert.equal(classifyRisk({ text: '生成', current: 'page' }).risk, 'none')
  assert.equal(classifyRisk({ text: '删除' }).risk, 'destructive')
  assert.equal(classifyRisk({ aria: '删除线' }).risk, 'none', '「删除线」是格式按钮，不是删东西')
  assert.equal(classifyRisk({ aria: zh('generationCommon.navigation.resetView') }).risk, 'none', '视图操作不进撤销栈，不按删东西记撤销')
  assert.equal(classifyRisk({ text: '图片' }, ['spend']).risk, 'spend', '清单风险取高')
  assert.equal(riskPolicy('external', 'connected').click, false)
  assert.equal(riskPolicy('spend', 'new-user').click, false)
  assert.equal(riskPolicy('spend', 'connected').click, true)
  assert.equal(riskPolicy('destructive', 'new-user').click, true)
  assert.equal(riskPolicy('none', 'new-user', { text: '退出 Nomi' }).click, false)
})

test('inventory match: hook first, then accessible name incl. {{template}}; generic data-* alone does not match', () => {
  const index = buildInventoryIndex([
    { id: 'a', layer: 'control', locator: '[data-library-new-project]', name: { zh: NEW_PROJECT }, reach: 'new-user: x' },
    { id: 'b', layer: 'control', locator: `text="${DOC_SWITCHER}"`, name: { zh: DOC_SWITCHER }, reach: 'connected: x' },
    { id: 'c', layer: 'control', locator: '[data-state="open"]', name: { zh: '别的' }, reach: 'connected: x' },
    { id: 'd', layer: 'surface', locator: '[data-library-new-project]', name: { zh: NEW_PROJECT } },
  ])
  assert.deepEqual(matchInventory({ data: { 'data-library-new-project': '' }, text: '新建' }, index).map((m) => m.id), ['a'])
  assert.deepEqual(matchInventory({ data: {}, aria: uiTextWith('zh-CN', 'appShell.docSwitcher.aria', { title: '第一稿' }) }, index).map((m) => m.id), ['b'])
  assert.deepEqual(matchInventory({ data: { 'data-state': 'closed' }, text: 'x' }, index), [])
  assert.equal(index.find((entry) => entry.id === 'b').world, 'connected')
})

test('item keys are stable and numbered per duplicate label', () => {
  const keys = keyItems([{ tag: 'button', text: '图片' }, { tag: 'button', text: '图片' }, { tag: 'button', aria: '', text: '', data: { 'data-x': '1' } }], 's | ').map((item) => item.key)
  assert.deepEqual(keys, ['s | button:图片#1', 's | button:图片#2', 's | button:data-x=1#1'])
})

test('清单风险：名字对上好几条不借 destructive，钩子 / 唯一名字照借', () => {
  const risks = { a: 'destructive', b: 'none', c: 'spend', d: 'destructive' }
  const riskOf = (id) => risks[id]
  assert.deepEqual(borrowedInventoryRisks([{ id: 'a', by: 'name' }, { id: 'b', by: 'name' }, { id: 'c', by: 'name' }], riskOf), ['spend'])
  assert.deepEqual(borrowedInventoryRisks([{ id: 'a', by: 'name' }], riskOf), ['destructive'])
  assert.deepEqual(borrowedInventoryRisks([{ id: 'd', by: 'hook:data-x' }, { id: 'a', by: 'name' }, { id: 'b', by: 'name' }], riskOf), ['destructive'])
  assert.equal(classifyRisk({ text: '取消' }, borrowedInventoryRisks([{ id: 'a', by: 'name' }, { id: 'b', by: 'name' }], riskOf)).risk, 'none')
})

test('撤销后回没回到点前（没改内容的删除）：退回比浮层以外的字和所在页；什么都没恢复要判没恢复', () => {
  const menuOpen = digest({ textHash: 'page+menu', restHash: 'page', contentHash: 'c0' })
  const clicked = digest({ textHash: 'page-x', restHash: 'page-x', contentHash: 'c0' })
  assert.equal(undoRestored(menuOpen, clicked, digest({ textHash: 'page', restHash: 'page', contentHash: 'c0' })), true, '点前开着父菜单、撤销后菜单收了，不算差别')
  assert.equal(undoRestored(menuOpen, clicked, digest({ textHash: 'page-x', restHash: 'page-x', contentHash: 'c0' })), false, '没回来')
  assert.equal(undoRestored(menuOpen, clicked, digest({ textHash: 'page', restHash: 'page', contentHash: 'c0', where: '#/studio · 预览' })), false, '换了页不算恢复')
  assert.equal(undoRestored(digest(), digest(), digest()), true, '旧摘要没有 restHash 时比整页字')
  assert.equal(undoRestored(menuOpen, clicked, undefined), false, '没有撤销后的摘要 = 没恢复')
})

// M5：第二段现场取样（connected · 时间轴右键菜单 → 删除 → ⌘Z）三个时刻的摘要。片段回来了，选中没回来。
const M5 = JSON.parse(fs.readFileSync(new URL('./fixtures/m5-timeline-undo.json', import.meta.url), 'utf8'))

test('M5 撤销只比作品内容：时间轴删片段 ⌘Z 回来了判「能恢复」，没回来判「没恢复」', () => {
  const { t1_menuOpen: before, t2_afterDelete: afterClick, t3_afterUndo: afterUndo } = M5
  assert.notEqual(afterClick.contentHash, before.contentHash, '取样本身：删除改了内容指纹')
  assert.equal(undoRestored(before, afterClick, afterUndo), true)
  assert.equal(undoRestored(before, afterClick, afterClick), false, '「什么都不做」：⌘Z 没起作用，片段还缺着，必须判没恢复')
})

test('M5 反例：整页比字的旧判据在同一份取样上判错（选中没回来就算没恢复）', () => {
  const { t1_menuOpen: before, t3_afterUndo: afterUndo } = M5
  const wholePage = (a, b) => a.where === b.where && (b.restHash ?? b.textHash) === (a.restHash ?? a.textHash)
  assert.equal(wholePage(before, afterUndo), false, '旧判据在这份数据上是红的——取样能分出两种判据')
})

test('一屏里的点击顺序：普通 → 回来就不见的（drifters）→ destructive → 会离开这个项目的', () => {
  assert.equal(queueRank({ aria: '项目菜单：未命名项目 12/05 04:10' }), 3)
  assert.equal(queueRank({ text: NEW_PROJECT }), 3)
  assert.equal(queueRank({ text: zh('appShell.topbar.backToLibrary') }), 3)
  assert.equal(queueRank({ text: `${NEW_PROJECT}文件夹说明` }), 0, '只认整名，不认包含')
  assert.equal(queueRank({ text: zh('storyboardEditor.agentHandoff.selection') }), 0)
  assert.equal(queueRank({ text: '删除' }), 2)
  const drifters = new Map([['s | button:全屏#1', {}]])
  assert.equal(queueRank({ key: 's | button:全屏#1', text: '全屏' }, 'none', drifters), 1)
  assert.equal(queueRank({ key: 's | button:别的#1', text: '别的' }, 'none', drifters), 0)
  const items = [{ key: 'd', text: '删除' }, { key: 'p', aria: '项目菜单：p' }, { key: 's | button:全屏#1', text: '全屏' }, { key: 'k', text: 'Skill' }]
  const order = items.sort((a, b) => queueRank(a, undefined, drifters) - queueRank(b, undefined, drifters)).map((item) => item.key)
  assert.deepEqual(order, ['k', 's | button:全屏#1', 'd', 'p'])
})

test('M4 只有开关状态变了（aria-expanded）不算开了弹层，不去量 Esc', () => {
  const closed = digest({ expanded: 0 })
  assert.equal(popupOpened(closed, digest({ expanded: 1, statesHash: 's1' })), false)
  assert.equal(popupOpened(closed, digest({ layers: [{ role: 'listbox', label: '' }] })), true)
})

test('M12 风险改正表：按 id 改清单风险、按词典键按名字改；不认识的档 / 没写理由直接报错', () => {
  const base = (id) => ({ 'canvas.bottom-dock.reset-view': 'destructive', 'x.other': 'spend' })[id]
  const file = { overrides: [
    { id: 'canvas.bottom-dock.reset-view', risk: 'none', why: '只改视图' },
    { uiKeys: ['library.connectTextModel'], risk: 'none', why: '只是去设置页' },
  ] }
  const { riskOf, nameOverrides } = applyRiskOverrides(file, base, zh)
  assert.equal(riskOf('canvas.bottom-dock.reset-view'), 'none')
  assert.equal(riskOf('x.other'), 'spend', '没写的照旧')
  const connect = { text: zh('library.connectTextModel') }
  assert.equal(classifyRisk(connect, ['spend'], nameOverrides).risk, 'none', '名字改正优先于借来的风险')
  assert.match(classifyRisk(connect, ['spend'], nameOverrides).why[0], /^override:/)
  assert.equal(classifyRisk(connect, ['spend'], []).risk, 'spend', '「什么都不做」：没有改正表时仍是 spend')
  assert.equal(classifyRisk({ ...connect, href: 'https://example.test/' }, [], nameOverrides).risk, 'external', '外链压不下去')
  assert.throws(() => applyRiskOverrides({ overrides: [{ id: 'a', risk: 'harmless', why: 'x' }] }, base, zh), /不认识/)
  assert.throws(() => applyRiskOverrides({ overrides: [{ id: 'a', risk: 'none' }] }, base, zh), /理由/)
  assert.equal(applyRiskOverrides(null, base, zh).riskOf('x.other'), 'spend', '没有改正表 = 原样')
})

test('没到达的原因：拖放归手势；清单只在 connected 见过的，别的世界里记前置状态造不出、不猜原因', () => {
  assert.match(unreachedReason({ locator: 'gesture.drop-file', kind: 'drag' }, 'connected'), /^手势/)
  const why = unreachedReason({ world: 'connected', kind: 'button' }, 'new-user')
  assert.match(why, /^前置状态造不出/)
  assert.doesNotMatch(why, /模型/, '清单的 world 不说明为什么只在那个世界出现')
  assert.equal(unreachedReason({ world: 'connected', kind: 'button' }, 'connected'), 'snap 里没有')
})

test('开系统文件框的加号按 external 记、不真点', () => {
  assert.equal(classifyRisk({ aria: zh('agentPanelV4.addAnyFile') }).risk, 'external')
  assert.equal(classifyRisk({ aria: uiText('en', 'agentPanelV4.addAnyFile') }).risk, 'external')
  assert.equal(classifyRisk({ aria: zh('timelinePreview.addText') }).risk, 'none')
})

test('导航类（顶栏工作区分段 data-mode、页签）不借清单的 spend；同名的工具条「生成」照借', () => {
  const phase = { tag: 'button', text: '生成', data: { 'data-mode': 'generation' } }
  assert.equal(classifyRisk(phase, ['spend', 'spend', 'spend']).risk, 'none')
  assert.equal(classifyRisk({ tag: 'button', role: 'tab', text: '预览' }, ['spend']).risk, 'none')
  assert.equal(classifyRisk({ tag: 'button', text: '生成', data: { 'data-toolbar-action': 'generate' } }, ['spend']).risk, 'spend')
  assert.equal(classifyRisk(phase, ['destructive']).risk, 'destructive', '只放过 spend，别的照借')
})
