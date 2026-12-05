// 第二段量具的目标合同（node:test；文件名不用 *.test.mjs，那个后缀归 vitest 默认车道）。全用第一段 / 第二段取样的数据喂：
//   · M2 层：确认卡开着时只点卡里的 5 项、底下 44 项记「背后有弹层」；抽屉盖住的记背后；画布里的确认条压住工具条仍记「被挡住」。
//     反例：「什么都不做」（全算该点）和「全部拦下」（没在最上层的全算背后）都要红。
//   · scan 档：一个都不点。popups 档：只点会开弹层的。
//   · M1 还原梯子：上一个点的开关把下一项弄没了，原处再点一次还原，下一项照样点到。
//   · M3 悬停才显形的先悬停再点；悬停后还看不见的才记没到达。
//   · M9 网络失败的记录形状；调试口端口解析。
// 假驱动只演「点了什么 / 按了什么」和 DOM 摘要，不起 App。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import { Explorer, knownPopupKeysFrom, keyItems, parseCli, popupQueue, screensFor } from './explore.mjs'
import { scopeOf } from './judge.mjs'
import { uiText, uiTextWith } from '../full-walk/invariants.mjs'
import { DIGEST_EXPR, ENRICH_EXPR } from './probes.mjs'
import { netFailureRow, parseLsofPorts } from './cdp.mjs'
import { reapDriver } from './uiClient.mjs'

const require = createRequire(import.meta.url)
const { PNG } = createRequire(require.resolve('playwright/package.json'))('playwright-core/lib/utilsBundle')
const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const M2 = fixture('m2-layers-stage1.json')
const POPUPS = fixture('popups-creation-stage1.json')

// ── M2：层模型的归属判据 ──

const countScopes = (items, topLayer, judge = scopeOf) => items.reduce((acc, item) => {
  const scope = judge(item, topLayer)
  acc[scope] = (acc[scope] ?? 0) + 1
  if (scope === 'in-scope' && !item.topmost && !item.offscreenX) acc.coveredInScope = (acc.coveredInScope ?? 0) + 1
  return acc
}, {})

const doNothing = () => 'in-scope'
const blockAll = (item, topLayer) => (item.topmost && (topLayer == null || item.layer === topLayer) ? 'in-scope' : 'behind-layer')

test('M2 确认卡开着：卡里 5 项该点，底下 44 项记「背后有弹层」', () => {
  const { topLayer, items, expect } = M2.spendConfirm
  const got = countScopes(items, topLayer)
  assert.equal(got['in-scope'], expect.inScope)
  assert.equal(got['behind-layer'], expect.behindLayer)
})

test('M2 没有真弹层时：抽屉盖住的记背后；页面里互相压住的（确认条压工具条）仍记被挡住', () => {
  const drawer = countScopes(M2.storyboardDrawer.items, M2.storyboardDrawer.topLayer)
  assert.equal(drawer['behind-layer'], M2.storyboardDrawer.expect.behindLayer)
  const batch = countScopes(M2.canvasNodeBatchBar.items, M2.canvasNodeBatchBar.topLayer)
  assert.equal(batch['behind-layer'] ?? 0, 0)
  assert.equal(batch.coveredInScope, M2.canvasNodeBatchBar.expect.coveredInScope)
})

test('M2 反例「什么都不做」（底下的也算该点）在确认卡数据上红', () => {
  const { topLayer, items, expect } = M2.spendConfirm
  assert.notEqual(countScopes(items, topLayer, doNothing)['in-scope'], expect.inScope)
})

test('M2 反例「全部拦下」（没在最上层的全算背后）在确认条数据上红：产品自己的遮挡被藏起来了', () => {
  const { topLayer, items, expect } = M2.canvasNodeBatchBar
  assert.notEqual(countScopes(items, topLayer, blockAll).coveredInScope ?? 0, expect.coveredInScope)
})

// ── 假驱动 ──

