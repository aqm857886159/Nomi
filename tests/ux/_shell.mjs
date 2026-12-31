// 外壳（顶栏 / 左栏 / Agent 宿主）在走查里的**唯一**定位出口。
//
// 为什么要它（2026-10-09，#1136 外壳重设计的 CI 全红）：外壳一换，「返回项目库」从顶栏上一颗直达钮变成项目名菜单里的一项，
// 「Agent 面板开着」从默认状态变成要点一下收起入口——而这些位置在十几份走查里各写了一份（`getByRole('button', { name: '返回项目库' })`
// 抄了 15 处，用过的项目夹具自己又抄了一份面板选择器），改外壳的人没法一次改全，剩下的全部悬空成假红。
// 现在走查找这几处外壳位置，一律经这里：下次外壳再变，只改这一个文件。
//
// 范围：只放「走查为了到达别处而经过的外壳位置」（回项目库、叫出 / 收起 Agent 面板、模型设置入口、新建项目入口）。
// 走查自己要验的外壳细节（几何、快捷键、拖动）写在对应走查里，不进这里。
//
// 当前外壳（10-08 重设计）：
//   · 回项目库 = 顶栏项目名（`data-shell-project-menu`）打开的菜单里的「回项目库」一项。
//   · Agent 三形态：收起 / 浮窗 / 停靠；面板头部的三选一钮是 `data-agent-form-to="collapse|float|dock"`。
//     收起后叫回在顶栏最右那颗 Nomi 入口（`data-shell-nomi-entry`，NomiEntryTopbar 板 2026-11-22；内容区里不再有小球）。
//     生成页默认收起（点开停靠右侧），创作 / 分镜 / 预览默认停靠。面板收起时仍挂着，但在 hidden 容器里——「在不在」用 attached、
//     「看得见」用 visible，别混。
//   · 设置 = 顶栏齿轮（`data-shell-settings`）→ 设置弹窗（`data-settings-dialog`，页签 `data-settings-tab-id=file|models|ai|automation|general|about`，关闭钮 `data-settings-close`）。
//     模型设置 = 其中的「模型」页签（项目库右上那颗直达模型页的钮没有了）；语言 = 「通用」页签里的 `data-settings-locale=zh-CN|en` 分段（顶栏没有语言控件了）。
//   · 三个工作区 = 顶栏正中的分段（`data-shell-stage-center`）里 `data-mode=creation|generation|preview` 三颗（读 `aria-current="page"` 判当前在哪）。
//     只有打开了项目才有；项目库里没有。
//   · 左栏抽屉：左栏的 `data-shell-rail-item="docs|catalog|assets|flows|skills|prompts"`，点一下开、再点收；抽屉本体 `data-shell-drawer=<项>`，
//     抽屉里的内容区是它下面的 `section[aria-label]`。画布分组 / 分类目录在「目录」（catalog）里；文稿 / 方案行在「文稿」（docs）里。
//     抽屉是浮层：点空白、再点同一项、Esc、**选中别的文稿 / 方案**、切项目都会把它收起——走查读完抽屉里的东西要重开，别假设它常驻。
//     左栏本身可以收起（只剩顶栏里一颗 `data-shell-rail-expand`）；项目库页没有左栏。
//   · 画布底部始终同排。左下导航图标为地图、整理、编组、适应、−、百分数、+（`.generation-canvas-v2__zoom-bar`），旁边是帮助。点百分数打开重置和滑块。
//     加节点条（`.generation-canvas-v2-toolbar`）宽时居中，窄时贴着帮助。流程在末尾的「+」前，「+」里有空间一组。
//   · 新建项目：右上角「新建项目」，空库、库里有项目都在那儿。「打开文件夹」空库时收在它旁边的小箭头里。
import { require as tsxRequire } from 'tsx/cjs/api'
import { clickOrFail, DEFAULT_TIMEOUT_MS, expect, expectAbsent, expectVisible, proveProbe } from './_assert.mjs'
import { findCanvasBlankPoint, readCanvasViewport, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { uiText } from './full-walk/invariants.mjs'

// 文案一律按词典键取（不抄词典原文——check:test-copy-literals），中英两种语言都认。
const bothLocales = (key) => ['zh-CN', 'en'].map((locale) => uiText(locale, key))
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const alternatives = (keys) => keys.flatMap(bothLocales).map(escapeRegExp).join('|')

/** 展开态（停靠或浮窗）的常驻 Agent 面板（外壳发的两枚身份属性）。 */
export const AGENT_PANEL = '[data-agent-resident="true"][data-agent-panel="true"]'
/**
 * 收起态：面板仍挂着（回执效果、计划预览、角标投影都还在），但挂在 `hidden` 容器里——
 * 判「在」用 `toBeAttached`，**不用** `toBeVisible`。
 */
export const COLLAPSED_SHELL = '[data-agent-resident="true"][data-agent-collapsed="true"]'
/**
 * 顶栏最右那颗 Nomi 入口（NomiEntryTopbar 板 nomi-entry）：开 / 收都点它，面板开着时它按下（`aria-pressed="true"`）。
 * 走查锚：`data-status` = idle / unread / running / done / failed（脸）；`data-shape` = face / capsule（「等你确认 N」胶囊）；
 * `data-pending` = 待确认条数；角标 `[data-nomi-entry-badge]`、点 `[data-nomi-entry-dot="unread|failed"]`。
 */
export const NOMI_ENTRY = '[data-shell-topbar] [data-shell-nomi-entry]'
/** 收起后叫回 Nomi 的唯一入口 = 收着时的顶栏 Nomi 入口（没按下）。面板开着时这一条不匹配（入口还在，只是按下）。 */
export const NOMI_ENTRY_COLLAPSED = `${NOMI_ENTRY}[aria-pressed="false"]`
/** 面板头部「收起」。剪辑页宽窗的卡头上没有这一颗，收起用 `collapseAgentPanel`。 */
export const COLLAPSE_BUTTON = '[data-agent-form-to="collapse"]'
const TO_DOCK = '[data-agent-form-to="dock"]'
const TO_FLOAT = '[data-agent-form-to="float"]'
const DOCK_LAYER = '[data-shell-agent-layer][data-agent-form="dock"]'
const FLOAT_LAYER = '[data-shell-agent-layer][data-agent-form="float"]'

const PROJECT_MENU = '[data-shell-project-menu]'
const BACK_TO_LIBRARY_ITEM = new RegExp(`^(${alternatives(['appShell.topbar.backToLibrary'])})$`)
const SETTINGS_BUTTON = '[data-shell-settings]'
const SETTINGS_DIALOG = '[data-settings-dialog]'
const STAGE_CENTER = '[data-shell-stage-center]'
const RAIL_EXPAND = '[data-shell-rail-expand]'
const RAIL_ITEM = (item) => `[data-shell-rail-item="${item}"]`
const NEW_PROJECT_ENTRY = new RegExp(`^(${alternatives(['appShell.library.newProject'])})`)

/**
 * 从项目里回到项目库——像用户一样点：开顶栏项目名菜单，点「回项目库」。`repeat` > 1 = 在菜单项上连点（保存在等锁时的重复点击）。
 * 点不到就红（clickOrFail），不静默跳过。
 * `beforeItemClick`：菜单已经打开、还没点「回项目库」的那一刻调用（性能量具在这里起表，不把开菜单算进去）。
 */
export async function backToLibrary(win, { timeout, repeat = 1, label = 'back to library', beforeItemClick } = {}) {
  const budget = timeout === undefined ? {} : { timeout }
  await clickOrFail(win.locator(PROJECT_MENU), `${label}（打开顶栏项目菜单）`, budget)
  const item = win.getByRole('menuitem', { name: BACK_TO_LIBRARY_ITEM })
  if (beforeItemClick) {
    await item.first().waitFor(budget.timeout === undefined ? {} : { timeout: budget.timeout })
    await beforeItemClick()
  }
  await clickOrFail(item, label, { ...budget, ...(repeat > 1 ? { clickCount: repeat } : {}) })
  if (repeat === 1 && !beforeItemClick) {
    await expect(win.locator(PROJECT_MENU).first(), `${label}：点完还未离开项目（离开前异步保存仍在进行）`).toBeHidden(budget)
    await expect(newProjectEntry(win), `${label}：点完仍未到达项目库`).toBeVisible(budget)
  }
}

/** 「已经在某个项目里就先回项目库」：不在项目里（已经是项目库，顶栏没有项目菜单）就什么也不做，返回有没有点。 */
export async function leaveProjectIfOpen(win, label = 'back to library') {
  if (!(await win.locator(PROJECT_MENU).first().isVisible().catch(() => false))) return false
  await backToLibrary(win, { label })
  return true
}

/**
 * 叫出常驻面板。已经展开就什么也不做；收着就点顶栏 Nomi 入口（回到这一页上次的摆法）。
 * `form`：'any'（默认，面板在就行）/ 'dock'（要停靠右栏——夹具的版面前提「画布剩多宽」按停靠算）。
 *
 * 先等「面板或收着的入口」其中一个出现，再判是哪一个（2026-10-28，短片走查冷重启后 15 秒红）：外壳挂常驻面板有个过程
 * （冷启动、切工作区、重开项目之后都有），在它挂上之前一次性采样 `isVisible()`，会把「还没挂」当成「收着」，
 * 去点一颗不该点的钮——而面板其实已经按落盘的形态好好地展开着。入口一直在顶栏，所以只认「没按下」的那颗（`NOMI_ENTRY_COLLAPSED`）：
 * 形态开着时它从第一帧起就是按下的，不会被误判。面板已在 / 入口收着时一样走原路；两个都不出现，照样红（信息更准）。
 * 几十份走查经 `expandResidentPanel` / `openCanvas` / 直接调用走到这里，所以修在这一处，不在各走查里各绕一遍。
 */
export async function ensureAgentPanelOpen(win, label = '展开常驻 Agent 面板', { timeout, form = 'any' } = {}) {
  const budget = timeout === undefined ? {} : { timeout }
  const panel = win.locator(AGENT_PANEL).first()
  const entry = win.locator(NOMI_ENTRY_COLLAPSED).first()
  await expect(panel.or(entry).first(), `${label}：面板和收着的顶栏 Nomi 入口都没出现（外壳没把常驻 Agent 挂上来？）`).toBeVisible({ timeout: timeout ?? DEFAULT_TIMEOUT_MS })
  if (!(await panel.isVisible().catch(() => false))) {
    await clickOrFail(entry, `${label}（点顶栏 Nomi 入口）`, budget)
  }
  await expect(panel, `${label}：点完面板仍没有展开`).toBeVisible(budget)
  if (form === 'dock' && (await win.locator(DOCK_LAYER).count()) < 1) {
    await clickOrFail(win.locator(`${AGENT_PANEL} ${TO_DOCK}`).first(), `${label}（切到停靠）`, budget)
    await expect(win.locator(DOCK_LAYER).first(), `${label}：点了「停靠」仍不是停靠形态`).toBeAttached(budget)
  }
  if (form === 'float' && (await win.locator(FLOAT_LAYER).count()) < 1) {
    await clickOrFail(win.locator(`${AGENT_PANEL} ${TO_FLOAT}`).first(), `${label}（切到浮窗）`, budget)
    await expect(win.locator(FLOAT_LAYER).first(), `${label}：点了「浮窗」仍不是浮窗形态`).toBeAttached(budget)
  }
}

/** 收起常驻面板（收进顶栏 Nomi 入口），把画布整块还给用户（走查接下来要点画布上的东西时用）。已经收着就什么也不做。 */
export async function collapseAgentPanel(win, label = '收起常驻 Agent 面板') {
  if (!(await win.locator(AGENT_PANEL).first().isVisible().catch(() => false))) return
  // 点顶栏那颗：每一页都有它；剪辑页宽窗的卡头上没有「收起」。
  await clickOrFail(win.locator(NOMI_ENTRY).first(), label)
  await expect(win.locator(NOMI_ENTRY_COLLAPSED).first(), `${label}：点完顶栏入口没回到收着`).toBeVisible()
}

/**
 * 「模型设置」入口：顶栏齿轮（项目库与项目里是同一条顶栏，所以 `where` 在新外壳下没有区别，签名保留给调用方）。
 * 走查要等它出现、判它在不在时用——它同时是「应用已就绪」的常用信号。
 */
export function modelSettingsEntry(win, { where = 'any' } = {}) {
  void where
  return win.locator(SETTINGS_BUTTON).first()
}

/**
 * 打开设置弹窗（可选直接落到某个页签）。已经开着就不再点齿轮；页签已经是当前页就不再点。
 * 项目库与项目里是同一条顶栏，所以哪都能用。弹窗没出来就抛，不静默。
 * @param {'file'|'models'|'ai'|'automation'|'general'|'about'} [tab]
 */
export async function openSettings(win, { tab, label = 'open settings', timeout } = {}) {
  const budget = timeout === undefined ? {} : { timeout }
  const dialog = win.locator(SETTINGS_DIALOG).first()
  if (!(await dialog.isVisible().catch(() => false))) {
    await clickOrFail(modelSettingsEntry(win), `${label}（顶栏齿轮）`, budget)
    await expect(dialog, `${label}：点了顶栏齿轮，设置弹窗没出来`).toBeVisible(budget)
  }
  if (tab) {
    const tabButton = dialog.locator(`[data-settings-tab-id="${tab}"]`)
    // 当前页签 = 带 aria-current="page" 的那颗页签按钮（弹窗本体上不再挂页签锚点）。
    if ((await tabButton.getAttribute('aria-current')) !== 'page') await clickOrFail(tabButton, `${label}（设置里的「${tab}」页签）`, budget)
    await expect(tabButton, `${label}：点完设置仍不在「${tab}」页签`).toHaveAttribute('aria-current', 'page', budget)
  }
  return dialog
}

/** 设置弹窗（只返回定位器：判它在不在 / 在里面找东西用）。 */
export function settingsDialog(win) {
  return win.locator(SETTINGS_DIALOG).first()
}

/** 关设置弹窗（只点设置自己的关闭钮，不退出底层的 APIMart 接入页等平级整窗页）。没开就什么也不做。 */
export async function closeSettings(win, label = 'close settings') {
  const dialog = win.locator(SETTINGS_DIALOG).first()
  if (!(await dialog.isVisible().catch(() => false))) return
  await clickOrFail(dialog.locator('[data-settings-close]'), label)
  await expect(dialog, `${label}：点了关闭，设置弹窗还在`).toBeHidden()
}

/**
 * 退出所有阻塞导航的弹层与平级接入页（verifyFeatures.mjs 的 goto 切屏前用）。
 * 必须严格按 z-index 自顶向下关闭：花钱确认卡 → 设置弹窗 → APIMart 整窗接入页 → 画布视图选项，
 * 避免设置弹窗还盖在 APIMart 接入页之上时就去点底层 `[data-apimart-back]` 被遮罩拦截。
 */
export async function dismissBlockingSurfaces(win, label = 'dismiss blocking surfaces') {
  const spendCancel = win.locator('[data-spend-confirm-action="cancel"]').first()
  if (await spendCancel.isVisible().catch(() => false)) {
    await clickOrFail(spendCancel, `${label}（取消花钱确认卡）`)
    await expect(spendCancel, `${label}：点了取消，花钱确认卡还在`).toBeHidden()
  }
  await closeSettings(win, label)
  const apimart = win.locator(APIMART_PAGE).first()
  if (await apimart.isVisible().catch(() => false)) {
    await clickOrFail(win.locator('[data-apimart-back]'), `${label}（退出 APIMart 接入页）`)
    await expect(apimart, `${label}：点了返回，APIMart 接入页还在`).toBeHidden()
  }
  await closeCanvasViewOptions(win)
}

/** 打开设置里的模型区：点顶栏齿轮、再点设置弹窗里的「模型」页签。 */
export async function openModelSettings(win, { label = 'open model settings', timeout } = {}) {
  return openSettings(win, { tab: 'models', label, timeout })
}

/**
 * 模型设置首页 →「自定义 API / 中转站」接入向导（弹出「添加一个 AI 模型」）。
 * 没有已接入项时这一行直接摆在首页；有已接入项时它收在「其他接入方式」折叠里，先展开。点完等向导出现。
 */
export async function openCustomApiWizard(win, { label = 'open custom API wizard', timeout } = {}) {
  const budget = timeout === undefined ? {} : { timeout }
  await openModelSettings(win, { label, timeout })
  const customApi = win.locator('[data-model-home-action="custom-api"]').first()
  await expect(customApi.or(win.locator('[data-model-home-action="other-ways"]').first()).first(), `${label}：模型设置首页上既没有「自定义 API」也没有「其他接入方式」`).toBeVisible(budget)
  if (!(await customApi.isVisible().catch(() => false))) await clickOrFail(win.locator('[data-model-home-action="other-ways"]').first(), `${label}（展开「其他接入方式」）`, budget)
  await clickOrFail(customApi, `${label}（点「自定义 API / 中转站」）`, budget)
}

/**
 * 切应用语言：开设置 →「通用」→ 点语言分段里的那一项 → 关设置。外壳顶栏已经没有语言控件，语言只住设置「通用」里。
 * 已经是该语言就只确认、不重复点。切完等分段的按下态跟上（语言是同步生效的，不加等待）。
 * @param {'zh-CN'|'en'} locale
 */
export async function setAppLanguage(win, locale, label = `switch language to ${locale}`) {
  const dialog = await openSettings(win, { tab: 'general', label })
  const option = dialog.locator(`[data-settings-locale="${locale}"]`)
  if ((await option.getAttribute('aria-pressed')) !== 'true') await clickOrFail(option, label)
  await expect(option, `${label}：点完语言分段没有按下`).toHaveAttribute('aria-pressed', 'true')
  await closeSettings(win, `${label}（关设置）`)
}

/**
 * 读当前应用语言（设置「通用」里语言分段的按下项），读完关设置。外壳没有别处显示当前语言。
 * @returns {Promise<'zh-CN'|'en'>}
 */
export async function readAppLanguage(win, label = 'read app language') {
  const dialog = await openSettings(win, { tab: 'general', label })
  const pressed = dialog.locator('[data-settings-locale][aria-pressed="true"]')
  await expect(pressed, `${label}：语言分段里没有任何一项按下`).toHaveCount(1)
  const locale = await pressed.getAttribute('data-settings-locale')
  await closeSettings(win, `${label}（关设置）`)
  return locale
}

/**
 * 切工作区（创作 / 生成 / 预览）：点顶栏正中分段里的那一颗。已经在目标工作区就什么也不做。
 * 只有打开了项目才有这个分段——在项目库里调用会明确报错，不静默。
 * @param {'creation'|'generation'|'preview'} mode
 */
export async function switchWorkspace(win, mode, label = `switch to ${mode} workspace`) {
  const step = win.locator(`${STAGE_CENTER} [data-mode="${mode}"]`).first()
  await expect(step, `${label}：顶栏里没有工作区分段（只有打开了项目才有；这里还在项目库？）`).toBeVisible()
  if ((await step.getAttribute('aria-current')) === 'page') return
  await clickOrFail(step, label)
  await expect(step, `${label}：点完还没切过去`).toHaveAttribute('aria-current', 'page')
}

/**
 * 项目库里「新建一个项目」的入口（也是「已经回到项目库」的常用信号）：右上角「新建项目」——走查别自己按文案猜，经这里找。
 */
export function newProjectEntry(win) {
  return win.getByRole('button', { name: NEW_PROJECT_ENTRY }).first()
}

/** 项目库里点「打开文件夹」：库里有项目时是顶上的胶囊；空库时收在「新建项目」旁边的小箭头里，先点开它。 */
export async function clickOpenFolder(win, label = 'open folder from library') {
  const entry = win.locator('[data-library-open-folder]')
  const arrow = win.locator('[data-library-more-ways]')
  await expect(entry.or(arrow).first(), `${label}：项目库里没有打开文件夹的入口`).toBeVisible()
  if (!(await entry.isVisible())) await clickOrFail(arrow, `${label}（点开「新建项目」旁边的小箭头）`)
  await clickOrFail(entry, label)
}

/** 左栏抽屉的项（与 ShellRail 的 `data-shell-rail-item` 一一对应）。 */
export const RAIL_DRAWER_ITEMS = ['docs', 'catalog', 'assets', 'flows', 'skills', 'prompts']
const assertRailItem = (item) => {
  if (!RAIL_DRAWER_ITEMS.includes(item)) throw new Error(`没有这个左栏抽屉项「${item}」（可选：${RAIL_DRAWER_ITEMS.join(' / ')}）`)
}

/** 左栏上的某一颗（只返回定位器：判它在不在 / 按下态用）。 */
export function railItem(win, item) {
  assertRailItem(item)
  return win.locator(RAIL_ITEM(item)).first()
}

/** 抽屉本体（`data-shell-drawer=<项>`，开着才存在）。 */
export function railDrawer(win, item) {
  assertRailItem(item)
  return win.locator(`[data-shell-drawer="${item}"]`).first()
}

/** 抽屉里的内容区（各库沿用原来的面板名当 aria-label：素材库 / 技能库…；走查在里面找东西要钉在这里，别全页找）。 */
export function railDrawerPanel(win, item) {
  return railDrawer(win, item).locator('section[aria-label]').first()
}

/**
 * 打开左栏抽屉里的某一项（'docs' | 'catalog' | 'assets' | 'flows' | 'skills' | 'prompts'）。
 * 已经开着就什么也不做；左栏被收起就先展开；项目库页没有左栏（报错，不静默）。
 * 点完等抽屉本体出现（等的是元素，不是时长）。
 */
export async function openRailDrawer(win, item, label = `open ${item} drawer`) {
  assertRailItem(item)
  const button = railItem(win, item)
  const expand = win.locator(RAIL_EXPAND).first()
  // 左栏 / 「展开左栏」二者必有其一（项目刚打开时要等它挂上来——等的是元素，不是时长）；都没有 = 还在项目库。
  await expect(button.or(expand).first(), `${label}：左栏上没有「${item}」，也没有「展开左栏」——还在项目库？`).toBeVisible()
  if (!(await button.isVisible().catch(() => false))) await clickOrFail(expand, `${label}（先展开左栏）`)
  // 若上一拍刚在抽屉内选中文稿 / 方案，ShellRail 的 selectionKey useEffect 会在下一帧自动收起抽屉；
  // 看到还按着时先让两帧结算完再判，避免卡在自动收起临界点漏点或反切。
  if ((await button.getAttribute('aria-pressed')) === 'true') {
    await win.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  if ((await button.getAttribute('aria-pressed')) !== 'true') await clickOrFail(button, label)
  await expect(button, `${label}：点完左栏按钮没有按下`).toHaveAttribute('aria-pressed', 'true')
  await expect(railDrawer(win, item), `${label}：点完抽屉仍没开`).toBeVisible()
  return railDrawerPanel(win, item)
}

/** 收起左栏抽屉（再点一下当前开着的那一项）。没开就什么也不做。 */
export async function closeRailDrawer(win, item, label = `close ${item} drawer`) {
  assertRailItem(item)
  if (!(await railDrawer(win, item).isVisible().catch(() => false))) return
  await clickOrFail(railItem(win, item), label)
  await expect(railDrawer(win, item), `${label}：再点一下仍没收起`).toBeHidden()
}

// ── 画布底部：加节点条 + 缩放簇 ───────────────────────────────────────────────────────────────

/** 选择器常量：给 page.evaluate 里量几何用（页内拿不到 Node 侧的 import，选择器串得从这里传进去）。 */
export const CANVAS_ADD_BAR = '.generation-canvas-v2-toolbar'
export const CANVAS_ADD_SURFACE = `${CANVAS_ADD_BAR}, [data-empty-canvas-tasks="true"]`
export const CANVAS_ADD_MORE_MENU = '.generation-canvas-v2-toolbar__more-menu'
export const CANVAS_ZOOM_BAR = '.generation-canvas-v2__zoom-bar'
export const CANVAS_NAV_STACK = '.generation-canvas-v2__navigation-stack'
const CANVAS_VIEW_OPTIONS = '[data-canvas-view-options]'
const DIRECT_NAV_OPTIONS = new Set(['minimap', 'tidy', 'frame-tool', 'fit-view'])
const navAny = (key) => new RegExp(`^(${alternatives([`generationCommon.navigation.${key}`])})$`)

/** 加节点入口（空画布 0 节点时是正中起步格，有节点后是底部正中横排工具条；只读画布两处都不挂）。 */
export function canvasAddBar(win) {
  return win.locator(CANVAS_ADD_SURFACE).first()
}

/**
 * 把画布底部的外框控件（加节点条 / 缩放簇）露出来再点。
 * 选中节点后它的生成框盖在这两块控件之上（用户 2026-10-10 验收规则：生成框层级更高，见
 * src/workbench/generationCanvas/reactFlow/canvasLayerOrder.ts）；真人要用被盖住的钮，先点画布空白处取消选择。
 * 走查照做：目标中心的最顶层不是它自己，就点一下空白处，再等它露出来。点空白不动视口、不建节点。
 */
export async function revealCanvasDock(win, target, label = 'canvas dock control') {
  const box = await target.boundingBox()
  if (!box) throw new Error(`${label}：不在页面上，没法露出来`)
  const topmost = () => target.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!hit && (hit === el || el.contains(hit))
  })
  if (await topmost()) return
  const blank = await findCanvasBlankPoint(win)
  if (!blank) throw new Error(`${label}：被生成框盖住，且画布上找不到可以点的空白处来取消选择`)
  await win.mouse.click(blank.x, blank.y)
  await expect.poll(topmost, { message: `${label}：点空白取消选择后仍被别的东西盖住` }).toBe(true)
}

