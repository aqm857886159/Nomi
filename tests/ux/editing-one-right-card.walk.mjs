// 走查：剪辑页四块卡（设计板 docs/design/boards/2026-12-27-editing-layout/EditingDesk）。
//
// 真实用户任务：片子拼好了，从头看一遍，哪一镜不对就点它，在右边改掉，或者对着它说一句话；改完点「×」接着聊。
// 每一步都量真实像素：
//   ① 五档窗口宽，片库 / 片子 / 右边那张卡各多宽；放不下时谁先让；窗口宽回来摆法跟着回来，存档一个数不变；
//   ② 片库要么整个收走（宽 0，播放栏最左边有打开钮），要么不窄于 240；展开的卡里没有东西越出边、没有短名字被截断；
//   ③ 右边只有一张卡：点一镜是它的属性，点「×」回到对话，没发出去的话还在，助手还是同一个（没有重新挂一遍）；
//   ④ 只有人亲手拖才记宽：片库的宽跟项目走，右边那张卡的宽只留在这台电脑；
//   ⑤ 布局菜单两个预设、两边开关都点一遍，⌘Z 能撤回；助手自己关了再开，看得见；
//   ⑥ 竖的、横的、两种一起，窗口多宽都一样：画面下面横着一排，播放在正中，画面两边没有东西；窄了画幅在菜单里换；
//   ⑦ 页面藏着时改窗口宽，再回来三块卡还对（面板库 4.12.3 在页面藏着时把宽套错列，2026-11）；
//   ⑧ 一镜在竖的里放大、在方的里去掉黑边，两边互不动；关掉重开，几种画幅和两边的摆法都在。
// 不花钱：片子是仓库里那段真拍素材拼的，助手一句话都不发。
// Run: pnpm run build && node tests/ux/editing-one-right-card.walk.mjs [--out <目录>]
//      英文、深色：NOMI_WALK_LOCALE=en NOMI_WALK_SCHEME=dark
import { clickOrFail, expect, expectAbsent, expectCount, expectVisible, proveProbe } from './_assert.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { longTimeline } from './_longTimeline.mjs'
import { NOMI_ENTRY_COLLAPSED, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { LOCALE, playerBarWrong, resizeWindow, snapTo, timelineProject } from './_timelineProject.mjs'

const words = (key, values) => (values ? uiTextWith(LOCALE, key, values) : uiText(LOCALE, key))
const GAP = 8
/** 收起来的片库：整个不占地方，连旁边那道 8 的缝也还给片子。 */
const GONE = 0
/** 窗口多宽：片库、片子、右边那张卡（away = 收着）。前两档是 README「窗口变窄」写的，后三档右卡放不下自己收着。 */
const ROWS = {
  1440: [332, 692, 332], 1200: [240, 576, 300], 1000: [332, 592, 'away'], 850: [294, 480, 'away'], 700: [GONE, 632, 'away'],
}

const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const project = timelineProject('editing-one-right-card', (projectRoot) => longTimeline({ projectId: 'editing-one-right-card', projectRoot, locale: LOCALE, shotCount: 12 }), [], { width: 1440, height: 900 })
const { app, win } = await project.open('[data-track-type="video"]', { __nomiE2E: '1' })
let reopened = null
win.on('pageerror', (error) => failures.push(`页面报错：${error.message}`))

const CARD = '#editing-surface-assistant'
const card = win.locator(CARD)
const resident = '#project-agent-resident'
const composer = win.locator(`${CARD} [data-v4-block="composer"] [data-v4-control="input"]`)
const shot = (number) => win.locator(`.workbench-preview [data-track-type="video"] [data-testid="timeline-clip"]:visible`).nth(number - 1)

const measure = () => win.evaluate(({ card, gap }) => {
  const box = (selector) => document.querySelector(selector)?.getBoundingClientRect()
  const right = document.querySelector(card)
  const group = document.querySelector('#editing-surface-stage-row')
  const row = group?.parentElement
  const viewport = row?.parentElement
  return {
    verticalTravel: viewport ? viewport.scrollHeight - viewport.clientHeight : null,
    widths: {
      window: window.innerWidth, client: document.documentElement.clientWidth, workspace: box('.workbench-preview')?.width,
      row: row?.getBoundingClientRect().width, rowClient: row?.clientWidth, group: group?.getBoundingClientRect().width,
      separator: box('#editing-surface-stage-row > [role="separator"]')?.width, rightWithGap: right?.getBoundingClientRect().width ?? 0,
    },
    source: Math.round(box('[data-testid="editing-surface-source"]')?.width ?? -1),
    preview: Math.round(box('[data-testid="editing-surface-preview"]')?.width ?? -1),
    card: right ? Math.round(right.getBoundingClientRect().width - gap) : 'away',
    reopen: Boolean(document.querySelector('[data-testid="editing-surface-preview"] [data-preview-source-expand]')),
  }
}, { card: CARD, gap: GAP })
const said = (m) => `${m.reopen ? `${m.source}（有打开钮）` : m.source} / ${m.preview} / ${m.card}`

/** 卡里越出左右边的字和东西；名字很短却被截断的也算（长片名、长镜名本来就截）。 */
const cutOff = (selector) => win.evaluate((panelSelector) => {
  const panel = document.querySelector(panelSelector)
  if (!panel || panel.getBoundingClientRect().width === 0) return []
  const box = panel.getBoundingClientRect()
  const outside = (rect) => rect.width > 0 && rect.height > 0 && rect.bottom > box.top && rect.top < box.bottom && (rect.right > box.right + 0.5 || rect.left < box.left - 0.5)
  /** 横着滚的那一排（一镜的几版）本来就有一截在外面。 */
  const rolls = (element) => { for (let node = element; node && node !== panel; node = node.parentElement) if (/auto|scroll/.test(getComputedStyle(node).overflowX) && node.scrollWidth > node.clientWidth) return true; return false }
  const found = []
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node && found.length < 5; node = walker.nextNode()) {
    const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node
    if (!element?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || rolls(element)) continue
    const text = node.textContent.trim()
    if (node.nodeType === Node.TEXT_NODE) {
      if (!text) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      if ([...range.getClientRects()].some(outside)) found.push(`「${text.slice(0, 24)}」`)
    } else if (outside(element.getBoundingClientRect())) found.push(`${element.tagName.toLowerCase()}[${element.getAttribute('aria-label') ?? ''}]`)
    else if (getComputedStyle(element).textOverflow === 'ellipsis' && element.scrollWidth > element.clientWidth + 1 && text.length <= 6) found.push(`截断「${text}」`)
  }
  return found
}, selector)