function fakeApp({ dir, items, topLayer = null, onClick = () => {}, controlVisible = () => true, selectorShown = () => false, onUp = () => {}, toastAt = () => null, tourAt = () => null }) {
  const png = PNG.sync.write(new PNG({ width: 4, height: 4 }))
  const app = { open: false, toggled: false, clicks: [], presses: [], moves: [], lastMove: null, n: 0, gotos: 0 }
  const shoot = (name) => {
    const file = path.join(dir, `${name}.png`)
    fs.writeFileSync(file, png)
    return file
  }
  const current = () => (typeof items === 'function' ? items(app) : items)
  const digest = () => ({
    where: '#/w · ', hash: '#/w', textHash: `t${app.toggled ? 1 : 0}`, restHash: `t${app.toggled ? 1 : 0}`, contentHash: 'c0',
    layers: app.open ? [{ role: 'menu', label: '', rect: [0, 0, 0, 0], outOfWindow: false }] : [], expanded: 0, statesHash: 's0', visibleCount: 100, tips: [], active: null,
  })
  const ui = {
    up: () => {
      onUp(app)
      return { status: 0, text: '' }
    },
    down: () => ({ status: 0, text: '' }),
    doctor: () => ({ ok: true, out: dir, profile: 'isolated-test', size: '1100x720', locale: 'zh-CN', theme: 'light', where: 'library' }),
    goto: (name) => {
      app.gotos += 1
      app.lastGoto = name
      return { at: 'ok', shot: null }
    },
    snap: () => current().map((item) => ({ tag: item.tag, text: item.text ?? '', aria: item.aria, ph: '', x: item.x, y: item.y })),
    shot: (name) => shoot(name),
    click: (target) => {
      const [x, y] = target.replace(/^xy:/, '').split(',').map(Number)
      app.clicks.push({ x, y })
      const hit = current().find((item) => item.x === x && item.y === y)
      onClick(app, hit)
      app.n += 1
      return { shot: shoot(`fake-after-${app.n}`) }
    },
    press: (key) => {
      app.presses.push(key)
      if (key === 'Escape') app.open = false
      return {}
    },
    move: (x, y) => {
      app.moves.push({ x, y })
      app.lastMove = { x, y }
      return {}
    },
    read: (expr) => {
      if (expr === ENRICH_EXPR) return { value: { vw: 1100, vh: 720, items: current(), pointerOnly: [], topLayer } }
      if (expr === DIGEST_EXPR) return { value: digest() }
      if (expr.includes('[data-toast-action]')) return { value: toastAt(app) }
      if (expr.includes('data-onboarding-spotlight-callout')) return { value: tourAt(app) }
      const sel = /document\.querySelectorAll\(("(?:[^"\\]|\\.)*")\)/.exec(expr)
      if (sel) return { value: Number(selectorShown(app, JSON.parse(sel[1]))) }
      const at = /elementFromPoint\((\d+), (\d+)\)/.exec(expr)
      if (at) {
        const [x, y] = [Number(at[1]), Number(at[2])]
        const hit = current().find((item) => item.x === x && item.y === y)
        return { value: hit ? { found: true, visible: controlVisible(app, hit), x, y } : { found: false } }
      }
      return { value: null }
    },
  }
  return { app, ui }
}

const enrichItem = (item) => ({
  role: '', text: '', ph: '', title: '', data: {}, inSnapSelector: true, hidden: false, disabled: false, layer: null, coverLayer: null,
  rect: [item.x - 6, item.y - 6, item.x + 6, item.y + 6], ...item,
})