/**
 * 从加节点条新建一个节点：常驻位的直接点；收在「+」里的（导演台 / 3D 模型 / 全景 / 白板）先开「+」再点。
 * 找不到就抛，不返回 false（软守卫会让后面每一步在空画布上「通过」）。
 * @returns {Promise<'resident'|'more'>}
 */
export async function addCanvasNode(win, kind, { timeout = 5000 } = {}) {
  const bar = canvasAddBar(win)
  await bar.waitFor({ timeout })
  const resident = bar.locator(`[data-add-intent="${kind}"]`).first()
  if ((await resident.count()) > 0) {
    await revealCanvasDock(win, resident, `add ${kind}`)
    await resident.click()
    return 'resident'
  }
  const more = bar.locator('[data-canvas-add-more="true"]').first()
  await more.waitFor({ timeout })
  await revealCanvasDock(win, more, 'add more')
  await more.click()
  const item = win.locator(`${CANVAS_ADD_MORE_MENU} [data-node-kind="${kind}"]`).first()
  await item.waitFor({ timeout })
  await item.click()
  return 'more'
}

/** 左下缩放簇里的「适应视图」钮（只返回定位器，点不点、断言什么由走查自己写）。 */
export function canvasFitViewButton(win) {
  return win.locator(CANVAS_ZOOM_BAR).getByRole('button', { name: navAny('fitView') }).first()
}