/** 等三块卡落到这几个数，再看卡里有没有东西出边。 */
async function expectRow(label, [source, preview, right]) {
  let m
  const near = (actual, wanted) => (wanted === 'away' || actual === 'away' ? actual === wanted : Math.abs(actual - wanted) <= 1)
  const holds = () => near(m.source, source) && near(m.preview, preview) && near(m.card, right) && m.reopen === (source === GONE)
  await expect.poll(async () => { m = await measure(); return holds() }, { timeout: stationTimeout({ operations: 1 }) }).toBe(true).catch(() => {})
  const ok = holds()
  let detail = `实际 ${said(m)}`
  if (!ok) {
    const layout = await saved().catch(() => null)
    detail += ` ${JSON.stringify({ ...m.widths, sourceOpen: layout?.visibility?.source ?? null, sourceWidth: layout?.sourceWidth ?? null })}`
  }
  check(`${label}：${source} / ${preview} / ${right}`, ok, detail)
  check(`${label}：片库和预览这一排不产生纵向滚动`, m.verticalTravel === 0, `可滚动 ${m.verticalTravel}px`)
  for (const [name, selector] of [['片库', '[data-testid="editing-surface-source"]'], ['片子', '[data-testid="editing-surface-preview"]'], ['右边那张卡', CARD]]) {
    const cut = await cutOff(selector)
    check(`${label}：${name}里没有东西出边`, cut.length === 0, cut.join('、'))
  }
  const wrong = [...await pressedTogether(), ...await playerBarWrong(win)]
  check(`${label}：画面整个露着，两边没有东西；播放那排在它下面，一排、播放在正中、不挤`, wrong.length === 0, wrong.join('、'))
}
/** 看着画面才调得了它：画面、播放那排的每一颗、右边那张卡、纸人头，谁也不压谁。 */
const pressedTogether = () => win.evaluate((card) => {
  const root = document.querySelector('.workbench-preview')
  const one = (name, element) => element?.checkVisibility({ visibilityProperty: true }) ? [{ name, box: element.getBoundingClientRect() }] : []
  const all = [
    ...one('画面', root.querySelector('.workbench-preview-player__stage')),
    ...one('时间', root.querySelector('[data-preview-timecode]')),
    ...[...root.querySelectorAll('[data-preview-controls] button')].flatMap((button) => one(button.getAttribute('aria-label') || button.textContent.trim(), button)),
    ...one('右边那张卡', document.querySelector(card)),
    ...one('纸人头', root.querySelector('[data-shell-agent-collapsed-capsule]')),
  ]
  const across = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
  const [stage, bar] = ['.workbench-preview-player__stage', '[data-preview-controls]'].map((selector) => root.querySelector(selector).getBoundingClientRect())
  const kinds = root.querySelector('[data-preview-controls] [role="radiogroup"]')
  return [
    ...(bar.top >= stage.bottom && bar.height < 40 ? [] : [`播放那排从 ${bar.top} 开始、高 ${bar.height}，画面到 ${stage.bottom}`]),
    ...all.flatMap((a, at) => all.slice(at + 1).filter((b) => across(a.box, b.box)).map((b) => `${a.name} 压着 ${b.name}`)),
    ...(kinds && kinds.scrollWidth > kinds.clientWidth + 1 ? ['画幅小图没露全'] : []),
  ].slice(0, 5)
}, CARD)
/** 画幅菜单里点一项：没有的加上，有的点掉。菜单开关都走按钮，点完收起来。 */
const aspectMenu = async (aspect, label) => {
  await clickOrFail(win.locator('.workbench-preview').locator('[data-aspect-pill], [data-aspect-more]'), `${label}：打开画幅菜单`)
  await clickOrFail(win.locator(`[data-aspect="${aspect}"]`), label)
  if (await win.locator(`[data-aspect="${aspect}"]`).isVisible()) await win.keyboard.press('Escape')
  if (await card.locator('[data-inspector-close]').isVisible()) await clickOrFail(card.locator('[data-inspector-close]'), `${label}：回到对话`)
}
const saved = async (page = win) => (await page.evaluate(() => window.__nomiCapabilityApply('layout.read', {}))).layout
async function expectCardPreference(page, label, width) {
  const { rightCardWidth } = await saved(page)
  check(`${label}：本机右卡宽 ${width ?? '未指定'}`, rightCardWidth === width, `实际 ${rightCardWidth}`)
}
async function expectSaved(label, wanted) {
  const now = await saved()
  const actual = { sourceWidth: now.sourceWidth, source: now.visibility.source }
  check(`${label}：存下的片库 ${JSON.stringify(wanted)}`, JSON.stringify(actual) === JSON.stringify(wanted), `实际 ${JSON.stringify(actual)}`)
}
const expectSide = (side, label) => expect(card, label).toHaveAttribute('data-editing-side', side)
const summon = () => clickOrFail(win.locator(NOMI_ENTRY_COLLAPSED), '叫出右边那张卡')
const putAway = () => clickOrFail(card.locator('[data-agent-form-to="collapse"]'), '收起右边那张卡')
const layoutMenu = () => clickOrFail(win.locator(`[data-shell-topbar] [aria-label="${words('timelinePreview.previewLayout.title')}"]`), '打开布局菜单')
const preset = async (name) => { await layoutMenu(); await clickOrFail(win.getByRole('menuitemradio', { name: words(`timelinePreview.previewLayout.presets.${name}`), exact: true }), `布局：${name}`) }
async function drag(handle, dx) {
  const box = await handle.boundingBox()
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await win.mouse.move(x, y)
  await win.mouse.down()
  for (let step = 1; step <= 10; step += 1) await win.mouse.move(x + (dx * step) / 10, y)
  await win.mouse.up()
}