function explorerIn(root, mode, ui, extra = {}) {
  const out = path.join(root, 'cell', 'new-user')
  fs.mkdirSync(out, { recursive: true })
  const options = { world: 'new-user', out, 'inventory-dir': path.join(root, 'inventory'), size: '1100x720', locale: 'zh', theme: 'light', depth: '2', 'max-children': '24', 'budget-ms': '0', mode, ...extra }
  const explorer = new Explorer(options, { ui, sleep: async () => {}, feelExpr: null })
  return { explorer, out, rows: () => fs.readFileSync(path.join(out, 'explore.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) }
}

test('scan 档：确认卡那一屏一个都不点、不悬停；该点的 5 项和背后的 44 项都照记', async () => {
  const root = makeTempDir('fullcheck-scan-')
  try {
    const items = M2.spendConfirm.items.map((item, i) => enrichItem({ ...item, aria: `s${i}` }))
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const { app, ui } = fakeApp({ dir: out, items, topLayer: { id: M2.spendConfirm.topLayer, z: 9100, desc: 'popup:dialog@z9100' } })
    const { explorer, rows } = explorerIn(root, 'scan', ui)
    explorer.ensureDriver()
    await explorer.explore(screensFor('spend-confirm'), 'scan')
    assert.equal(app.clicks.length, 0, 'scan 档点了东西')
    assert.equal(app.moves.length, 0, 'scan 档悬停了')
    const all = rows()
    assert.equal(all.filter((row) => row.scope === 'behind-layer').length, M2.spendConfirm.expect.behindLayer)
    assert.equal(all.filter((row) => row.skip?.startsWith('scan')).length, M2.spendConfirm.expect.inScope)
    assert.ok(all.every((row) => row.mode === 'scan'))
  } finally {
    cleanupTestTemp(root)
  }
})

const popupItems = () => POPUPS.items.map((item) => enrichItem({ tag: item.tag, role: item.role, x: item.x, y: item.y, aria: item.aria, topmost: item.reached !== false, opened: item.opened }))
const popupKey = (item) => keyItems([item], `${POPUPS.screen} | `)[0].key

test('popups 档的队列：只要声明会开弹层的（aria-haspopup）和第一段记过开出弹层的', () => {
  const items = popupItems().map((item, i) => ({ ...item, hasPopup: i === 0 ? 'menu' : null, scope: 'in-scope' }))
  const keyed = keyItems(items, `${POPUPS.screen} | `)
  const known = knownPopupKeysFrom(POPUPS.items.filter((item) => item.opened).map((item) => ({ key: popupKey({ tag: item.tag, role: item.role, aria: item.aria }), clicked: true, popup: { layers: [{ role: 'menu' }] } })))
  const queued = popupQueue(keyed, known)
  const expected = keyed.filter((item, i) => i === 0 || item.opened)
  assert.deepEqual(queued.map((item) => item.key), expected.map((item) => item.key))
  assert.ok(queued.length < keyed.length, '数据里得有不会开弹层的，才分得出')
})

test('popups 档：创作页只点第一段开出过弹层的，量完按 Esc 关；指针打开的不量焦点（M6）', async () => {
  const root = makeTempDir('fullcheck-popups-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const items = popupItems()
    const { app, ui } = fakeApp({ dir: out, items, onClick: (state, hit) => { if (hit?.opened) state.open = true } })
    const knownFile = path.join(root, 'stage1.jsonl')
    fs.writeFileSync(knownFile, POPUPS.items.filter((item) => item.opened).map((item) => JSON.stringify({ key: popupKey(item), clicked: true, popup: { layers: [{ role: 'menu' }] } })).join('\n'))
    const { explorer, rows } = explorerIn(root, 'popups', ui, { 'known-popups': knownFile })
    explorer.ensureDriver()
    await explorer.explore(screensFor(POPUPS.screen), 'popups')
    const openers = items.filter((item) => item.opened && item.topmost)
    assert.ok(openers.length > 0)
    const clickedNonOpener = app.clicks.filter(({ x, y }) => !items.some((item) => item.opened && item.x === x && item.y === y))
    assert.deepEqual(clickedNonOpener, [], 'popups 档点了不会开弹层的')
    assert.equal(app.clicks.length, openers.length)
    const clicked = rows().filter((row) => row.clicked)
    assert.ok(clicked.every((row) => row.popup?.escClosed === true && row.popup.focusReturned === null))
    assert.equal(rows().filter((row) => row.skip?.startsWith('popups')).length, items.filter((item) => !item.opened).length, '不会开弹层的都记一行、不点')
  } finally {
    cleanupTestTemp(root)
  }
})

test('M1 还原梯子：开关把下一项弄没了，原处再点一次还原，下一项照样点到，肇事者记进 drifters', async () => {
  const root = makeTempDir('fullcheck-drift-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const toggle = enrichItem({ tag: 'button', aria: 'a1', x: 100, y: 100, topmost: true })
    const victim = enrichItem({ tag: 'button', aria: 'b1', x: 200, y: 100, topmost: true })
    const { app, ui } = fakeApp({ dir: out, items: (state) => (state.toggled ? [toggle] : [toggle, victim]), onClick: (state, hit) => { if (hit === toggle) state.toggled = !state.toggled } })
    const { explorer, rows } = explorerIn(root, 'explore', ui)
    explorer.ensureDriver()
    await explorer.explore(screensFor('creation'), 'explore')
    const victimRow = rows().find((row) => row.label === 'b1')
    assert.equal(victimRow.clicked, true, `下一项没点到：${victimRow.unreached ?? ''}`)
    assert.equal(app.clicks.filter(({ x }) => x === 100).length, 2, '开关点了一次、还原又点了一次')
    const drifters = JSON.parse(fs.readFileSync(path.join(root, 'cell', 'drifters.json'), 'utf8')).keys
    const culprit = Object.entries(drifters).find(([key]) => key.includes('a1'))
    assert.equal(culprit?.[1].restoredBy, 're-click')
  } finally {
    cleanupTestTemp(root)
  }
})

test('M1 还原梯子第 ③ 级：建了项目、换新项目也回不来的，换一个新的一次性资料再进；不算卡住', async () => {
  const root = makeTempDir('fullcheck-fresh-world-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const create = enrichItem({ tag: 'button', aria: 'n1', x: 100, y: 100, topmost: true })
    const card = enrichItem({ tag: 'button', aria: 'o1', x: 200, y: 100, topmost: true })
    const { app, ui } = fakeApp({
      dir: out,
      items: (state) => (state.created ? [create] : [create, card]),
      // 建了项目：页面变了（toggled 进摘要），而且只有新资料能回到空库。
      onClick: (state, hit) => { if (hit === create) Object.assign(state, { created: true, toggled: true }) },
      onUp: (state) => { Object.assign(state, { created: false, toggled: false, ups: (state.ups ?? 0) + 1 }) },
    })
    const { explorer, rows } = explorerIn(root, 'explore', ui)
    explorer.ensureDriver()
    await explorer.explore(screensFor('creation'), 'explore')
    const cardRow = rows().find((row) => row.label === 'o1')
    assert.equal(cardRow.clicked, true, `空库的卡没点到：${cardRow.unreached ?? ''}`)
    assert.equal(explorer.restarts, 0, '换新世界不该算卡住')
    assert.equal(explorer.freshWorlds, 1)
    const ladder = JSON.parse(fs.readFileSync(path.join(out, 'drift-ladders.jsonl'), 'utf8').trim())
    assert.deepEqual(ladder.tried, ['re-click', 'fresh-project', 'fresh-world'])
    assert.equal(ladder.restoredBy, 'fresh-world')
    assert.equal(app.ups, 1, '驱动本来就在（不 up），换新世界 up 一次')
  } finally {
    cleanupTestTemp(root)
  }
})

test('新手引导收口：放引导的卡排到这一屏最后点；下一屏进之前点「跳过」→「先逛逛」收掉，换新项目进，不在示例项目里量', async () => {
  const root = makeTempDir('fullcheck-tour-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const zh = (key) => uiText('zh-CN', key)
    // 空库卡片的可读名是「标题 + 说明」连在一起；它排在普通按钮前面。
    const replay = enrichItem({ tag: 'button', text: `${zh('library.replayGuide')}${zh('library.watchNomiDescription')}`, aria: '', x: 100, y: 100, topmost: true })
    const plain = enrichItem({ tag: 'button', aria: 'p1', x: 200, y: 100, topmost: true })
    const write = enrichItem({ tag: 'button', aria: 'c1', x: 300, y: 100, topmost: true })
    const skipAt = { x: 550, y: 680 }
    const browseAt = { x: 600, y: 400 }
    const { app, ui } = fakeApp({
      dir: out,
      items: (state) => (state.lastGoto === 'creation' ? [write] : [replay, plain]),
      onClick: (state, hit) => {
        const last = state.clicks.at(-1)
        if (hit === replay) Object.assign(state, { tour: 'cinematic', toggled: true, order: [...(state.order ?? []), 'replay'] })
        else if (hit === plain) state.order = [...(state.order ?? []), 'plain']
        else if (hit === write) state.tourWhenWriting = state.tour ?? null
        else if (state.tour === 'cinematic' && last.x === skipAt.x) state.tour = 'finale'
        else if (state.tour === 'finale' && last.x === browseAt.x) state.tour = null
      },
      tourAt: (state) => (state.tour === 'cinematic' ? { kind: 'cinematic', ...skipAt } : state.tour === 'finale' ? { kind: 'finale', ...browseAt } : null),
    })
    const { explorer, rows } = explorerIn(root, 'explore', ui)
    explorer.ensureDriver()
    await explorer.explore(screensFor('library,creation'), 'explore')
    assert.deepEqual(app.order, ['plain', 'replay'], '放引导的卡该排到这一屏最后点')
    assert.equal(rows().find((row) => row.label === 'c1')?.clicked, true)
    assert.equal(app.tourWhenWriting, null, '创作页是在引导开着的时候量的')
    assert.equal(explorer.toursEnded, 1)
    assert.match(fs.readFileSync(path.join(out, 'restarts.log'), 'utf8'), /\[fresh-project\] creation.*新手引导/)
  } finally {
    cleanupTestTemp(root)
  }
})

test('项目名里的建项目时刻不进 key：换了新项目，同一颗「项目菜单」照样对得上；名字真不同的仍分开', () => {
  const zhMenu = (time) => keyItems([enrichItem({ tag: 'button', aria: uiTextWith('zh-CN', 'appShell.topbar.projectMenu', { name: uiTextWith('zh-CN', 'runtime.project.untitledWithTime', { time }) }), x: 1, y: 1 })], 'creation | ')[0].key
  assert.equal(zhMenu('12/05 10:05'), zhMenu('12/05 10:23'))
  const ordinal = uiTextWith('zh-CN', 'appShell.topbar.projectMenu', { name: uiTextWith('zh-CN', 'runtime.project.untitledWithTimeOrdinal', { time: '12/06 09:41', ordinal: 2 }) })
  assert.equal(keyItems([enrichItem({ tag: 'button', aria: ordinal, x: 1, y: 1 })], 'creation | ')[0].key, zhMenu('12/05 10:05'), '撞名加的「(2)」也一起换掉')
  // en 的时刻带逗号和上下午（toLocaleString en-US：12/05, 09:05 AM）；撞名的那条 50 字，过了 snap 名字的 48 字截断。
  const enKey = (name) => keyItems([enrichItem({ tag: 'button', aria: uiTextWith('en', 'appShell.topbar.projectMenu', { name }), x: 1, y: 1 })], 'creation | ')[0].key
  const enMenu = (time) => enKey(uiTextWith('en', 'runtime.project.untitledWithTime', { time }))
  assert.equal(enMenu('12/05, 09:05 AM'), enMenu('12/05, 03:41 PM'))
  assert.equal(enKey(uiTextWith('en', 'runtime.project.untitledWithTimeOrdinal', { time: '12/05, 09:05 AM', ordinal: 2 })), enMenu('12/05, 03:41 PM'), 'en 撞名那条超过 48 字也要对上')
  const named = (name) => keyItems([enrichItem({ tag: 'button', aria: uiTextWith('zh-CN', 'appShell.topbar.projectMenu', { name }), x: 1, y: 1 })], 'creation | ')[0].key
  assert.notEqual(named('甲'), named('乙'))
  assert.notEqual(named('甲'), zhMenu('12/05 10:05'))
})

test('goto 回来留着文稿抽屉（点的是已经开着的方案，抽屉不收）：进屏先按 Esc 收掉，抽屉后面的照样点到', async () => {
  const root = makeTempDir('fullcheck-docs-drawer-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    // 两颗都会改这一屏（点完要重新进屏）；第二次起 goto 回来，左栏文稿抽屉开着，把这一屏都盖在下面。
    const at = [100, 200]
    const items = (state) => at.map((x, i) => enrichItem({ tag: 'button', aria: `d${i + 1}`, x, y: 100, topmost: !state.drawer, coverLayer: state.drawer ? 7 : null }))
    const { app, ui } = fakeApp({ dir: out, items, onClick: (state, hit) => { if (hit) state.toggled = !state.toggled } })
    const goto = ui.goto
    ui.goto = (name) => {
      const result = goto(name)
      if (app.gotos > 1) app.drawer = true
      return result
    }
    const press = ui.press
    ui.press = (key) => {
      if (key === 'Escape') app.drawer = false
      return press(key)
    }
    const read = ui.read
    ui.read = (expr) => (expr.includes('data-shell-drawer') ? { value: Boolean(app.drawer) } : read(expr))
    const { explorer, rows } = explorerIn(root, 'explore', ui)
    explorer.ensureDriver()
    await explorer.explore(screensFor('storyboard'), 'explore')
    for (const name of ['d1', 'd2']) {
      const row = rows().find((candidate) => candidate.label === name)
      assert.equal(row?.clicked, true, `${name} 没点到：${row?.unreached ?? '没有这一行'}`)
    }
    assert.ok(app.gotos >= 2, '第一颗点完该重新进屏')
    assert.ok(explorer.drawersClosed >= 1, '进屏后没收掉文稿抽屉')
  } finally {
    cleanupTestTemp(root)
  }
})

test('引导屏自己放引导：回到这一屏前不收引导、不换新项目（goto 会重放引导），引导里的项照样点到', async () => {
  const root = makeTempDir('fullcheck-tour-screen-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const skipAt = { x: 550, y: 680 }
    const browseAt = { x: 600, y: 400 }
    const alive = enrichItem({ tag: 'button', aria: 't1', x: 100, y: 100, topmost: true })
    const next = enrichItem({ tag: 'button', aria: 't2', x: 200, y: 100, topmost: true })
    const { app, ui } = fakeApp({
      dir: out,
      items: [alive, next],
      onClick: (state, hit) => {
        const last = state.clicks.at(-1)
        if (hit) state.toggled = !state.toggled
        else if (state.tour === 'cinematic' && last.x === skipAt.x) state.tour = 'finale'
        else if (state.tour === 'finale' && last.x === browseAt.x) state.tour = null
      },
      tourAt: (state) => (state.tour === 'cinematic' ? { kind: 'cinematic', ...skipAt } : state.tour === 'finale' ? { kind: 'finale', ...browseAt } : null),
    })
    const goto = ui.goto
    ui.goto = (name) => {
      const result = goto(name)
      if (name === 'tour') app.tour = 'cinematic'
      return result
    }
    const { explorer, rows } = explorerIn(root, 'explore', ui)
    explorer.ensureDriver()
    await explorer.explore(screensFor('tour'), 'explore')
    for (const name of ['t1', 't2']) assert.equal(rows().find((row) => row.label === name)?.clicked, true, `${name} 没点到`)
    assert.ok(app.gotos >= 2, '第一颗点完该重新进屏')
    assert.equal(explorer.toursEnded, 0, '引导屏上把引导收掉了')
    const restarts = path.join(out, 'restarts.log')
    assert.doesNotMatch(fs.existsSync(restarts) ? fs.readFileSync(restarts, 'utf8') : '', /\[fresh-project\] tour/)
  } finally {
    cleanupTestTemp(root)
  }
})

test('M5 删除给了撤销提示就点提示上的「撤销」（不按 ⌘Z）；没给提示才按 ⌘Z', async () => {
  const root = makeTempDir('fullcheck-toast-undo-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const del = enrichItem({ tag: 'button', aria: '删除', x: 100, y: 100, topmost: true })
    const toast = { x: 900, y: 80 }
    const { app, ui } = fakeApp({
      dir: out,
      items: [del],
      onClick: (state, hit) => {
        if (hit === del) Object.assign(state, { toggled: true, toast: true })
        else if (state.clicks.at(-1)?.x === toast.x && state.toast) Object.assign(state, { toggled: false, toast: false })
      },
      toastAt: (state) => (state.toast ? toast : null),
    })
    const { explorer, rows } = explorerIn(root, 'explore', ui)
    explorer.ensureDriver()
    await explorer.explore(screensFor('creation'), 'explore')
    const row = rows().find((r) => r.label === '删除')
    assert.equal(row.undo.pressed, 'toast:undo')
    assert.equal(row.undo.restored, true)
    assert.ok(!app.presses.includes('Meta+z'), '有撤销提示时不该再按 ⌘Z')
  } finally {
    cleanupTestTemp(root)
  }
})

test('M3 悬停才显形：先悬停、显形了就点；悬停后还看不见才记没到达', async () => {
  const root = makeTempDir('fullcheck-hover-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const shy = enrichItem({ tag: 'button', aria: 'h1', x: 300, y: 100, topmost: true, hidden: true })
    const ghost = enrichItem({ tag: 'button', aria: 'g1', x: 400, y: 100, topmost: true, hidden: true })
    const { ui } = fakeApp({ dir: out, items: [shy, ghost], controlVisible: (state, hit) => hit === shy && state.lastMove?.x === shy.x })
    const { explorer, rows } = explorerIn(root, 'explore', ui)
    explorer.ensureDriver()
    await explorer.explore(screensFor('creation'), 'explore')
    const shyRow = rows().find((row) => row.label === 'h1')
    const ghostRow = rows().find((row) => row.label === 'g1')
    assert.equal(shyRow.hoveredFirst, true)
    assert.equal(shyRow.clicked, true)
    assert.equal(ghostRow.reached, false)
    assert.match(ghostRow.unreached, /悬停以后也没显形/)
  } finally {
    cleanupTestTemp(root)
  }
})

// ── M11 步骤器 ──

test('M11 步骤器：引导自动播放时就地等、一路点「下一步」到收尾卡，不重新 goto；收尾卡上的钮照样点到', async () => {
  const root = makeTempDir('fullcheck-steps-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const entry = enrichItem({ tag: 'button', aria: 'r1', x: 100, y: 100, topmost: true, data: { 'data-r': '' } })
    const next = enrichItem({ tag: 'button', text: uiText('zh-CN', 'onboardingProviders.journey.next'), aria: '', x: 500, y: 600, topmost: true })
    const own = enrichItem({ tag: 'button', aria: 's1', x: 550, y: 400, topmost: true, data: { 'data-s': '' } })
    const state = { phase: 0 }
    const { app, ui } = fakeApp({
      dir: out,
      items: () => (state.phase === 0 ? [entry] : state.phase < 4 ? [next] : [own]),
      onClick: (_, hit) => { if (hit === entry || hit === next) state.phase += 1 },
      selectorShown: (_, selector) => selector === '[data-f]' && state.phase >= 4,
    })
    const { explorer } = explorerIn(root, 'steps', ui)
    explorer.ensureDriver()
    await explorer.steps([{ id: 't.tour', level: '新手必会', world: 'new-user', screen: 'library', steps: [
      { find: { hook: 'data-r' } },
      { find: { selector: '[data-f]' }, kind: 'state', wait: 20000, advanceTour: true, regoto: false },
      { find: { hook: 'data-s' }, regoto: false },
    ] }])
    const row = JSON.parse(fs.readFileSync(path.join(out, 'steps.jsonl'), 'utf8').trim())
    assert.equal(row.walked, true, JSON.stringify(row.steps.map((step) => step.why)))
    assert.equal(app.gotos, 1, '走引导时重新 goto 了（等于换了项目，引导就断了）')
    assert.equal(row.steps[1].advanced, 3)
    assert.equal(row.steps[2].clicked, true)
  } finally {
    cleanupTestTemp(root)
  }
})

test('步骤器：点完核结果的选择器，点之前就有的不算；点完变多了才算', async () => {
  const root = makeTempDir('fullcheck-steps-before-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const add = enrichItem({ tag: 'button', aria: 'a1', x: 100, y: 100, topmost: true, data: { 'data-a': '' } })
    const walk = async (addsRow) => {
      fs.rmSync(path.join(out, 'steps.jsonl'), { force: true })
      const state = { rows: 1 }
      const { ui } = fakeApp({ dir: out, items: [add], onClick: (_, hit) => { if (hit === add && addsRow) state.rows += 1 }, selectorShown: (_, selector) => (selector === '[data-row]' ? state.rows : 0) })
      const { explorer } = explorerIn(root, 'steps', ui)
      explorer.ensureDriver()
      await explorer.steps([{ id: 't.add', level: '新手必会', screen: 'library', steps: [{ find: { hook: 'data-a' } }, { find: { selector: '[data-row]' }, kind: 'state', wait: 1, regoto: false }] }])
      return JSON.parse(fs.readFileSync(path.join(out, 'steps.jsonl'), 'utf8').trim())
    }
    const idle = await walk(false)
    assert.equal(idle.walked, false, '点了没加出行，表里原来那一行不能算走通')
    assert.equal(idle.stuck, 2)
    assert.match(idle.steps[1].why, /点之前/)
    const added = await walk(true)
    assert.equal(added.walked, true)
    assert.deepEqual(added.steps[1].selectorCount, { before: 1, now: 2 })
  } finally {
    cleanupTestTemp(root)
  }
})

test('步骤器不白给走通：没写选择器的状态步、灰按钮、被挡住的都算卡住', async () => {
  const root = makeTempDir('fullcheck-steps-honest-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(out, { recursive: true })
    const grey = enrichItem({ tag: 'button', aria: 'e1', x: 100, y: 100, topmost: true, disabled: true, data: { 'data-e': '' } })
    const covered = enrichItem({ tag: 'button', aria: 'c1', x: 200, y: 100, topmost: false, coveredBy: 'div', data: { 'data-c': '' } })
    const { ui } = fakeApp({ dir: out, items: [grey, covered] })
    const { explorer } = explorerIn(root, 'steps', ui)
    explorer.ensureDriver()
    await explorer.steps([
      { id: 'a', level: '新手必会', steps: [{ find: { hook: 'data-c' }, wait: 1 }] },
      { id: 'b', level: '新手必会', steps: [{ find: { hook: 'data-e' }, wait: 1 }] },
      { id: 'c', level: '新手必会', steps: [{ id: 'x.state', kind: 'state', wait: 1 }] },
    ].map((feature) => ({ ...feature, screen: 'library' })))
    const rows = fs.readFileSync(path.join(out, 'steps.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    assert.deepEqual(rows.map((row) => [row.feature, row.walked, row.stuck]), [['a', false, 1], ['b', false, 1], ['c', false, 1]])
  } finally {
    cleanupTestTemp(root)
  }
})

// ── M9 / 调试口 ──

test('M9 网络失败记录：≥400 和 loadingFailed 记方法与地址；成功、data:、blob: 不记', () => {
  const request = { method: 'GET', url: 'https://api.example.test/v1/models' }
  const http = netFailureRow({ method: 'Network.responseReceived', params: { type: 'Fetch', response: { status: 404, url: request.url } } }, request)
  assert.deepEqual([http.kind, http.status, http.method, http.url], ['http', 404, 'GET', request.url])
  const failed = netFailureRow({ method: 'Network.loadingFailed', params: { errorText: 'net::ERR_BLOCKED_BY_CLIENT', canceled: false } }, request)
  assert.deepEqual([failed.kind, failed.method, failed.errorText], ['failed', 'GET', 'net::ERR_BLOCKED_BY_CLIENT'])
  assert.equal(netFailureRow({ method: 'Network.responseReceived', params: { response: { status: 200, url: request.url } } }, request), null)
  assert.equal(netFailureRow({ method: 'Network.loadingFailed', params: {} }, { method: 'GET', url: 'data:image/png;base64,xx' }), null)
  assert.equal(netFailureRow({ method: 'Network.loadingFailed', params: {} }, { method: 'GET', url: 'blob:file:///x' }), null)
})

test('调试口端口：只认 127.0.0.1 上 LISTEN 的', () => {
  const text = 'Electron 123 u 30u IPv4 0x1 0t0 TCP 127.0.0.1:53211 (LISTEN)\nElectron 123 u 31u IPv6 0x2 0t0 TCP [::1]:5000 (LISTEN)\nElectron 123 u 32u IPv4 0x3 0t0 TCP 127.0.0.1:53211 (LISTEN)\n'
  assert.deepEqual(parseLsofPorts(text), [53211])
})

test('命令行：档位 / 语言写错直接拒', () => {
  const base = ['--world', 'new-user', '--out', '/x', '--inventory-dir', '/y']
  assert.equal(parseCli([...base, '--mode', 'scan']).mode, 'scan')
  assert.throws(() => parseCli([...base, '--mode', 'click-all']), /--mode/)
  assert.throws(() => parseCli([...base, '--locale', 'fr']), /--locale/)
})

test('命令行：--fresh 和 --features 一起给直接拒（只补几屏会清掉整个世界）；单给任一个照旧', () => {
  const base = ['--world', 'new-user', '--out', '/x', '--inventory-dir', '/y']
  assert.throws(() => parseCli([...base, '--fresh', '--features', 'library']), /不能和 --features 一起用/)
  assert.equal(parseCli([...base, '--fresh']).fresh, true)
  assert.equal(parseCli([...base, '--features', 'library']).features, 'library')
})

// ── 重启收尸：down 关不掉卡住的驱动时，旧 pid 要被结束，up 才不会被拒 ──

test('down 之后旧驱动 pid 还活着：SIGTERM 收掉；本来就没了不动它；SIGTERM 不退再 SIGKILL', () => {
  const dead = { alive: () => false, kill: () => assert.fail('已经没了不该杀'), sleep: () => {} }
  assert.equal(reapDriver(4321, dead), 'dead')
  assert.equal(reapDriver(undefined, dead), 'dead')

  let up = true
  const calls = []
  assert.equal(reapDriver(4321, { alive: () => up, kill: (_pid, signal) => { calls.push(signal); up = false }, sleep: () => {} }), 'term')
  assert.deepEqual(calls, ['SIGTERM'])

  let stubborn = true
  const calls2 = []
  assert.equal(reapDriver(4321, { alive: () => stubborn, kill: (_pid, signal) => { calls2.push(signal); if (signal === 'SIGKILL') stubborn = false }, sleep: () => {}, waitMs: 400, stepMs: 200 }), 'kill')
  assert.deepEqual(calls2, ['SIGTERM', 'SIGKILL'])

  assert.equal(reapDriver(4321, { alive: () => true, kill: () => {}, sleep: () => {}, waitMs: 400, stepMs: 200 }), 'stuck')
})

// ── 两个新手功能没走过：卡片的可读名是「标题+描述」，清单名只是标题；失败原因还把清单的盘点世界当成前置状态 ──

test('步骤器：卡片名带描述时用词典键前缀找得到；找不到时原因不拿清单的盘点世界冒充前置状态', async () => {
  const root = makeTempDir('fullcheck-steps-cardname-')
  try {
    const out = path.join(root, 'cell', 'new-user')
    fs.mkdirSync(path.join(root, 'inventory'), { recursive: true })
    const entry = { id: 'page.library.card', layer: 'control', surface: 'page', kind: 'button', name: { zh: uiText('zh-CN', 'library.newBlankProject'), en: uiText('en', 'library.newBlankProject') }, locator: `text="${uiText('zh-CN', 'library.newBlankProject')}"`, reach: 'connected: 启动 → 项目库', world: 'connected', risk: 'none', area: 'library' }
    fs.writeFileSync(path.join(root, 'inventory', 'inventory.json'), JSON.stringify([entry]))
    fs.mkdirSync(out, { recursive: true })
    const card = enrichItem({ tag: 'button', text: `${uiText('zh-CN', 'library.newBlankProject')}${uiText('zh-CN', 'library.newBlankProjectDescription')}`, x: 254, y: 436, topmost: true })
    const { ui } = fakeApp({ dir: out, items: [card] })
    const { explorer } = explorerIn(root, 'steps', ui)
    explorer.ensureDriver()
    await explorer.steps([
      { id: 'with-prefix', level: '新手必会', world: 'new-user', screen: 'library', steps: [{ id: 'page.library.card', find: { uiKey: 'library.newBlankProject', prefix: true }, click: false, wait: 1 }] },
      { id: 'id-only', level: '新手必会', world: 'new-user', screen: 'library', steps: [{ id: 'page.library.card', wait: 1 }] },
    ])
    const rows = fs.readFileSync(path.join(out, 'steps.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    assert.deepEqual(rows.map((row) => [row.feature, row.walked]), [['with-prefix', true], ['id-only', false]], '带前缀才找得到；只写 id 的整串相等对不上卡片')
    assert.equal(rows[1].steps[0].why, 'snap 里没有', '功能本来就标给 new-user，清单项的盘点世界 connected 不能记成「前置状态造不出」')
  } finally {
    cleanupTestTemp(root)
  }
})