export async function canvasFitView(win, label = 'fit view') {
  await revealCanvasDock(win, canvasFitViewButton(win), label)
  await clickOrFail(canvasFitViewButton(win), label)
}

/** 左下缩放簇上显示的百分数（数字，不带 %）。 */
export async function canvasZoomPercent(win) {
  const text = await win.locator(`${CANVAS_ZOOM_BAR} [data-canvas-zoom-percent]`).first().innerText()
  const value = Number.parseFloat(text)
  if (!Number.isFinite(value)) throw new Error(`读不到缩放百分数：「${text}」`)
  return value
}

/** 点 − / + 一下（direction = 'in' | 'out'）。 */
export async function canvasZoomStep(win, direction, label = `zoom ${direction}`) {
  const stepButton = win.locator(CANVAS_ZOOM_BAR).getByRole('button', { name: navAny(direction === 'in' ? 'zoomIn' : 'zoomOut') })
  await revealCanvasDock(win, stepButton, label)
  await clickOrFail(stepButton, label)
}

// 细节线只有产品那一份（canvasNodeLevelOfDetail.ts）：用到时才经 tsx 读，不进每条走查的启动开销，也不在走查里抄 0.40。
let productDetailLine = null
function detailLine() {
  productDetailLine ??= tsxRequire('../../src/workbench/generationCanvas/components/canvasNodeLevelOfDetail.ts', import.meta.url)
  return productDetailLine
}