try {
  const untouched = { sourceWidth: 332, source: true }

  console.log('\n── 刚打开 ──')
  await expectRow('1440', ROWS[1440])
  await expectSide('chat', '什么都没选，右边是对话')
  await expectVisible(win.locator('[data-shell-topbar] [data-shell-export]').first(), '「导出」在顶栏')
  const topbarOnly = `[data-shell-export], [aria-label="${words('timelinePreview.previewLayout.title')}"]`
  const inTopbar = await proveProbe(win.locator('[data-shell-topbar]').locator(topbarOnly), '顶栏上有「布局」和「导出」')
  await expectAbsent(card.locator(topbarOnly), { provenBy: inTopbar, message: '「布局」和「导出」不该在右边那张卡里' })
  const heads = await win.locator('.workbench-preview [data-track-head]').evaluateAll((all) => all.map((head) => ({ name: head.querySelector('[role="img"]')?.getAttribute('aria-label') || '', overflow: head.scrollWidth > head.clientWidth + 1 })))
  check('每一行的行头都说得出是哪种轨，图标不挤出去', heads.length > 0 && heads.every((head) => head.name && !head.overflow), JSON.stringify(heads))
  const cards = await win.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect()
    const [source, preview, right, timeline] = ['#editing-surface-stage-row > [data-testid="editing-surface-source"]', '#editing-surface-stage-row > [data-testid="editing-surface-preview"]', '#editing-surface-assistant', '[data-testid="editing-surface-timeline"]'].map(box)
    return { gaps: [preview.left - source.right, timeline.top - preview.bottom].map(Math.round), aligned: Math.round(right.bottom - preview.bottom), timelineWide: Math.round(timeline.right - right.right), timelineLeft: Math.round(timeline.left - source.left) }
  })
  check('四块卡之间都是 8 的缝，右边那张和片子一样高，时间轴铺满', cards.gaps.every((gap) => Math.abs(gap - GAP) <= 1) && Math.abs(cards.aligned) <= 1 && Math.abs(cards.timelineWide) <= 1 && Math.abs(cards.timelineLeft) <= 1, JSON.stringify(cards))
  await snapTo(win, '01-chat')

  console.log('\n── 点一镜，改它，再回来接着说 ──')
  const remove = win.locator('[data-toolbar-item="delete"]')
  const place = async () => { const box = await remove.boundingBox(); return `${Math.round(box.x)},${Math.round(box.y)}` }
  const before = await place()
  check('没选中时「删除」灰着', await remove.getAttribute('aria-disabled') === 'true' || await remove.isDisabled())
  await remove.hover({ force: true })
  await expectVisible(win.getByText(words('timelineEditor.toolbar.selectFirst')).first(), '停上去说得出为什么不能点')
  const draft = LOCALE === 'en' ? 'Make the opening quieter' : '开头安静一点'
  await composer.click()
  await composer.pressSequentially(draft)
  await win.locator(resident).evaluate((node) => { node.dataset.walkSame = 'yes' })
  const kept = async (label) => {
    check(`${label}：没发出去的话还在`, (await composer.innerText()).trim() === draft, await composer.innerText())
    check(`${label}：助手还是同一个`, await win.locator(resident).getAttribute('data-walk-same') === 'yes')
  }
  await clickOrFail(shot(2), '点第 2 镜')
  await expectSide('clip', '右边换成这一镜的属性')
  await expectVisible(card.locator('[data-inspector-fields]'), '属性出来了')
  check('对话只是藏起来，没有卸掉', await win.locator(`${CARD} [data-v4-flow]`).count() === 1 && !(await win.locator(`${CARD} [data-v4-flow]`).isVisible()))
  check('选中以后「删除」能点，位置一点没挪', !(await remove.isDisabled()) && await remove.getAttribute('aria-disabled') !== 'true' && await place() === before, `${before} → ${await place()}`)
  await kept('选中一镜')
  await expectRow('1440 · 选中一镜', ROWS[1440])
  await snapTo(win, '02-clip')
  await clickOrFail(shot(5), '点第 5 镜')
  await expectSide('clip', '直接换到另一镜')
  await clickOrFail(win.locator('.workbench-preview .workbench-timeline-text-clip[data-text-clip-id]:visible').first(), '点一句字幕')
  await expectSide('text', '右边换成这一句')
  await snapTo(win, '03-caption')
  await clickOrFail(win.locator('.workbench-preview [data-track-type="audio"] [data-testid="timeline-clip"]:visible').first(), '点配乐')
  await expectSide('music', '右边换成配乐')
  await snapTo(win, '04-music')
  await shot(2).click()
  await shot(4).click({ modifiers: ['Meta'] })
  await expectSide('many', '选中两段，右边还是对话')
  await expectVisible(card.getByText(words('timelinePreview.rightCard.many', { count: 2 })), '头上写着选中 2 段')
  await clickOrFail(card.getByRole('button', { name: words('timelinePreview.previewInspector.close'), exact: true }), '点「×」')
  await expectSide('chat', '点「×」回到对话')
  await kept('点「×」以后')
  await clickOrFail(shot(3), '再点一镜')
  await expectSide('clip', '又换成属性')
  await clickOrFail(card.locator('[data-inspector-close]'), '点「×」')
  await expectSide('chat', '又回到对话')
  await kept('来回切了两次')

  console.log('\n── 竖的、横的、两种一起 ──')
  await aspectMenu('9:16', '再加一种竖的')
  await expectRow('1440 · 两种画幅，看着竖的', ROWS[1440])
  await snapTo(win, '05-two-aspects-tall')
  await aspectMenu('16:9', '横的不要了')
  await expectRow('1440 · 只有竖的', ROWS[1440])
  await snapTo(win, '05-tall')
  await aspectMenu('16:9', '横的加回来')

  console.log('\n── 五档窗口宽（两种画幅都留着，那一排最挤） ──')
  await resizeWindow(app, win, 1200)
  await expectRow('1200', ROWS[1200])
  await expectCardPreference(win, '初次变窄', null)
  await snapTo(win, '05-1200')
  for (const [width, opened] of [[1000, [GONE, 624, 300]], [850, [GONE, 474, 300]], [700, [GONE, 324, 300]]]) {
    await resizeWindow(app, win, width)
    await expectRow(`${width}`, ROWS[width])
    await expectVisible(win.locator('.workbench-preview [data-shell-agent-collapsed-capsule]'), `${width}：右下角站着纸人头`)
    await clickOrFail(win.locator('.workbench-preview [data-shell-agent-collapsed-capsule]'), `${width}：点纸人头`)
    await expectRow(`${width} · 点开右边那张卡`, opened)
    await clickOrFail(shot(2), `${width}：点一镜`)
    await expectSide('clip', `${width}：出它的属性`)
    await snapTo(win, `06-${width}-clip`)
    await clickOrFail(card.locator('[data-inspector-close]'), `${width}：点「×」`)
    await kept(`${width}`)
    await putAway()
    await expectRow(`${width} · 收回去`, ROWS[width])
  }
  for (const aspect of ['9:16', '16:9']) {
    await clickOrFail(win.locator('.workbench-preview [data-aspect-pill]'), '700：点开画幅')
    await clickOrFail(win.locator(`[role="menu"] [data-aspect-view="${aspect}"]`), `700：看 ${aspect}`)
    await expectVisible(win.locator(`.workbench-preview [data-aspect-pill="${aspect}"]`), `700：换成 ${aspect}`)
    await expectRow(`700 · 看着 ${aspect}`, ROWS[700])
  }
  await clickOrFail(win.locator('[data-testid="editing-surface-preview"] [data-preview-source-expand]').first(), '700：点开片库')
  await expectRow('700 · 点开片库', [240, 384, 'away'])
  await snapTo(win, '06-700-source')
  await resizeWindow(app, win, 1440)
  await expectRow('宽回 1440', ROWS[1440])
  await aspectMenu('9:16', '竖的不要了')
  await expectSaved('窗口窄了又宽、右边开了又关', untouched)

  console.log('\n── 布局菜单 ──')
  await preset('focus')
  await expectRow(words('timelinePreview.previewLayout.presets.focus'), [GONE, 1032, 332])
  await layoutMenu()
  const menu = win.getByRole('menu', { name: words('timelinePreview.previewLayout.title'), exact: true })
  await expectCount(menu.getByRole('menuitemradio'), 2, '仅有默认和专注剪辑两个预设')
  await expectCount(menu.getByRole('menuitemcheckbox'), 2, '左右面板可分开收起')
  await expectCount(menu.locator('[role^="menuitem"]'), 4, '布局菜单总共只有四个可选项')
  await clickOrFail(menu.getByRole('menuitemcheckbox', { name: words('timelinePreview.previewLayout.panels.rightCard'), exact: true }), '布局菜单里收起右卡')
  await win.keyboard.press('Escape')
  await expectRow('两边都收起来了', [GONE, 1372, 'away'])
  await preset('default')
  await expectRow('恢复两边', ROWS[1440])
  await drag(win.locator('#editing-surface-stage-row > [role="separator"]').first(), -92)
  await expectRow('片库拉到最窄', [240, 784, 332])
  await preset('default')
  await expectRow('默认', ROWS[1440])
  await layoutMenu()
  await clickOrFail(win.getByRole('menuitemcheckbox', { name: words('timelinePreview.previewLayout.panels.source'), exact: true }), '布局菜单里收起片库')
  await win.keyboard.press('Escape')
  await expectRow('片库收起来了', [GONE, 1032, 332])
  await win.keyboard.press('ControlOrMeta+z')
  // 片库出现后，播放器还要按缩小的可用空间重排。等内层画面稳定并留图，原尺寸和越界判据不变。
  await expectVisible(win.locator('[data-testid="editing-surface-source"]'), '撤回后片库重新展开')
  await snapTo(win, '06b-source-undo')
  await expectRow('撤回收起片库', ROWS[1440])
  await win.evaluate(() => window.__nomiCapabilityApply('layout.write', { layout: { visibility: { source: false } } }))
  await expectRow('助手收起片库', [GONE, 1032, 332])
  await win.evaluate(() => window.__nomiCapabilityApply('layout.write', { layout: { visibility: { source: true } } }))
  await expectRow('助手又打开片库', ROWS[1440])

  console.log('\n── 亲手拖 ──')
  await drag(card.locator('[data-assistant-resize]'), -40)
  await expectRow('右边那张卡拖宽 40', [332, 652, 372])
  await expectCardPreference(win, '拖宽右卡', 372)
  await expectSaved('拖了右边那张卡', untouched)
  await drag(win.locator('#editing-surface-stage-row > [role="separator"]').first(), 60)
  await expectRow('片库拖宽 60', [392, 592, 372])
  await expectSaved('拖了片库', { sourceWidth: 392, source: true })
  await resizeWindow(app, win, 1200)
  await resizeWindow(app, win, 1440)
  await expectRow('窄了又宽', [392, 592, 372])
  await expectSaved('窄了又宽', { sourceWidth: 392, source: true })
  await drag(win.locator('#editing-surface-stage-row > [role="separator"]').first(), -300)
  await expectRow('片库拖到底就收起', [GONE, 992, 372])
  await expectSaved('片库拖到底', { sourceWidth: 392, source: false })
  await clickOrFail(win.locator('[data-testid="editing-surface-preview"] [data-preview-source-expand]').first(), '点开片库')
  await expectRow('片库回到拖过的宽', [392, 592, 372])
  await preset('default')
  await expectRow('默认预设不改这台电脑上拖过的右卡宽', [332, 652, 372])
  await expectSaved('恢复片库的宽度', untouched)
  await drag(card.locator('[data-assistant-resize]'), 40)
  await expectRow('布局恢复以后', ROWS[1440])
  await expectCardPreference(win, '亲手拖回', 332)

  console.log('\n── 页面藏着时改窗口宽 ──')
  // 右卡手动拖回 332 仍是指定过宽度。1200 时片库 240、右卡 332，片子还有 544，足以保留指定宽。
  for (const [from, to, before] of [[1200, 1440, [240, 544, 332]], [1000, 850, ROWS[1000]]]) {
    await resizeWindow(app, win, from)
    await expectRow(`拖回后 ${from}`, before)
    await switchWorkspace(win, 'creation')
    await resizeWindow(app, win, to)
    await switchWorkspace(win, 'preview')
    await expectRow(`在创作页从 ${from} 改到 ${to}，再回来`, ROWS[to])
  }
  await resizeWindow(app, win, 1440)
  if (await win.locator(NOMI_ENTRY_COLLAPSED).count()) await summon()
  await expectRow('回到 1440', ROWS[1440])

  console.log('\n── 竖的里放大一镜，方的里去掉黑边，关掉重开 ──')
  const bars = (page, name) => page.locator(CARD).getByRole('radio', { name: words(`timelinePreview.previewInspector.${name}`), exact: true })
  const size = (page) => page.locator(`${CARD} input[inputmode="numeric"][aria-label="${words('timelinePreview.previewInspector.scale')}"]`)
  const third = (page) => page.locator('.workbench-preview [data-track-type="video"] [data-testid="timeline-clip"]:visible').nth(2)
  const look = async (page, aspect, label) => {
    await clickOrFail(page.locator(`[data-aspect-view="${aspect}"]:visible`), `${label}：看 ${aspect}`)
    await expectVisible(size(page), `${label}：${aspect} 的大小`)
    return { size: await size(page).inputValue(), full: await bars(page, 'barsOff').isChecked() }
  }
  const expectLook = async (page, label) => {
    const [tall, square] = [await look(page, '9:16', label), await look(page, '1:1', label)]
    check(`${label}：竖的还是放大到 150%、留着黑边`, tall.size === '150%' && !tall.full, JSON.stringify(tall))
    check(`${label}：方的还是去掉黑边`, square.full, JSON.stringify(square))
  }
  await aspectMenu('9:16', '加一种竖的')
  await clickOrFail(third(win), '点第 3 镜')
  await size(win).fill('150')
  await size(win).press('Enter')
  await aspectMenu('1:1', '再加一种方的')
  await clickOrFail(third(win), '点第 3 镜')
  await clickOrFail(bars(win, 'barsOff'), '方的里去掉黑边')
  await expectLook(win, '来回看')
  await snapTo(win, '07-three-aspects')
  await expect.poll(() => { const now = project.savedTimeline(); return [now.aspect, ...(now.otherAspects ?? [])].sort().join() }, { timeout: stationTimeout({ operations: 2 }) }).toBe('16:9,1:1,9:16')
  await app.close()
  reopened = await project.open('[data-track-type="video"]', { __nomiE2E: '1' })
  await resizeWindow(reopened.app, reopened.win, 1440)
  await expectCardPreference(reopened.win, '关掉重开', 332)
  check('关掉重开：还是三种画幅', (await reopened.win.locator('[data-aspect-view]:visible').count()) === 3)
  await clickOrFail(third(reopened.win), '重开后点第 3 镜')
  await expectLook(reopened.win, '关掉重开')
  await snapTo(reopened.win, '08-reopened')
} catch (error) {
  failures.push(`走到一半停了：${String(error?.stack || error).slice(0, 900)}`)
  await snapTo(win, '99-stopped').catch(() => {})
} finally {
  await app.close().catch(() => {})
  await reopened?.app.close().catch(() => {})
}

if (failures.length > 0) {
  console.log(`\n❌ 剪辑页四块卡：${failures.length} 处不对\n${failures.map((line) => `  · ${line}`).join('\n')}`)
  process.exit(1)
}
console.log('\n✅ 剪辑页四块卡全过')