/**
 * 为够着画布上的东西缩小一档，但不越过细节线。缩放低于细节线，没选中的卡只画轻量卡（版本角标、卡面按钮、样片行都不画），
 * 越缩越找不到——2026-12-17 夜跑（run 50084827270）sample-mode 为够版本角标一路缩到 34%，角标按设计不画，等满 30 秒红。
 * 判线用产品自己的 isZoomedOutForLightweight，读的是变换层的真实缩放（缩放簇上的百分数取过整，39.6 会显示成 40）。
 * 每档倍率产品没导出，不猜：点一下 −、读回来，过了线就点 + 退回。返回 true = 缩了一档；false = 已贴着细节线，没缩。
 * 选中节点的生成框不归它管（唯一选中的卡不降级，见 shouldRenderFullNodeContent），那几处照旧用 canvasZoomStep。
 */
export async function canvasZoomOutAboveDetailLine(win, label = 'zoom out above detail line') {
  const { isZoomedOutForLightweight, LIGHTWEIGHT_NODE_ZOOM_THRESHOLD } = detailLine()
  const percent = (viewport) => `${Math.round(viewport.zoom * 1000) / 10}%`
  const before = await readCanvasViewport(win)
  if (!before) throw new Error(`${label}：读不到画布视口`)
  if (isZoomedOutForLightweight(before.zoom)) throw new Error(`${label}：开始时缩放已在细节线（${LIGHTWEIGHT_NODE_ZOOM_THRESHOLD * 100}%）以下（${percent(before)}），没选中的卡不画卡面控件`)
  await canvasZoomStep(win, 'out', label)
  await waitForCanvasViewportSettled(win)
  const after = await readCanvasViewport(win)
  if (!isZoomedOutForLightweight(after.zoom)) {
    console.log(`  [画布] ${label}：缩放 ${percent(before)} → ${percent(after)}`)
    return true
  }
  await canvasZoomStep(win, 'in', `${label}（过了细节线，退回一档）`)
  await waitForCanvasViewportSettled(win)
  const back = await readCanvasViewport(win)
  if (isZoomedOutForLightweight(back.zoom)) throw new Error(`${label}：退回一档后缩放 ${percent(back)} 仍在细节线以下`)
  console.log(`  [画布] ${label}：再缩就到 ${percent(after)}、过了细节线（${LIGHTWEIGHT_NODE_ZOOM_THRESHOLD * 100}%），停在 ${percent(back)}`)
  return false
}

/**
 * 放大到细节线以上（与 canvasZoomOutAboveDetailLine 对偶）：开场全览多张卡时，自动适屏可能缩到细节线以下，
 * 失选卡片按设计退回轻量卡（不挂版本宫格 / 卡面控件）。判线只读产品唯一主人，点 + 到越线并等视口停稳。
 */
export async function canvasZoomInAboveDetailLine(win, label = 'zoom in above detail line') {
  const { isZoomedOutForLightweight, LIGHTWEIGHT_NODE_ZOOM_THRESHOLD } = detailLine()
  const percent = (viewport) => `${Math.round(viewport.zoom * 1000) / 10}%`
  const before = await readCanvasViewport(win)
  if (!before) throw new Error(`${label}：读不到画布视口`)
  if (!isZoomedOutForLightweight(before.zoom)) return false
  let current = before
  for (let step = 0; step < 12; step += 1) {
    await canvasZoomStep(win, 'in', label)
    await waitForCanvasViewportSettled(win)
    current = await readCanvasViewport(win)
    if (current && !isZoomedOutForLightweight(current.zoom)) {
      console.log(`  [画布] ${label}：缩放 ${percent(before)} → ${percent(current)}`)
      return true
    }
  }
  throw new Error(`${label}：连点放大后缩放 ${current ? percent(current) : '未知'} 仍在细节线（${LIGHTWEIGHT_NODE_ZOOM_THRESHOLD * 100}%）以下`)
}

/** 缩放簇里的 ⋯（视图选项）触发钮。开 / 关 / 判焦点都经它，别在走查里按文案另抄一份。 */
export function canvasViewOptionsButton(win) {
  return win.locator(CANVAS_ZOOM_BAR).getByRole('button', { name: navAny('viewOptions') })
}

/** 开 ⋯（视图选项）。已经开着就不动。 */
export async function openCanvasViewOptions(win, label = 'open view options') {
  if (await win.locator(CANVAS_VIEW_OPTIONS).first().isVisible().catch(() => false)) return
  const optionsButton = canvasViewOptionsButton(win)
  await revealCanvasDock(win, optionsButton, label)
  await clickOrFail(optionsButton, label)
  await expect(win.locator(CANVAS_VIEW_OPTIONS).first(), `${label}：点完面板没出来`).toBeVisible()
}

/**
 * 收起 ⋯。没开就不动。点 ⋯ 自己（再点一下 = 收起）而不是按 Esc：Esc 同时是画布上「取消画框 / 清选择」的键，
 * 读完画框就绪态再按 Esc 会把被读的状态一起清掉。
 */
export async function closeCanvasViewOptions(win) {
  if (!(await win.locator(CANVAS_VIEW_OPTIONS).first().isVisible().catch(() => false))) return
  await canvasViewOptionsButton(win).click()
  await expect(win.locator(CANVAS_VIEW_OPTIONS).first()).toBeHidden()
}

/** 某一项导航控件（1 键栏常驻项在 `CANVAS_NAV_STACK` 找，缩放预设在 `CANVAS_VIEW_OPTIONS` 浮层找）。 */
export function canvasViewOption(win, option) {
  if (DIRECT_NAV_OPTIONS.has(option)) {
    return win.locator(`${CANVAS_NAV_STACK} [data-view-option="${option}"]`).first()
  }
  return win.locator(`${CANVAS_VIEW_OPTIONS} [data-view-option="${option}"]`).first()
}

/** 点 1 键栏或缩放浮层里的一项（常驻项直接露出并点击；缩放浮层项开 ⋯ -> 点 -> 关 ⋯）。 */
export async function runCanvasViewOption(win, option, label = `view option ${option}`) {
  if (DIRECT_NAV_OPTIONS.has(option)) {
    const target = canvasViewOption(win, option)
    await revealCanvasDock(win, target, label)
    await clickOrFail(target, label)
    return
  }
  await openCanvasViewOptions(win, `${label}（开 ⋯）`)
  await clickOrFail(canvasViewOption(win, option), label)
  await closeCanvasViewOptions(win)
}

export const canvasResetView = (win, label = 'reset view') => runCanvasViewOption(win, 'reset-view', label)
export const canvasToggleFrameTool = (win, label = 'toggle frame tool') => runCanvasViewOption(win, 'frame-tool', label)
export const canvasTidy = (win, label = 'tidy canvas') => runCanvasViewOption(win, 'tidy', label)

/** 图 35 的右上问号，项目库和各工作区共用。 */
export async function openShellHelp(win, label = 'open help') {
  await clickOrFail(await canvasControlsHelpTrigger(win), `${label}（开顶栏问号）`)
  const menu = win.locator('[data-shell-help-menu]')
  await expect(menu, `${label}：问号菜单没打开`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  return menu
}

/** 打开「画布操作」快捷键弹窗（经顶栏右上「？」→「快捷键」，图 35）；关弹窗用 Esc。 */
export async function openCanvasControlsHelp(win, label = 'open canvas controls help') {
  const menu = await openShellHelp(win, label)
  await clickOrFail(menu.locator('[data-shell-help-shortcuts]'), `${label}（点快捷键）`)
}

/** 把缩放调到某个百分数（拖 ⋯ 里的滑块）。调完收起 ⋯。 */
export async function canvasSetZoomPercent(win, percent, label = 'set zoom') {
  await openCanvasViewOptions(win, `${label}（开 ⋯）`)
  const slider = win.locator(`${CANVAS_VIEW_OPTIONS} input[type="range"]`).first()
  await slider.fill(String(percent))
  await closeCanvasViewOptions(win)
}

/** 「+」点开的空间一组菜单（导演台 / 3D 模型 / 全景 / 白板）。 */
export function canvasAddMoreMenu(win) {
  return win.locator(CANVAS_ADD_MORE_MENU).first()
}

/** 缩放滑块（在 ⋯ 里）：自动开 ⋯ 并返回滑块定位器；⋯ 保持开着，用完调 closeCanvasViewOptions。 */
export async function canvasZoomSlider(win) {
  await openCanvasViewOptions(win, 'open view options for the zoom slider')
  return win.locator(`${CANVAS_VIEW_OPTIONS} input[type="range"]`).first()
}

/** 「画框」工具的开关钮（直接位于 1 键导航条，带 aria-pressed；禁止开弹窗或点空白）。 */
export async function canvasFrameToolButton(win) {
  return canvasViewOption(win, 'frame-tool')
}

/** 顶栏右上「？」帮助入口（画布操作快捷键已随图 35 迁至此处）。 */
export async function canvasControlsHelpTrigger(win) {
  return win.locator('[data-shell-help]').first()
}

/** 画框工具此刻是不是就绪（直接读 1 键导航条按钮的 aria-pressed，不开关弹窗）。 */
export async function canvasFrameToolPressed(win) {
  const button = await canvasFrameToolButton(win)
  return (await button.getAttribute('aria-pressed')) === 'true'
}

/** 「画布操作」帮助浮层（role=dialog）。 */
export function canvasControlsHelpDialog(win) {
  return win.getByRole('dialog', { name: new RegExp(`^(${alternatives(['generationCommon.canvas.controlsHelp.aria'])})$`) })
}

// ── 常驻驱动 goto 用的到达出口（2026-11-15，tests/ux/verifyFeatures.mjs 只调这里，不自写选择器）──────────────

/** 现在在不在某个项目里（顶栏有项目名菜单 = 在；项目库没有）。只读。 */
export async function isInProject(win) {
  return win.locator(PROJECT_MENU).first().isVisible().catch(() => false)
}

/** 确认现在在项目库（「新建项目」入口看得见）。不在就红。 */
export async function assertInLibrary(win, label = '应该在项目库') {
  await expect(newProjectEntry(win), `${label}：没看到「新建项目」入口`).toBeVisible()
}

/** 像用户一样从项目库新建一个空白项目进去：点新建入口（newProjectEntry 两种形态都认），等顶栏工作区分段出现。 */
export async function createBlankProject(win, label = 'create blank project') {
  await expect(newProjectEntry(win), `${label}：项目库里没有「新建项目」入口（不在项目库？）`).toBeVisible()
  await clickOrFail(newProjectEntry(win), label)
  await expectProjectWorkspace(win, label)
}

// 项目卡先出现，载入项目、会话和待处理回执后才进入工作区。
async function expectProjectWorkspace(win, label) {
  await expectVisible(win.locator(`${STAGE_CENTER} [data-mode][aria-current="page"]`), `${label}：点完没进项目（顶栏没有可见的当前工作区）`)
}

const CANVAS_NODE = (kind) => `.generation-canvas-v2-node[data-kind="${kind}"]`
/** 画布节点的生成框（选中节点才有；同一时刻只挂一只）。 */
const NODE_COMPOSER = '.generation-canvas-v2-node__composer'

/** 选中节点的生成框（只返回定位器）。 */
export function selectedNodeComposer(win) {
  return win.locator(NODE_COMPOSER).last()
}

/** 生成框底栏上下左右都在窗口与非停靠区内且不被别的东西盖住（时间轴 / 侧栏 / 窗口下右沿都算不可达）。 */
async function composerFooterReachable(win) {
  const footer = selectedNodeComposer(win).locator('[data-node-composer-footer]').first()
  if (!(await footer.isVisible().catch(() => false))) return false
  return footer.evaluate((el) => {
    const r = el.getBoundingClientRect()
    if (r.left < 0 || r.right > window.innerWidth || r.top < 0 || r.bottom > window.innerHeight) return false
    const xs = [r.left + Math.min(20, r.width / 4), r.left + r.width / 2, r.right - Math.min(20, r.width / 4)]
    const ys = [r.top + Math.min(6, r.height / 4), r.bottom - Math.min(6, r.height / 4)]
    for (const y of ys) {
      for (const x of xs) {
        const hit = document.elementFromPoint(x, y)
        if (!hit || !el.contains(hit)) return false
      }
    }
    return true
  })
}

/**
 * 画布上选中一个 `kind` 节点、让它的生成框和底栏都点得到：已有这种节点就点它的左上角（不点正中——正中可能是「参考图生图」之类的入口），
 * 没有就从加节点条新建一个（新建的会自动选中）。
 * 生成框挂在节点下方：窗口矮（1280×800 实测）时底栏会落到时间轴条下面或窗口外，真人这时会缩小画布再点——这里照做，
 * 每缩一档重新选中、再看底栏中心是不是它自己，最多 6 档；还够不着就红（不绕过遮挡去点）。
 * @param {'image'|'video'|'text'} kind
 */
export async function selectOrAddCanvasNode(win, kind, label = `select ${kind} node`) {
  const node = win.locator(CANVAS_NODE(kind)).first()
  // 基线：先看到画布的添加条（画布真渲染出来了），再数节点；没有才加。数不到不会被误当成「画布还没出来」。
  await expect(canvasAddBar(win), `${label}：不在画布上（没看到添加条）`).toBeVisible()
  const added = !((await node.count()) > 0)
  if (added) {
    await addCanvasNode(win, kind)
    // 新节点若因可见区满而落在舞台外，点到达提示把镜头带过去，防止节点或底栏半截挂在屏外点不到。
    const arrival = win.locator('button[data-canvas-arrival-hint]').first()
    if (await arrival.waitFor({ state: 'visible', timeout: 800 }).then(() => true, () => false)) {
      await arrival.click()
      await waitForCanvasViewportSettled(win)
    }
  }
  await expect(node, `${label}：画布上没有 ${kind} 节点`).toBeVisible()
  for (let step = 0; ; step += 1) {
    if (!(await selectedNodeComposer(win).isVisible().catch(() => false))) {
      // 若画布当前处于编组 / 多选态，React Flow 单击组内已选成员会保留群选；先点画布空白处清选再单选。
      if (await win.locator('[data-group-toolbar="true"], .generation-canvas-v2__selection-toolbar').first().isVisible().catch(() => false)) {
        const blank = await findCanvasBlankPoint(win)
        if (blank) await win.mouse.click(blank.x, blank.y)
        else await win.keyboard.press('Escape')
      }
      if (added) await selectedNodeComposer(win).waitFor({ state: 'visible', timeout: 2500 }).catch(() => {})
      if (!(await selectedNodeComposer(win).isVisible().catch(() => false))) await node.click({ position: { x: 8, y: 8 } })
    }
    await expect(selectedNodeComposer(win), `${label}：选中后生成框没出来`).toBeVisible()
    if (await composerFooterReachable(win)) return
    if (step >= 6) throw new Error(`${label}：缩小 6 档后生成框底栏仍被盖住 / 在窗口外`)
    await canvasZoomStep(win, 'out', `${label}（底栏被盖住，缩小画布）`)
  }
}

/** 选中节点生成框底栏里的模型芯片（模型菜单的触发器）。 */
export function nodeModelTrigger(win) {
  return selectedNodeComposer(win).getByRole('button', { name: new RegExp(`^(${alternatives(['generationCommon.parameters.model'])})`) }).first()
}

/** 打开选中节点底栏的模型菜单（点模型芯片），等菜单出来。 */
export async function openNodeModelMenu(win, label = 'open node model menu') {
  await clickOrFail(nodeModelTrigger(win), label)
  await expect(win.getByRole('listbox').or(win.getByRole('menu')).first(), `${label}：点了模型芯片，菜单没出来`).toBeVisible()
}

/**
 * 开着的模型菜单里点「展开更多模型」，露出默认收起的行（`src/config/modelBoxDefaults.ts` 的 DEFAULT_COLLAPSED，没整理过模型框的人都收着）。
 * 没有「展开更多模型」这一行（整理过模型框 / 没有收起的行）就什么也不点。返回点没点。
 * 为什么要有：只看默认那一屏会把收起的现役模型当成「选不到 / 已下架」（2026-12-20 V-2084 误判 grok-imagine-1.5-video-apimart）。
 * 「管理显示与排序」是另一回事：钉在菜单底部、去设置页的入口，不展开收起的行。
 */
export async function expandModelMenuMore(win, label = 'expand model menu more') {
  const more = win.getByRole('listbox').filter({ visible: true }).locator('button[data-nomi-select-expand]')
  // 菜单已由 openNodeModelMenu 等到可见，行与「展开更多模型」同一次渲染出来——此刻看不见就是真没有，不等。
  if (!(await more.first().isVisible())) return false
  const proof = await proveProbe(more, `${label}：菜单末尾有「展开更多模型」`)
  await clickOrFail(more.first(), label)
  await expectAbsent(more, { provenBy: proof, message: `${label}：点了「展开更多模型」，收起的行展开、这一行消失` })
  return true
}

/** 打开选中节点底栏的参数面板（点那颗参数摘要 pill），等面板出来。 */
export async function openNodeParams(win, label = 'open node params') {
  const pill = selectedNodeComposer(win).locator('[data-parameter-summary]').first()
  await expect(pill, `${label}：底栏里没有参数摘要（这个模型没有可调参数，或还没选模型）`).toBeVisible()
  if ((await pill.getAttribute('aria-expanded')) !== 'true') await clickOrFail(pill, label)
  await expect(win.locator('[data-agent-parameter-panel]').first(), `${label}：点了参数摘要，面板没出来`).toBeVisible()
}

/**
 * 「现在在哪」一行字（只读，常驻驱动的 doctor / goto 回报用）：项目库 / 哪个工作区 / 画布或列表 / 设置开在哪个页签 / Agent 面板形态。
 * 只读外壳发的身份属性，不点任何东西。
 */
export async function describeShellLocation(win) {
  return win.evaluate(({ projectMenu, stage, settings, panel, collapsedEntry }) => {
    const visible = (el) => Boolean(el && el.getBoundingClientRect().width > 0)
    const parts = []
    const inProject = visible(document.querySelector(projectMenu))
    if (!inProject) parts.push('library')
    else {
      const current = document.querySelector(`${stage} [data-mode][aria-current="page"]`)
      parts.push(`project:${current?.getAttribute('data-mode') ?? '?'}`)
      const view = document.querySelector('[data-shell-topbar] [data-generation-view-switcher]')
      if (view) parts.push(`view:${view.getAttribute('data-generation-view-switcher')}`)
      if (visible(document.querySelector('.workbench-storyboard'))) parts.push('storyboard-editor')
      const selected = [...document.querySelectorAll('.react-flow__node.selected')].filter(visible).length
      if (selected) parts.push(`selected-nodes:${selected}`)
    }
    const dialog = document.querySelector(settings)
    if (visible(dialog)) parts.push(`settings:${dialog.querySelector('[data-settings-tab-id][aria-current="page"]')?.getAttribute('data-settings-tab-id') ?? '?'}`)
    if (visible(document.querySelector(panel))) parts.push('agent:panel')
    else if (visible(document.querySelector(collapsedEntry))) parts.push('agent:collapsed')
    return parts.join(' · ')
  }, { projectMenu: PROJECT_MENU, stage: STAGE_CENTER, settings: SETTINGS_DIALOG, panel: AGENT_PANEL, collapsedEntry: NOMI_ENTRY_COLLAPSED })
}

/**
 * 生成页顶栏里「画布 ↔ 列表」那一个图标切换（外壳 viewSwitcher 槽，紧挨「生成」）。
 * 走查切视图一律经这里，别自己按文案 / 图标猜：按钮上的 data-generation-view-switcher 写的是**当前**视图，
 * 图标和 aria-label 显示的是点了会去的那个。已经在目标视图就什么也不做。
 * @param {'canvas' | 'list'} to
 */
export async function switchGenerationView(win, to, label = `switch to ${to}`) {
  const button = win.locator('[data-shell-topbar] [data-generation-view-switcher]')
  await expect(button, `${label}：顶栏里没有「画布 ↔ 列表」切换（只有生成页有）`).toBeVisible()
  if ((await button.getAttribute('data-generation-view-switcher')) === to) return
  await clickOrFail(button, label)
  await expect(button, `${label}：点完还没切过去`).toHaveAttribute('data-generation-view-switcher', to)
}

// ── 全量体检补的到达出口（2026-12-05，tests/ux/fullcheck；只新增，上面已有出口一个字不动）───────────────────
// 「新手必会」功能里 goto 还到不了的几屏：随包片子、APIMart 接入页、出了图的节点、时间轴上有片段、花钱确认卡。
// 生成类出口只该在假供应商世界（ui.mjs up --vendor fake-apimart）里用：它们像用户一样点「生成」，真供应商下会花钱。

const FIRST_FILM_OPEN = '[data-first-film-open]'
const APIMART_AVAILABLE = '[data-model-home-available="apimart"]'
const APIMART_PAGE = '[data-apimart-connect-page]'
const SPEND_CONFIRM_ACTION = '[data-spend-confirm-action]'
const SPEND_CONFIRM = '[data-spend-confirm-action="confirm"]'
const NODE_RESULT_IMAGE = '.generation-canvas-v2-node[data-kind="image"] .generation-canvas-v2-node__preview img'
const NODE_TOOLBAR_TIMELINE = '[data-node-floating-toolbar] [data-toolbar-action="add-to-timeline"]'
const TIMELINE_CLIP = '[data-clip-id]'

/**
 * 在项目库里打开随包的那条片子。空库点首屏，有项目从右上问号重开。
 * 等到进了项目、停在预览。不在项目库就红。
 */
export async function openFirstFilm(win, label = 'open the bundled film') {
  await assertInLibrary(win, label)
  // 读完库再选入口，避免把加载中的空列表当成首启。
  const firstRun = win.locator(FIRST_FILM_OPEN)
  await expect(firstRun.or(win.locator('[data-project-card]')).first(), `${label}：首屏或已有项目没有出现`).toBeVisible()
  if (await firstRun.isVisible()) {
    await clickOrFail(firstRun, label)
  } else {
    const help = await openShellHelp(win, label)
    const tutorial = help.locator('[data-shell-help-tutorial]').first()
    await expect(tutorial, `${label}：首片必须在第一格`).toHaveAttribute('data-shell-help-tutorial', 'first-film')
    await clickOrFail(tutorial, label)
  }
  await expectProjectWorkspace(win, label)
  await expect(win.locator(`${STAGE_CENTER} [data-mode="preview"]`).first(), `${label}：点完没有停在预览`).toHaveAttribute('aria-current', 'page')
}

/**
 * 模型设置 → APIMart 接入页（首页「APIMart」那一行，只在还没有任何已接入账号时出现）。
 * 已经接过模型（例如假供应商世界）就没有这一行——红，并说清楚，不去点别的行冒充。
 */
export async function openApimartConnect(win, { label = 'open APIMart connect page', timeout } = {}) {
  const budget = timeout === undefined ? {} : { timeout }
  await openModelSettings(win, { label, timeout })
  const row = win.locator(APIMART_AVAILABLE).first()
  await expect(row, `${label}：模型设置首页没有「APIMart」接入行（已经接过模型时首页只列已接入的账号）`).toBeVisible(budget)
  await clickOrFail(row, label, budget)
  await expect(win.locator(APIMART_PAGE).first(), `${label}：点了 APIMart，接入页没出来`).toBeVisible(budget)
}

/**
 * 选中节点的生成框里写提示词、在模型菜单里选第一个能选的模型（不点生成）——像用户一样点，不调 store。
 * 返回生成框（调用方要点生成就点它的 `generate` 段）。
 */
export async function prepareSelectedNodeGeneration(win, { prompt, label = 'prepare generation on selected node' } = {}) {
  if (!prompt) throw new Error(`${label}：要给提示词`)
  const composer = selectedNodeComposer(win)
  await expect(composer, `${label}：没有选中的节点生成框`).toBeVisible()
  await composer.locator('[data-prompt-box] [contenteditable="true"]').first().fill(prompt)
  // 写入提示词可能把生成框再撑高一截、压进底部时间轴，必要时按真实缩放钮缩一档再开模型菜单。
  for (let step = 0; step < 6 && !(await composerFooterReachable(win)); step += 1) {
    await canvasZoomStep(win, 'out', `${label}（写完提示词后底栏落到遮挡区，缩小画布）`)
  }
  await openNodeModelMenu(win, `${label}（开模型菜单）`)
  // 只在看得见的那份菜单里挑：分镜表等处常驻着 0×0 的模型下拉（Mantine Combobox 不卸载），`.first()` 会落在那里
  // 等满超时（2026-12-05 第二段：storyboard 屏之后 goto spend-confirm / timeline 都卡在这一步）。
  await clickOrFail(win.locator('[role="option"]:not([aria-disabled="true"])').filter({ visible: true }).first(), `${label}（选菜单里第一个能选的模型）`)
  return composer
}

/**
 * 选中节点写提示词、选模型、点「生成」。单个节点由用户自己点生成**不弹**花钱确认卡（spendConfirmationRequirement，
 * 2026-09-25 拍板），所以出图用 confirmSpendAndWaitImage（卡出来才点）；要停在卡上走 openGroupSpendConfirm。
 */
export async function submitSelectedNodeGeneration(win, { prompt, label = 'submit generation on selected node' } = {}) {
  const composer = await prepareSelectedNodeGeneration(win, { prompt, label })
  const generate = composer.locator('[data-bar-segment="generate"]').first()
  await expect(generate, `${label}：选了模型以后「生成」还是不能点`).toBeEnabled()
  await clickOrFail(generate, label)
}

const SELECTION_TOOLBAR = '.generation-canvas-v2__selection-toolbar'
const SELECTION_GROUP = new RegExp(`^(${alternatives(['generationCommon.selection.group'])})$`)
const GROUP_FRAME = '[data-group-id][data-group-drag-surface="true"]'
const GROUP_TOOLBAR = '[data-group-toolbar="true"]'
const GROUP_GENERATE = new RegExp(`^(${alternatives(['generationCommon.canvas.group.toolbarGenerate'])})$`)

/**
 * 花钱确认卡只在「一下跑 ≥2 个」或 Agent 发起时出（spendConfirmationRequirement）。用户自己走得到的那条：
 * 画布上两个写好提示词、选好模型的图片节点 → ⌘A 全选 → 选区浮条「编组」→ 组工具条「生成整组」→ 卡出来。
 * 画布上已经有组框就先「适应视图」、点组框空白处选中它再点「生成整组」（goto 反复调用不越堆越多）。
 * 不点组框头的「生成全部」：1100×720 下组框头常在窗口外（2026-12-05 实测），组工具条跟着选中的组走。
 */
export async function openGroupSpendConfirm(win, { prompt, label = 'open group spend confirm' } = {}) {
  const frame = win.locator(GROUP_FRAME).first()
  if (!((await frame.count()) > 0)) {
    await selectOrAddCanvasNode(win, 'image', `${label}（第一个图片节点）`)
    await prepareSelectedNodeGeneration(win, { prompt, label: `${label}（第一个节点）` })
    await win.keyboard.press('Escape')
    const blankBeforeSecond = await findCanvasBlankPoint(win)
    if (blankBeforeSecond) await win.mouse.click(blankBeforeSecond.x, blankBeforeSecond.y)
    await addCanvasNode(win, 'image')
    const arrival = win.locator('button[data-canvas-arrival-hint]').first()
    if (await arrival.waitFor({ state: 'visible', timeout: 800 }).then(() => true, () => false)) {
      await arrival.click()
      await waitForCanvasViewportSettled(win)
    }
    await expect(selectedNodeComposer(win), `${label}：新加的图片节点没选中`).toBeVisible()
    for (let step = 0; step < 6 && !(await composerFooterReachable(win)); step += 1) {
      await canvasZoomStep(win, 'out', `${label}（第二个节点底栏被盖住，缩小画布）`)
    }
    await prepareSelectedNodeGeneration(win, { prompt, label: `${label}（第二个节点）` })
    await win.keyboard.press('Escape')
    const blankBeforeGroup = await findCanvasBlankPoint(win)
    if (blankBeforeGroup) await win.mouse.click(blankBeforeGroup.x, blankBeforeGroup.y)
    else await win.locator(CANVAS_NODE('image')).first().click({ position: { x: 8, y: 8 } })
    await win.keyboard.press('ControlOrMeta+a')
    const group = win.locator(SELECTION_TOOLBAR).getByRole('button', { name: SELECTION_GROUP }).first()
    await expect(group, `${label}：⌘A 全选后选区浮条上没有「编组」`).toBeVisible()
    await clickOrFail(group, `${label}（编组）`)
  }
  const toolbar = win.locator(GROUP_TOOLBAR).first()
  if (!(await toolbar.isVisible().catch(() => false))) {
    await canvasFitView(win, `${label}（适应视图，让组框整个露出来）`)
    const box = await frame.boundingBox()
    if (!box) throw new Error(`${label}：组框不在画面上`)
    await frame.click({ position: { x: 10, y: box.height - 10 } })
  }
  await expect(toolbar, `${label}：选中组以后组工具条没出来`).toBeVisible()
  const generate = toolbar.getByRole('button', { name: GROUP_GENERATE }).first()
  await expect(generate, `${label}：组工具条「生成整组」是灰的`).toBeEnabled()
  await clickOrFail(generate, `${label}（生成整组）`)
  await waitSpendConfirm(win, label)
}

/** 点了生成以后等花钱确认卡出来（卡上的取消 / 确认钮）。不出就红。 */
export async function waitSpendConfirm(win, label = 'wait spend confirm') {
  await expect(win.locator(SPEND_CONFIRM_ACTION).first(), `${label}：点了生成，花钱确认卡没出来`).toBeVisible()
}

/**
 * 点了生成以后：花钱确认卡出来就点「确认」（同一模型确认过以后可能不再问），再等图片节点上真出图（img 解码完）。
 * 只在假供应商世界用。
 */
export async function confirmSpendAndWaitImage(win, { label = 'confirm spend and wait image', timeout = DEFAULT_TIMEOUT_MS * 4 } = {}) {
  const confirm = win.locator(SPEND_CONFIRM).first()
  const image = win.locator(NODE_RESULT_IMAGE).first()
  await expect(confirm.or(image).first(), `${label}：点了生成，既没有花钱确认卡也没出图`).toBeVisible({ timeout })
  if (await confirm.isVisible().catch(() => false)) await clickOrFail(confirm, `${label}（花钱确认卡上的「确认」）`)
  await expect.poll(() => imageResultReady(win), { message: `${label}：节点上的图没解码出来`, timeout }).toBe(true)
}

const DECODED_RESULT_INDEX = (nodes) => nodes.findIndex((node) => {
  const img = node.querySelector('.generation-canvas-v2-node__preview img')
  return Boolean(img && img.complete && img.naturalWidth > 0)
})

/** 画布上有没有一个图片节点已经出了图（img 解码完；画布上有好几个图片节点时看任意一个，不只看第一个）。只读。 */
export async function imageResultReady(win) {
  return (await win.locator(CANVAS_NODE('image')).evaluateAll(DECODED_RESULT_INDEX).catch(() => -1)) >= 0
}

/** 画布上有没有某种节点（只看 DOM 里有没有，不管选没选中）。只读。 */
export async function canvasHasNode(win, kind) {
  return (await win.locator(CANVAS_NODE(kind)).count()) > 0
}

/** 等画布上任一图片节点出图（img 解码完），等满 `timeout` 还没有就返回 false（不红：调用方自己决定要不要另起一次生成）。 */
export async function waitImageResult(win, { timeout = 20_000 } = {}) {
  return expect.poll(() => imageResultReady(win), { timeout }).toBe(true).then(() => true, () => false)
}

/** 出了图的图片节点上点「加到时间轴」（节点浮条上那颗；点一下加到播放头处）。浮条没出来就先点一下节点。 */
export async function addSelectedResultToTimeline(win, label = 'add result to timeline') {
  const button = win.locator(NODE_TOOLBAR_TIMELINE).first()
  if (!(await button.isVisible().catch(() => false))) await win.locator(CANVAS_NODE('image')).first().click({ position: { x: 8, y: 8 } })
  await clickOrFail(button, label)
}

/** 时间轴上的第一个片段（只返回定位器）。 */
export function timelineClip(win) {
  // 页里还可能有看不见的 [data-clip-id]（画布上剪辑节点的小时间轴等），只认看得见的那条（2026-12-05：.first() 落在看不见的上，判成「没片段」）。
  return win.locator(TIMELINE_CLIP).filter({ visible: true }).first()
}

/** 时间轴上有没有片段：切页后时间轴要渲染一会儿，等到 `timeout` 还没有才算没有。只读。 */
export async function timelineHasClip(win, { timeout = 3000 } = {}) {
  return timelineClip(win).waitFor({ state: 'visible', timeout }).then(() => true, () => false)
}

/**
 * 画布切回「分镜」分类（目录抽屉里 `data-category-id="shots"`）。目录里点了角色 / 场景 / 道具 / 声音，画布就只显示那一类，
 * 分镜里出了图的节点不在画布上（2026-12-05 全量体检冒烟：点「场景」后 goto canvas-result 回不来）。已经在分镜就只开关一下目录。
 */
export async function returnToShotsCategory(win, label = 'return to shots category') {
  await openRailDrawer(win, 'catalog', `${label}（开目录）`)
  const shots = railDrawer(win, 'catalog').locator('[data-category-id="shots"]').first()
  await expect(shots, `${label}：目录里没有「分镜」分类行`).toBeVisible()
  // 点一个展开着的分类行只收起、不切（CategoryTree.handleCategoryRowClick：只有「这一下是展开」才切画布），所以最多点两下。
  for (let attempt = 0; attempt < 2 && (await shots.getAttribute('data-active')) !== 'true'; attempt += 1) await clickOrFail(shots, label)
  await expect(shots, `${label}：点了两下「分镜」仍没切过去`).toHaveAttribute('data-active', 'true')
  await closeRailDrawer(win, 'catalog', `${label}（收目录）`)
}

/**
 * 画布上已经出了图的图片节点：点它左上角选中，等节点浮条出来（不要求生成框底栏够得着——
 * 时间轴展开时底栏会被盖住，选中出了图的节点只为露浮条）。没有出了图的节点就红。
 * 整组选中时点组里的节点仍是选着组（2026-12-05 实测）：浮条没出来就像人一样点画布空白处取消选择，再点一次节点
 * （出口里按 Esc 三次都没取消掉组选择，原因没查，所以不用 Esc）。
 */
export async function selectImageResultNode(win, label = 'select image result node') {
  await expect.poll(() => imageResultReady(win), { message: `${label}：画布上没有出了图的图片节点` }).toBe(true)
  const index = await win.locator(CANVAS_NODE('image')).evaluateAll(DECODED_RESULT_INDEX)
  const node = win.locator(CANVAS_NODE('image')).nth(Math.max(index, 0))
  const toolbar = win.locator('[data-node-floating-toolbar]').first()
  await node.click({ position: { x: 8, y: 8 } })
  if (await toolbar.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) return
  const blank = await findCanvasBlankPoint(win)
  if (!blank) throw new Error(`${label}：点了节点浮条没出来，画布上也找不到空白处来取消选择`)
  await win.mouse.click(blank.x, blank.y)
  await node.click({ position: { x: 8, y: 8 } })
  await expect(toolbar, `${label}：取消选择后再点出了图的节点，浮条还是没出来`).toBeVisible()
}

/** 右键时间轴上的第一个片段，等右键菜单出来。没有片段就红。 */
export async function openTimelineClipMenu(win, label = 'open timeline clip menu') {
  await expect(timelineClip(win), `${label}：时间轴上没有片段`).toBeVisible()
  await clickOrFail(timelineClip(win), label, { button: 'right' })
  await expect(win.getByRole('menu').first(), `${label}：右键片段，菜单没出来`).toBeVisible()
}

/**
 * 创作页落在文稿编辑器上（`data-creation-editor`）：开着的是分镜编辑器（之前点过方案行）就点它底栏的「返回原稿」——
 * 那颗钮清掉当前方案、回到创作文稿（StoryboardPlanEditor onBack）。已经在文稿编辑器上就什么也不做。
 * 不点左栏的文稿行（那是 `_creationResourceTree.mjs` 的事）。2026-12-05 全量体检：探查器点了文稿抽屉里的方案行，
 * 之后回到创作页全是分镜编辑器，文稿工具条（加粗 / 标题 / 撤销…）27 项没点到。
 */
export async function showCreationDocument(win, label = 'show creation document') {
  const editor = win.locator('[data-creation-editor="true"]:visible').first()
  if (await editor.isVisible().catch(() => false)) return
  const back = win.locator('[data-storyboard-plan-header="true"]:visible').getByRole('button', { name: new RegExp(`^(${alternatives(['storyboardEditor.backToCreation'])})$`) }).first()
  await clickOrFail(back, `${label}：点分镜编辑器底栏「返回原稿」`)
  await expect(editor, `${label}：点了「返回原稿」，文稿编辑器没出来`).toBeVisible()
}

/**
 * 生成页底部时间轴收成一条（`data-timeline-strip`）。开合是整个窗口共用的（workbenchStoreLifetime），不跟项目走；
 * 1100×720 下展开的时间轴盖住生成框底栏。2026-12-05 全量体检：goto timeline 在新项目里先切预览、再回生成页，
 * 时间轴是展开的，选节点时底栏够不着。已经收着（或这一页没有时间轴）就什么也不做。
 */
export async function collapseGenerationTimeline(win, label = 'collapse generation timeline') {
  const collapse = win.locator('[data-timeline-collapse="true"]:visible').first()
  if (!(await collapse.isVisible().catch(() => false))) return
  await clickOrFail(collapse, `${label}：点时间轴「收起」`)
  await expect(win.locator('[data-timeline-strip]:visible').first(), `${label}：点了「收起」，时间轴没收成一条`).toBeVisible()
}
