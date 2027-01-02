import { makeTempDir } from '../../scripts/_test-temp.mjs'
// Shared, isolated Electron setup for the pi cutover's real user-task walks.
// Business actions stay in the walks: this file only launches, observes and records.
import fs from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { descendantPids, launchNomiApp, repoRoot } from './_launchApp.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { clickOrFail, DEFAULT_TIMEOUT_MS, expect, screenshotSettled } from './_assert.mjs'
import { AGENT_PANEL, COLLAPSED_SHELL, COLLAPSE_BUTTON, NOMI_ENTRY_COLLAPSED, ensureAgentPanelOpen, newProjectEntry } from './_shell.mjs'
import { createAgentRuntimeFixture, FIXTURE_APIMART_API_KEY, FIXTURE_NON_APIMART_VENDOR, FIXTURE_TEXT_MODEL, FIXTURE_VENDOR, flattenRequestText } from './agent-runtime-fixture.mjs'
import { require as tsxRequire } from 'tsx/cjs/api'

const { LANE_MODEL_TOOL_CATALOG, LANE_DEFERRED_TOOL_CATALOG } = tsxRequire('../../electron/agentLane/laneToolCatalog.ts', import.meta.url)
const { laneCodingToolNames } = tsxRequire('../../electron/agentLane/laneCodingTools.mts', import.meta.url)

// ── 面板选择器：v4 契约的**唯一**一份 ────────────────────────────────────────
//
// 2026-09-06 常驻面板换成 v4 积木（`src/workbench/ai/v4/`）之后，面板内部一律 `data-v4-*`；
// 只有外壳那几个 `data-agent-*` 留着（它们标的是「哪一面的常驻面板」，不是长相）。
// 走查里**禁止再手抄这些串**——2026-09-05 那次「面板没渲染」其实是选择器过期
// （docs/lessons/dead-selector-lies-both-ways.md），一处失效同时造假红和假绿。

/** 外壳：仍然由 ProjectAgentResidentShell 自己发的三个身份属性。外壳位置（展开 / 收起 / 叫回钮）的唯一定义在 `_shell.mjs`，这里只再导出。 */
export { AGENT_PANEL, COLLAPSE_BUTTON, COLLAPSED_SHELL }
export const CREATION_PANEL = `${AGENT_PANEL}[data-agent-surface="creation"]`
export const CANVAS_PANEL = `${AGENT_PANEL}[data-agent-surface="generation"]`
export const PREVIEW_PANEL = `${AGENT_PANEL}[data-agent-surface="preview"]`
export const STORYBOARD_PANEL = `${AGENT_PANEL}[data-agent-surface="storyboard"]`
/**
 * 收起后叫回 Nomi 的唯一入口 = 收着时的顶栏 Nomi 入口（NomiEntryTopbar 板 nomi-entry，2026-11-22 取代内容区右下的小球；定义在 `_shell.mjs`）。
 * 都不会自己弹开。入口上的走查锚：`data-status` = idle / unread / running / done / failed；`data-shape` = face / capsule（「等你确认 N」）；
 * `data-pending` = 待确认条数。
 */
export const COLLAPSED_DOCK = NOMI_ENTRY_COLLAPSED
/** 面板级错误带（外壳渲染，不在 v4 积木里）。 */
export const PANEL_ERROR = '[data-agent-error="true"]'
export const THREAD_MENU = '[data-agent-thread-menu="true"]'
/**
 * 对话列表里「一条对话」那一行，值是它的 laneName（main = 项目自带的第一条）。行上写的名字是创作者说的第一句话，
 * 换一句就变，所以认行不认字。删掉还能撤的那几秒，这一行原地换成 THREAD_DELETED。
 */
export const THREAD_ROW = `${THREAD_MENU} [data-agent-thread-row]`
export const threadRow = (laneName) => `${THREAD_MENU} [data-agent-thread-row="${laneName}"]`
export const THREAD_DELETED = `${THREAD_MENU} [data-agent-thread-deleted]`

/**
 * 创作文档的正文。认的是编辑器自带的 `data-creation-editor` 锚，不是无障碍名：无障碍名跟着界面语言变
 * （「创作文档编辑区」/「Creation document editor」），按中文写死时英文那一遍等 30 秒落空（2026-11-12）。
 */
export const DOCUMENT = '[data-creation-editor="true"] .tiptap[contenteditable="true"]'

/** v4 面板本体与对话流。 */
export const V4_PANEL = '[data-v4-panel="true"]'
export const V4_FLOW = '[data-v4-flow="true"]'

/** 对话流里的 8 个积木（`data-v4-block`）。 */
export const USER_BUBBLE = '[data-v4-block="user"]'
export const ASSISTANT_MESSAGE = '[data-v4-block="assistant"]'
export const THINKING_LINE = '[data-v4-block="thinking"]'
/** 需要独立主目录的走查同时隔离 Windows 和 XDG 路径。启动器仍逐个检查真实宿主。 */
export function isolatedRuntimeHome() {
  const home = makeTempDir('nomi-pi-runtime-home-')
  return { HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), XDG_CONFIG_HOME: path.join(home, '.config') }
}

export const TOOL_RECEIPT = '[data-v4-block="tool"]'
export const TOOL_GROUP = '[data-v4-block="tool-group"]'
/** 已落定、仍未解决且有原因的失败独占一行。已纠正的尝试仍可留在普通工具组里。 */
export const FAILED_TOOL = `${TOOL_RECEIPT}[data-v4-tool-failed="true"][data-status="output-error"]`
/** 没做成的那一步自己那一行上写的原因：写全、只写一次。 */
export const TOOL_ERROR = '[data-v4-tool-reason]'

/** 剪辑页收起成功过程；真实失败、已派发但待核对的写入各自保留原句。 */
export async function expectPreviewExportFailure(panel, { label, sentence, retry, pending = [] }) {
  const flow = panel.locator(V4_FLOW)
  const rows = flow.locator(TOOL_RECEIPT).filter({ has: panel.page().locator(TOOL_ERROR) })
  const expected = [sentence, ...pending]
  await expect(flow.locator(TOOL_ERROR), '原失败及逐次待核对的写入各留一条原因').toHaveCount(expected.length)
  await expect(rows).toHaveCount(expected.length)
  for (const [index, text] of expected.entries()) {
    const row = rows.nth(index)
    await expect(row).toHaveAttribute('data-status', 'output-error')
    await expect(row.getByText(label, { exact: true })).toBeVisible()
    const reason = row.locator(TOOL_ERROR)
    await expect(reason).toBeVisible()
    await expect.poll(() => reason.innerText(), { message: index ? '停止后明确提示核对结果' : '保留本次导出给模型的完整原因' }).toBe(text)
    const action = row.getByRole('button', { name: retry, exact: true })
    await expect(action).toBeVisible()
    await expect(action).toBeEnabled()
  }
}

/**
 * 过程行：一段工作（工具调用 + 思考）折成的那一块 `<details>`，**默认收起**
 * （33b30b851，2026-09-09「One process per work stretch」——单个工具调用也折）。
 * 收据（`TOOL_RECEIPT`）和它行尾那颗「撤销」都住在里面：收起时它们在 DOM 里却不可见，
 * 于是 `toBeVisible` 等满超时、`getByRole` 找不到按钮，而「看不到撤销钮」那类断言恒真（假绿）。
 * 要看收据，先像用户那样点开它（`openProcess`）。
 */
export const PROCESS = '[data-v4-block="process"]'
export const ERROR_BAR = '[data-v4-block="errorbar"]'
export const QUEUE = '[data-v4-block="queue"]'
export const QUEUE_ROW = `${QUEUE} > div[data-status]`
export const CONTEXT_RING = '[data-v4-control="context"]'
/** 还没说过话的新对话：纸人站在输入框上（画布空着时只有它，上面什么都不写）。 */
export const EMPTY_STATE = '[data-v4-panel-greeting]'
/** 新对话上面那一格：第一次打开的三条短片（有镜头时是空的）。`data-v4-starter`：短片那颗往输入框里填一句话；输入框上下一步卡的蓝钮直接做。 */
export const EMPTY_CONTENT = '[data-v4-block="empty"]'
export const EMPTY_STARTER = '[data-v4-starter]'

/**
 * 待批准的操作卡 = 介入槽。v4 里它**只有一个**（`primaryPending`），永远在 composer 正上方；
 * 「还有 N 条」写在槽头，不再是一叠卡。`data-kind` 分档：
 * `approval-reversible` / `approval-irreversible` / `spend` / `question` / `plan` / `credential`。
 */
export const APPROVAL_CARD = '[data-v4-block="intervention"]'
export const INTERVENTION_CONFIRM = '[data-v4-control="confirm"]'
/**
 * 卡上的否定动作。2026-09-22 换壳时锚点从 `reject` 改成 `slot-dismiss`；2026-10-07 起它是决定栏里
 * 的**文字按钮「取消」**（右组最左，主动作左边），右上角不再有 ×（反问卡除外，它自己的壳还有 ×）。
 * 常量在这里改一次，全部走查跟着走（这就是它当初被抽成常量的理由）。
 */
export const INTERVENTION_REJECT = '[data-v4-control="slot-dismiss"]'
export const INTERVENTION_CONFIRM_REJECT = '[data-v4-control="confirm-reject"]'
export const INTERVENTION_ESCALATE = '[data-v4-control="escalate"]'

/** composer 与它底栏的五个控件。发送与停止是**同一颗钮**（`send`），由 aria-label 区分。 */
export const COMPOSER = '[data-v4-block="composer"]'
export const COMPOSER_INPUT = '[data-v4-control="input"]'
export const COMPOSER_SEND = '[data-v4-control="send"]'

/**
 * 读 / 断言 Agent 输入框此刻**画给人看的**占位提示。输入框是 TipTap 富文本编辑器（PromptEditor），没有 `placeholder`
 * 属性：`toHaveAttribute('placeholder', …)` 读到 null（10-12 换形态后，短片走查的运行中那一句每晚红在这）。
 * 占位的真实长相：Placeholder 扩展只在编辑器**空着**时给那个空段落挂 `is-editor-empty` + `data-placeholder`，
 * 再由 CSS `::before { content: attr(data-placeholder) }` 画出来（`src/workbench/assets/tiptapPlaceholderClasses.ts`）。
 * 这里读空段落 `::before` 算出来的 content，也就是用户眼睛看到的那句：框里有字（占位不画）、样式丢了（属性在、字画不出来）
 * 都读到 null——只读属性会在后一种坏法下仍然绿。读到的是哪句话由调用方按词典键给，这里不抄任何一句文案。
 * 这两个是读占位的**唯一**出口：check-walkthroughs 的 composer-input-read 规则拦按 `placeholder` 属性读 Agent 输入框的写法。
 */
export async function composerPlaceholder(input) {
  return input.evaluate((el) => {
    const empty = el.querySelector('.is-editor-empty')
    if (!empty) return null
    const painted = getComputedStyle(empty, '::before').content
    return /^(["']).*\1$/.test(painted) ? painted.slice(1, -1) : null
  })
}
export async function expectComposerPlaceholder(input, text, message) {
  await expect.poll(() => composerPlaceholder(input), { message, timeout: DEFAULT_TIMEOUT_MS }).toBe(text)
}

/**
 * 读 / 断言 Agent 输入框里的字。输入框是富文本编辑器（PromptEditor，句中能插参考缩略图），不是 input / textarea：
 * toHaveValue / inputValue 会报 "Not an input element"。走查读它的字只走这两个出口（check:walkthroughs 的
 * composer-input-read 规则拦直接读）；写字用 locator.fill / pressSequentially（编辑器上照常可用）。
 */
export async function composerText(input) {
  const raw = await input.evaluate((el) => ('value' in el && typeof el.value === 'string' ? el.value : el.innerText))
  return raw.replace(/\n$/, '')
}
export async function expectComposerText(input, text, message) {
  await expect.poll(() => composerText(input), { message, timeout: DEFAULT_TIMEOUT_MS }).toBe(text)
}
/**
 * 清空 Agent 输入框 / 富文本编辑器：聚焦后全选再删，和真人清法一样（快捷键按平台取，ControlOrMeta）。
 * 不要对它们 `.fill('')`：Playwright 的 fill 只在 DOM 里选中全部，ProseMirror 自己的选区可能还停在句末，删除被吞、
 * 原句留着（#1359 验收红在这，时灵时不灵，main 上也复现）。门岗：check-walkthroughs 的 composer-input-read 拦这种写法。
 */
export async function clearComposerText(input) {
  await input.press('ControlOrMeta+A')
  await input.press('Backspace')
  await expectComposerText(input, '', '清空 Agent 输入框没清掉')
}
/**
 * 焦点在 `scope` 这块面板的 Agent 输入框里：按 composer 自己的锚点 + 富文本编辑器（contenteditable）判，不按标签名——
 * 输入框换过形态（textarea → PromptEditor），按 TEXTAREA 判的走查从那天起每晚红（docs/fixes/2026-10-27-agent-composer-focus.root-cause.json）。
 */
export async function expectComposerFocused(page, scope, message, timeout = DEFAULT_TIMEOUT_MS) {
  await expect.poll(() => page.evaluate(({ panel, input }) => {
    const active = document.activeElement
    return active instanceof HTMLElement && active.isContentEditable && active.matches(input) && Boolean(active.closest(panel))
  }, { panel: scope, input: `${COMPOSER} ${COMPOSER_INPUT}` }), { message, timeout }).toBe(true)
}
/** 运行中那颗钮就是 `send`：`data-mode="running"` 时它是停止。别再找第二个 `stop` 挂点。 */
export const COMPOSER_STOP = `${COMPOSER}[data-mode="running"] ${COMPOSER_SEND}`
export const COMPOSER_ADD_FILE = '[data-v4-control="add-file"]'
export const COMPOSER_MODEL = '[data-v4-control="model"]'
export const COMPOSER_SKILL = '[data-v4-control="skill"]'
export const COMPOSER_PERMISSION = '[data-v4-control="permission"]'
export const COMPOSER_CHIP = '[data-v4-chip]'

/** 弹层：一次只开一个。权限档在 `permission` 弹层里，`[data-tier][data-active]`。 */
export const MODEL_POPOVER = '[data-v4-popover="model"]'
// BodyPortal mounts outside the panel. Verify the focused editor owns this list.
export async function agentSlashMenu(scope, query = '') {
  const input = scope.locator(COMPOSER_INPUT + ':focus')
  const page = input.page()
  const menu = page.locator('[data-v4-popover="skill"]')
  await expect(menu).toBeVisible()
  await expect(input).toHaveAttribute('aria-controls', /.+/)
  await expect(menu.getByRole('listbox')).toHaveAttribute('id', await input.getAttribute('aria-controls'))
  if (query) await page.keyboard.insertText(query)
  return menu
}

export const PERMISSION_POPOVER = '[data-v4-popover="permission"]'
export const permissionTier = (tier) => `${PERMISSION_POPOVER} [data-tier="${tier}"]`
/** 「直接生成」开着的记号：输入框那颗钮上写着字（没有别的提醒条）。 */
export const DIRECT_TIER_ON = `${COMPOSER}[data-approval-mode="direct"] ${COMPOSER_PERMISSION}`

/** 真人切到「直接生成」：点那颗手图标 → 点那一行。点一下就切，没有第二张卡。 */
export async function switchToDirectTier(panel) {
  await clickOrFail(panel.locator(COMPOSER_PERMISSION), '权限档选择器')
  await expect(panel.locator(PERMISSION_POPOVER)).toBeVisible()
  await clickOrFail(panel.locator(permissionTier('direct')), '点「直接生成」')
  await expect(panel.locator(DIRECT_TIER_ON), '点一下就切到「直接生成」').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
}

/** 头部两个图标钮。 */
export const HISTORY_BUTTON = '[data-v4-control="history"]'

/** The real desktop assembly publishes domain and native schemas from the first request. */
export function residentToolNames() {
  return [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG].map(tool => tool.name)
    .concat([...laneCodingToolNames(), 'list_models', 'nomi_request_tools']).sort()
}

export function toolNames(body) {
  return (body.tools ?? []).map((tool) => tool.function.name).sort()
}

export function hasToolResult(body, id) {
  return (body.messages ?? []).some((message) => message.role === 'tool' && message.tool_call_id === id)
}

/**
 * 像人一样把一张待决的报价卡关掉：点 ×，卡要是先问一句「改的内容会一起丢」就再点确认。
 *
 * 2026-09-22 裁决 A 之后 `generate` 的回合**挂在这张卡上等用户**；一条走查要是看完卡就走，
 * 那个回合永远不结束，夹具里那条「回合收尾」的期望也就永远没人消费。看完就该答——真人也是。
 */
export async function closeSpendCard(card, label = '关掉这张报价卡') {
  const confirm = card.locator(INTERVENTION_CONFIRM_REJECT)
  if (!(await confirm.isVisible().catch(() => false))) await clickOrFail(card.locator(INTERVENTION_REJECT), label)
  if (await confirm.isVisible().catch(() => false)) await clickOrFail(confirm, `${label}（确认）`)
}

/**
 * One I/O safety bound, not a polling/sleep-based completion signal.
 * `bound` 默认 60 秒；一步的工作量随数据变大时（33 镜的草稿要落 33 个节点）由调用方按 `stationTimeout` 给。
 */
export async function recorded(promise, label, bound = 60_000) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), bound)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function stopRuntimeApp(app) {
  const child = app.process()
  const exited = () => child.exitCode !== null || child.signalCode !== null
  try {
    await recorded(app.close(), 'the actual Electron process to close')
    expect(exited(), 'Cold restoration requires a terminated process, not a page reload').toBe(true)
  } catch (error) {
    if (!exited()) {
      // Only the child this walk launched. Never kill by name or touch another Nomi instance.
      const exit = once(child, 'exit', { signal: AbortSignal.timeout(5_000) })
      void exit.catch(() => {}) // Observe cancellation even if kill itself throws.
      try {
        if (!child.kill('SIGKILL')) throw new Error('Could not terminate the owned Electron process', { cause: error })
        await exit
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Electron close and owned-process cleanup failed', { cause: cleanupError })
      }
    }
    throw error
  }
}

/**
 * 走查手上那一个 App 的关。
 * - 关在路上时再调（付费演练的网闸先发起关 App、不等它，finish 收尾再调一次）拿到的是同一个 promise：
 *   等那一次关完，不把「正在关」当成「已经关了」。12-17 两晚演练就是第二次调直接返回，收尾删副本时 App 还在写。
 * - 每次关之前拍下进程树（主进程 + 子孙 pid）记进 trees：主进程一退，子孙就过继给 init，事后按父子关系找不回来。
 *   付费走查删隔离副本之前按它等树退干净（_paidRun.mjs 的 envKeyTeardown）。
 */
export function createAppCloser({ stop = stopRuntimeApp, treeOf = (pid) => [pid, ...descendantPids(pid)] } = {}) {
  const trees = []
  let stopping = null
  function close(app) {
    if (!app) return stopping ?? Promise.resolve()
    let pid
    try { pid = app.process()?.pid } catch { pid = undefined }
    if (pid) trees.push(treeOf(pid))
    stopping = stop(app).finally(() => { stopping = null })
    return stopping
  }
  return { trees, close }
}

export async function finalizeRuntimeWalk(report, { error, result, cleanup = [], collect } = {}) {
  const failures = error ? [error] : []
  for (const action of cleanup) {
    try { await action() } catch (cleanupError) { failures.push(cleanupError) }
  }
  try { Object.assign(report, await collect?.()) } catch (evidenceError) { failures.push(evidenceError) }
  report.result = failures.length ? 'failed' : (result ?? 'passed')
  report.error = failures.length ? failures.map((failure) => failure instanceof Error ? failure.stack : String(failure)).join('\n\n') : undefined
  if (failures.length) process.exitCode = 1
  fs.writeFileSync(path.join(report.outputDir, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  return report
}

export async function readProject(win, projectId) {
  return win.evaluate((id) => window.nomiDesktop.projects.readAsync(id), projectId)
}

/**
 * Read back the active document without hiding the persisted schema version.
 * The legacy field remains readable for old projects, but current journeys must
 * prove that the writer emits the multi-document shape.
 */
export function readPersistedWorkbenchDocument(record) {
  const payload = record && typeof record === 'object' && record.payload && typeof record.payload === 'object'
    ? record.payload
    : null
  if (payload && Array.isArray(payload.workbenchDocuments)) {
    const activeDocumentId = typeof payload.activeDocumentId === 'string' ? payload.activeDocumentId : ''
    const document = payload.workbenchDocuments.find((item) => item && item.id === activeDocumentId)
    return document ? { schema: 'multi', document } : { schema: 'missing', document: null }
  }
  if (payload && payload.workbenchDocument && typeof payload.workbenchDocument === 'object') {
    return { schema: 'legacy', document: payload.workbenchDocument }
  }
  return { schema: 'missing', document: null }
}

export function requireCurrentPersistedWorkbenchDocument(record) {
  const readback = readPersistedWorkbenchDocument(record)
  if (readback.schema !== 'multi') {
    const detail = readback.schema === 'legacy'
      ? 'legacy workbenchDocument was readable but is not an acceptable current-writer result'
      : 'no supported persisted workbench document was readable'
    throw new Error(`Current multi-document persistence evidence missing: ${detail}`)
  }
  return readback.document
}

export function readProjectAgentProposalReceipt(projectRoot) {
  const receiptFile = path.join(projectRoot, '.nomi', 'project-agent-proposal-receipt.json')
  if (!fs.existsSync(receiptFile)) return null
  return JSON.parse(fs.readFileSync(receiptFile, 'utf8'))
}

/**
 * 「这一轮说完了」的判定源（v4）。
 *
 * ⚠️ `_assert.mjs` 的 `waitForTurnIdle` 找的是 aria-label 为「停止生成」的钮——那是**旧面板**
 * 的字；v4 那颗钮叫「停止」（`agentPanelV4.stop`），两者对不上。所以这里不按可见文字判，
 * 按 composer 的 `data-mode` 判：`running` 出现（起飞）→ 消失（落地）。文案改了判定源不该失效。
 *
 * 别再用「气泡文本连续几次不变」——pending 态的助手块本来就没有文字，
 * 模型还没吐第一个字判据就满足了（2026-08-18 那次栽的坑）。
 */
export async function waitForV4TurnIdle(win, { panel = AGENT_PANEL, startTimeout = 20_000, doneTimeout = 240_000, settledBy } = {}) {
  const running = win.locator(`${panel} ${COMPOSER}[data-mode="running"]`).first()
  if (settledBy) {
    // 起飞已经由**别的**判据证明过了（通常是「出站请求到了 loopback」），这里只等落地。
    //
    // 为什么要这条分支：loopback 回得比一次断言轮询还快，回合可能在 Playwright 采到
    // 第一帧之前就已经结束——那时 `data-mode="running"` 从头到尾没被观测到，
    // 「没起飞」这条报红说的是仪器没跟上，不是产品没跑。
    // 而这时**不能**只 `toBeHidden`：它本来就是 hidden，会立刻通过（`expectAbsent` 那类假绿）。
    // 所以落地必须由调用方给一个**阳性**信号：这一轮真正产出的那个东西。
    await expect(settledBy, '这一轮没落地：产出迟迟没出现').toBeVisible({ timeout: doneTimeout })
    await expect(running, '这一轮没落地：composer 迟迟不退出运行态').toBeHidden({ timeout: doneTimeout })
    return
  }
  await expect(running, '这一轮没起飞：点了发送但 composer 始终没进入运行态').toBeVisible({ timeout: startTimeout })
  await expect(running, '这一轮没落地：composer 迟迟不退出运行态').toBeHidden({ timeout: doneTimeout })
}

/** 展开常驻面板（点顶栏 Nomi 入口；怎么点、点哪里归 `_shell.mjs`）。 */
export async function expandResidentPanel(win) {
  await ensureAgentPanelOpen(win)
  await expect(win.locator(`${AGENT_PANEL} ${COMPOSER}`).first()).toBeVisible()
}

/**
 * 选模型（2026-12-13 Option M1 单层分签弹层）。
 * 开弹层默认落在「对话」分签，模型选项直接在弹层列表里点击，无二级 NomiSelect 嵌套下拉。
 * 目录 >8 时弹层带内联搜索框，先过滤再点保证可见。
 */
export async function chooseAssistantModel(win, modelLabel, panel = CREATION_PANEL) {
  await clickOrFail(win.locator(`${panel} ${COMPOSER_MODEL}`), '当前 Agent 模型选择器')
  const popover = win.locator(`${panel} ${MODEL_POPOVER}`)
  await expect(popover).toBeVisible()
  const chatTab = popover.locator('[role="tab"][data-v4-model-tab="chat"]').first()
  if (await chatTab.count() && (await chatTab.getAttribute('aria-selected')) !== 'true') {
    await clickOrFail(chatTab, '对话分签')
  }
  const search = popover.locator('[data-v4-model-search="true"] input').first()
  if (await search.isVisible().catch(() => false)) {
    await search.fill(modelLabel)
  }
  const option = popover.locator('[role="listbox"] [role="option"]')
    .filter({ has: win.locator('[data-v4-model-option-label]').filter({ hasText: new RegExp(escapeForRegExp(modelLabel)) }) })
    .first()
  await clickOrFail(option, `当前 Agent 文本模型 ${modelLabel}`)
}

/**
 * 选推理档（2026-12-05 方案 A + 2026-12-13 M1 内联分段胶囊）。
 * 路径照创作者：开模型弹层（对话分签）→ 顶部「推理深度」胶囊一键直选 → 读回模型钮上的档位。
 * 模型不支持档位时没有「推理」这一行——那是失败，不是跳过。`snap` 在点击前调一次留图。
 */
export async function chooseThinkingLevel(win, level, { panel = CREATION_PANEL, locale = 'zh-CN', snap } = {}) {
  const { uiText } = await import('./full-walk/invariants.mjs')
  const trigger = win.locator(`${panel} ${COMPOSER_MODEL}`)
  const popover = win.locator(`${panel} ${MODEL_POPOVER}`)
  if (!(await popover.isVisible().catch(() => false))) await clickOrFail(trigger, '当前 Agent 模型选择器')
  await expect(popover).toBeVisible()
  const chatTab = popover.locator('[role="tab"][data-v4-model-tab="chat"]').first()
  if (await chatTab.count() && (await chatTab.getAttribute('aria-selected')) !== 'true') {
    await clickOrFail(chatTab, '对话分签')
  }
  const row = popover.locator('[data-board="agent.model-menu.reasoning-row"]')
  await expect(row, '这个模型没有可选的推理档（模型菜单里没有「推理」那一行）').toBeVisible()
  const label = uiText(locale, `agentPanelV4.thinkingLevels.${level}`)
  const option = row.locator(`[role="radio"][data-v4-thinking-option="${level}"]`).first()
  await expect(option, `推理档表里没有「${label}」`).toBeVisible()
  if (snap) await snap()
  await clickOrFail(option, `推理档位 ${label}`)
  const shown = await trigger.getAttribute('data-thinking-level')
  if ((shown ?? 'off') !== level) throw new Error(`选了 ${level}，模型钮上读回 ${shown ?? '（没有档位）'}`)
  await win.keyboard.press('Escape')
  return shown
}

/** Playwright 的 name 正则要吃字面量文本，模型名里可能有 `.` `(` 之类。 */
export function escapeForRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 收起的过程行上写的「哪一步没成」（`agentPanelV4.processFailed`）；红条和重来在点开以后。 */
export const PROCESS_FAILED = '[data-v4-process-failed]'

/** 点开一块收起的过程行（见 `PROCESS`）。已经开着就不动它——再点一下是把它合上。 */
export async function openProcess(process, label = '展开运行过程') {
  await expect(process, '这一轮没有留下过程行').toBeVisible()
  if (await process.getAttribute('open') === null) await clickOrFail(process.locator(':scope > summary'), label)
  await expect(process, `${label}：点了没展开`).toHaveAttribute('open', '')
}

export async function openCanvas(win) {
  // 导航钮的可见名跟界面语言走（i18n 把当前语言同步到 document 的 lang）：只认中文「生成」的话，切到英文再开画布就点不到。
  const lang = await win.evaluate(() => document.documentElement.lang)
  await clickOrFail(win.getByRole('button', { name: String(lang).startsWith('en') ? 'Generate' : '生成', exact: true }), '生成工作区')
  await expect(win.locator('.generation-canvas-v2__stage')).toBeVisible()
  // Host cutover retired the in-canvas assistant panel; the project Agent now lives in the
  // ResidentShell dock, resident by default since 2026-09-05.
  await expandResidentPanel(win)
  await expect(win.locator(`${CANVAS_PANEL} ${COMPOSER}`)).toBeVisible()
}

async function sendThrough(win, panel, text, label) {
  const input = win.locator(`${panel} ${COMPOSER_INPUT}`)
  await expect(input).toBeVisible()
  await input.fill(text)
  // 运行中空框是停止，等草稿生效、按钮切回发送再点。
  await clickOrFail(win.locator(`${panel} ${COMPOSER_SEND}[data-v4-send-intent="send"]`), label, { noWaitAfter: true })
}

export async function sendCreation(win, text) {
  await sendThrough(win, CREATION_PANEL, text, '发送当前 Agent 指令')
}

/** 左边已经是分镜表时，聊天框归分镜页那块面板。 */
export async function sendStoryboard(win, text) {
  await sendThrough(win, STORYBOARD_PANEL, text, '发送当前 Agent 分镜指令')
}

export async function sendCanvas(win, text) {
  await sendThrough(win, CANVAS_PANEL, text, '发送当前 Agent 画布指令')
}

export async function sendPreview(win, text) {
  await sendThrough(win, PREVIEW_PANEL, text, '发送当前 Agent 剪辑指令')
}

export async function newConversation(win, panel, locale = 'zh-CN') {
  const { uiText } = await import('./full-walk/invariants.mjs')
  await clickOrFail(win.locator(`${panel} ${HISTORY_BUTTON}`), '当前 Agent 会话列表')
  await clickOrFail(win.locator(THREAD_MENU).getByRole('button', { name: uiText(locale, 'agentResident.newThread'), exact: true }), '当前 Agent 新对话')
}

export async function selectConversation(win, panel, laneName) {
  await clickOrFail(win.locator(`${panel} ${HISTORY_BUTTON}`), '当前 Agent 会话列表')
  await clickOrFail(win.locator(threadRow(laneName)).getByRole('button').first(), `恢复当前 Agent 会话 ${laneName}`)
}

export async function approvePendingIntervention(win, panel) {
  const slot = win.locator(`${panel} ${APPROVAL_CARD}`)
  await expect(slot).toBeVisible()
  await clickOrFail(slot.locator(INTERVENTION_CONFIRM), '介入槽「确认」')
}

/**
 * @param {string} name
 * @param {{generationProvider?: 'loopback'|'apimart'|'higgsfield', videoResultPath?: string, env?: Record<string, string>, mainRequire?: string[], profileDir?: string, seedApimartKey?: boolean, trustFixtureOrigin?: boolean, freshInstall?: boolean, officialAddress?: boolean, officialVendorOrigin?: boolean, contextWindow?: number}} [options]
 *   `generationProvider: 'apimart'` = 这条走查要走**真实那条生成供应商路径**：目录里装内置 apimart
 *   档案与 curated mapping，供应商地址由 `NOMI_E2E_PRODUCTION_FIXTURE` 那个只认 loopback 的口子
 *   指到本机这台夹具。不传 = 老样子（自造 loopback 供应商，只跑 SDK/画布那半边，按付费确认键会被
 *   宿主在供应商就绪那一步诚实拒绝）。
 *   `contextWindow` = 文本模型写明能装这么多：目录里写上、用量按真发出去的内容报、超过就回 400。不传 = 没写。
 *   `videoResultPath` 透传给夹具（出片地址的路径段）；`env` 追加到被测 App 的进程环境（如把公网出口指到一个
 *   只记账不放行的本地代理，证明走查碰不到真供应商）。都不传 = 老样子。
 *   `officialAddress: true` = 供应商地址不走那个 loopback 口子，和用户机器上一样就是官方那个地址，只在出网那一层改道到本机夹具。
 *   公开价走查用。新装卡走查的 `officialVendorOrigin` 是同一选项的旧名，只在入口折成 `officialAddress`。
 *   `freshInstall` 从空目录真实启动，不能和复用旧资料的 `profileDir` 混用。
 */
export async function createRuntimeWalk(name, { generationProvider = 'loopback', videoResultPath, env: extraEnv = {}, profileDir, mainRequire, seedApimartKey, trustFixtureOrigin = false, freshInstall = false, officialVendorOrigin = false, officialAddress = officialVendorOrigin, contextWindow, locale = 'zh-CN' } = {}) {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 2 || args[0] !== '--packaged' || !path.isAbsolute(args[1]))) {
    throw new Error('Usage: node <walk.mjs> [--packaged /absolute/Nomi.app/Contents/MacOS/Nomi]')
  }
  const executablePath = args[1]
  const mode = executablePath ? 'packaged' : 'development'
  // `profileDir`：「从上一版升级上来的资料」——上一版留下的整份资料（userData / 项目 / 设置）原地换新版本打开。
  // 必须原地：工作区登记里存的是项目的绝对路径，拷到别处会指回旧目录。模型目录每次按这台夹具的端口重写。
  if (freshInstall && profileDir) throw new Error('freshInstall requires a new temporary profile')
  if (profileDir && !fs.existsSync(path.join(profileDir, 'user-data'))) throw new Error(`profileDir 不是一份走查资料：${profileDir}`)
  const tempRoot = profileDir ?? makeTempDir(`nomi-pi-${name}-`)
  const settingsDir = path.join(tempRoot, 'settings')
  if (profileDir) fs.rmSync(path.join(settingsDir, 'model-catalog.json'), { force: true })
  // 显式给出、并原样交给启动器：付费走查要在起 App 之前往这里放凭据钥匙（Windows 的 Local State，
  // 见 _realProfile.mjs），它必须和 App 真正用的 userData 是同一个目录，不能靠两边各自猜默认值。
  const userDataDir = path.join(tempRoot, 'user-data')
  // 证据目录归 walkEvidenceDir 管：NOMI_WALK_OUT 点名了就用它，不点名在系统临时区新建 nomi-walk-*（夜跑红了按它收图）。
  const outputDir = walkEvidenceDir({ configured: process.env.NOMI_WALK_OUT })
  console.log('Evidence', outputDir)
  // safeStorage 的加密身份 = app 名。开发态跑的是仓库目录（package.json 的 `nomi`），
  // `--packaged` 跑的是打包后的 `Nomi`。给错只会解出 `locked`，模型照样显示为不可用。
  const fixture = await createAgentRuntimeFixture({
    rootDir: repoRoot, settingsDir, generationProvider,
    ...(videoResultPath ? { videoResultPath } : {}),
    ...(contextWindow ? { contextWindow, contextLimitTokens: contextWindow, usage: 'measured' } : {}),
    ...(seedApimartKey === false ? { seedApimartKey: false } : {}),
    ...(freshInstall ? { freshInstall } : {}),
    ...(generationProvider === 'apimart' || generationProvider === 'higgsfield'
      ? { userDataDir, appName: executablePath ? 'Nomi' : 'nomi' }
      : {}),
  })
  const testNetworkGuardPath = path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')
  // 桌面机（Windows / macOS）上跑走查不许弹到用户面前、抢焦点：窗口建出来就在屏幕外（_quietWalk.cjs）。
  // Linux CI 跑在无头显示上，本来就没人看，保持原样。
  const offscreenWindows = process.platform === 'linux' ? [] : [path.join(repoRoot, 'tests', 'ux', '_quietWalk.cjs')]
  const testNetworkMainRequire = [...new Set([testNetworkGuardPath, ...offscreenWindows, ...(mainRequire ?? [])])]
  const testNetworkRedirects = generationProvider === 'apimart'
    ? [{ from: 'https://api.apimart.ai', to: fixture.baseURL }]
    : generationProvider === 'higgsfield'
      ? [{ from: 'https://api.higgsfield.ai', to: fixture.baseURL }]
      : []
  const launches = []
  const screenshots = []
  const report = { name, mode, tempRoot, outputDir, launches, screenshots, paidCalls: 0 }
  let current

  async function start({ first = false } = {}) {
    // 受限 shell/CI 注入额外 chromium 参数用（如 --no-sandbox --disable-gpu-sandbox）：
    // 逗号分隔，默认空 → 正常桌面/CI 行为不变；仅在需要关 sandbox/gpu 的环境显式设置。
    const extraArgs = (process.env.NOMI_E2E_CHROMIUM_ARGS || '')
      .split(',')
      .map((arg) => arg.trim())
      .filter(Boolean)
    current = await launchNomiApp({
      name: `pi-${name}`, tempRoot, settingsDir, userDataDir, settleMs: 0,
      ...(executablePath ? { executablePath } : {}),
      mainRequire: testNetworkMainRequire,
      ...(name === 'golden-path' ? {
        initialLocalStorage: {
          'nomi:locale:v1': locale,
          'nomi.assistantModel': JSON.stringify({ vendorKey: FIXTURE_VENDOR, modelKey: FIXTURE_TEXT_MODEL }),
        },
      } : {}),
      env: {
        ...extraEnv,
        NOMI_TEST_NETWORK_GUARD: '1',
        ...(testNetworkRedirects.length > 0
          ? { NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify(testNetworkRedirects) }
          : {}),
        NOMI_RENDERER_URL: '', VITE_DEV_SERVER_URL: '', NOMI_DESKTOP_DEV: '', NOMI_DISABLE_AUTO_UPDATE: '1',
        // 画布直生成要从本机夹具取回产物（127.0.0.1）：产品出站策略默认拒私网地址，只在未打包构建里按精确 origin 放行
        // （NOMI_LAB_TRUSTED_PRIVATE_ORIGINS，分类器本身不放宽，打包版本连读都不读）。缺省关，老走查一个字不变。
        ...(trustFixtureOrigin ? { NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fixture.baseURL } : {}),
        // 这三个是同一个口子的三把钥匙（`safeFixtureBaseUrl` 只接受 http(s) 的 127.0.0.1/localhost/::1）：
        // 少一把就装不出可提交的生成供应商。默认仍是 '0'，老走查一个字都不变。
        ...(!officialAddress && (generationProvider === 'apimart' || generationProvider === 'higgsfield')
          ? {
            NOMI_E2E_PRODUCTION_FIXTURE: '1',
            NOMI_E2E_FIXTURE_BASE_URL: fixture.baseURL,
            NOMI_E2E_FIXTURE_API_KEY: FIXTURE_APIMART_API_KEY,
            // 夹具只认一家；不点名就是 apimart（老走查一个字不变）。
            ...(generationProvider === 'higgsfield' ? { NOMI_E2E_FIXTURE_VENDOR: FIXTURE_NON_APIMART_VENDOR } : {}),
          }
          : { NOMI_E2E_PRODUCTION_FIXTURE: '0' }),
      },
      args: ['--no-proxy-server', ...extraArgs],
    })
    const { win, app } = current
    win.setDefaultTimeout(30_000)
    const info = await app.evaluate(({ app: mainApp }) => ({
      packaged: mainApp.isPackaged, appPath: mainApp.getAppPath(), userData: mainApp.getPath('userData'),
      node: process.versions.node, electron: process.versions.electron, pid: process.pid,
    }))
    expect(info.packaged).toBe(Boolean(executablePath))
    expect(info.userData).toBe(current.userDataDir)
    if (executablePath) expect(info.appPath.endsWith('app.asar')).toBe(true)
    launches.push(info)
    if (first) {
      // Onboarding/locale preferences only. No project, tool, task or result is seeded.
      await win.evaluate((selectedLocale) => {
        localStorage.setItem('nomi:locale:v1', selectedLocale)
        localStorage.setItem('nomi-color-scheme', 'light')
        for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) {
          localStorage.setItem(key, 'seen')
        }
      }, locale)
      await win.reload({ waitUntil: 'domcontentloaded' })
    }
    expect(win.url().startsWith('file:')).toBe(true)
    return current
  }

  async function newProject() {
    const { win } = current
    await clickOrFail(newProjectEntry(win), '新建空白项目')
    await expect(win.locator(DOCUMENT)).toBeVisible({ timeout: 30_000 })
    const projectId = await win.evaluate(() => {
      const url = new URL(location.href)
      return url.searchParams.get('projectId') ?? new URLSearchParams(url.hash.split('?')[1] ?? '').get('projectId')
    })
    expect(projectId).toMatch(/^project-/)
    const summaries = await win.evaluate(() => window.nomiDesktop.projects.listAsync())
    const project = summaries.find((item) => item.id === projectId)
    expect(project?.rootPath, 'The real created project must have a canonical isolated folder').toBeTruthy()
    expect(path.relative(current.projectsDir, project.rootPath).startsWith('..')).toBe(false)
    report.projectId = projectId
    report.projectRoot = project.rootPath
    return { projectId, projectRoot: project.rootPath, name: project.name }
  }

  async function snap(label) {
    const file = path.join(outputDir, `${String(screenshots.length + 1).padStart(2, '0')}-${label}.png`)
    await screenshotSettled(current.win, { path: file })
    screenshots.push(file)
    return file
  }

  /**
   * 把内容区调成指定尺寸，返回调之前那份内容区尺寸（调回去用）。
   *
   * 有些事只有在**真实的小窗**里才发生：最小窗（`electron/shared/mainWindowSize.json`，主进程 minWidth/minHeight 同读它；现 700×720）
   * 下面板只剩 476 高，对话流这才真的溢出——「展开回来还停在原处」那条断言也才有信号可言。
   * 在默认大窗里流根本装得下，滚动位置恒 0，前后相等是个恒真式。
   *
   * 原生窗口与 Playwright 视口**两层一起改**：`_launchApp` 从 7f9436c23（2026-09-09）起用视口仿真把内容区
   * 钉在验收尺寸，此后只 `setBounds` 的话窗口是缩了，`innerWidth` 却纹丝不动——渲染层看到的还是 1280 宽，
   * 面板宽度上限按 1280 算（Windows 真机实测：窗口 1100×721，innerWidth 1280）。调完当场核对，没变成就报红。
   */
  async function resizeWindow(width, height) {
    const { app, win } = current
    const previous = await win.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    const browserWindow = await app.browserWindow(win)
    await browserWindow.evaluate((windowRef, size) => {
      windowRef.setContentSize(size.width, size.height)
      windowRef.center()
    }, { width, height })
    await win.setViewportSize({ width, height })
    const actual = await win.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    if (actual.width !== width || actual.height !== height) {
      throw new Error(`resizeWindow：内容区没变成 ${width}×${height}，实际 ${actual.width}×${actual.height}`)
    }
    return previous
  }

  const closer = createAppCloser()
  const appProcessTrees = closer.trees
  function stopApp() {
    const closed = current
    current = undefined
    return closer.close(closed?.app)
  }

  /**
   * `collect`：App 关掉之后再取的证据（付费走查的收据、原库指纹）；抛错 = 这一场判红。
   * `unscriptedFixture`：这一场根本没给夹具写剧本（付费走查的大脑和供应商都是真的）。那么夹具收到的
   * 只可能是 App 自己发起的后台调用——例如出图后的镜级自评落到目录里第一个文本模型上——
   * 如实记进报告（路径 + 请求里第一句话），不判红：它们不是这条走查在测的东西，也不花钱。
   */
  async function finish(error, { collect, result, unscriptedFixture = false } = {}) {
    if (error && current) {
      try { await current.win.screenshot({ path: path.join(outputDir, 'FAIL.png') }) }
      catch (captureError) { console.error('Failure screenshot unavailable:', captureError.message) }
    }
    await finalizeRuntimeWalk(report, {
      error, ...(result ? { result } : {}), cleanup: [stopApp, () => fixture.close()],
      collect: async () => {
        if (unscriptedFixture) {
          report.backgroundFixtureCalls = fixture.unexpected.map((record) => ({
            path: record.path,
            firstUserLine: flattenRequestText({ messages: (record.body?.messages ?? []).filter((message) => message?.role === 'user').slice(-1) })
              .trim().split('\n')[0].slice(0, 80),
          }))
        } else {
          Object.assign(report, { textRequests: fixture.requests.length, imageRequests: fixture.images.length, unexpected: fixture.unexpected })
          fixture.assertClean() // Includes requests received during app teardown, after the body checkpoint.
        }
        return collect?.()
      },
    })
  }

  return { fixture, report, outputDir, settingsDir, userDataDir, appProcessTrees, start, newProject, snap, resizeWindow, stopApp, finish }
}

// ── 「说的 = 做的」：Agent 写文本节点正文之后，面板回执的字要等于登记的文案（中英各核一次）──────────
// 文案一律从词典按 key 取（uiText），不手抄字面量（copy-literals）。回执收在「用了 N 个工具」折里，要先点开。
// 2026-10-09 逃逸：Agent 调的是 write_node_text，回执却写「创建或修改镜头卡 · 把镜头卡写入当前画布」。
async function switchAppLocale(win, locale) {
  await clickOrFail(win.getByRole('button', { name: /^(设置|Settings)$/ }).first(), '顶栏「设置」')
  await clickOrFail(win.locator('[data-settings-tab-id="general"]'), '设置「通用」')
  await clickOrFail(win.locator(`[data-settings-locale="${locale}"]`), `语言 ${locale}`)
  await clickOrFail(win.locator('[data-settings-close]'), '关闭设置')
}

/** 展开最后一条「用了 N 个工具」并返回最后一行回执的文字。 */
async function readLastReceipt(win, locale) {
  const { uiText, uiTextPattern } = await import('./full-walk/invariants.mjs')
  // 单复数各一句（英文「1 tool」/「N tools」）：两句都认。
  const fold = ['one', 'other'].map((form) => uiTextPattern(uiText(locale, `agentPanelV4.processSummary_${form}`))).join('|')
  const folds = win.locator(CANVAS_PANEL).getByText(new RegExp(fold))
  const receipt = win.locator(`${CANVAS_PANEL} ${TOOL_RECEIPT}`).last()
  if (!(await receipt.isVisible().catch(() => false))) await clickOrFail(folds.last(), '展开「用了 N 个工具」')
  await expect(receipt).toBeVisible()
  return receipt
}

export async function assertNodeTextWriteReceipt(win, { snap }) {
  const { uiText } = await import('./full-walk/invariants.mjs')
  const rows = []
  for (const locale of ['zh-CN', 'en']) {
    if (locale === 'en') await switchAppLocale(win, 'en')
    const title = uiText(locale, 'agentResident.toolNodeTextWrite')
    const summary = uiText(locale, 'agentResident.toolNodeTextWriteSummary')
    const wrong = uiText(locale, 'agentResident.toolCanvasWriteSummary')
    const receipt = await readLastReceipt(win, locale)
    const text = await receipt.innerText()
    expect(text, `[${locale}] 回执标题 = write_node_text 的登记文案`).toContain(title)
    expect(text, `[${locale}] 回执摘要 = write_node_text 的登记文案`).toContain(summary)
    expect(text, `[${locale}] 回执不能套用镜头卡写入的话`).not.toContain(wrong)
    rows.push({ locale, shot: await snap(`receipt-${locale}`) })
  }
  await switchAppLocale(win, 'zh-CN')
  return rows
}

// ── 回合结局：一轮对话结束后，面板上到底发生了什么 ───────────────────────────────
//
// 真模型走查曾把「模型服务商拒了请求、Agent 根本没干活」当成正常回合记进分母，报出一个看起来像
// 「修复无效」的假数。结局只按面板上的真实元素判（ERROR_BAR / PANEL_ERROR 两个 data 属性、助手消息积木），
// 不按错误正文猜——正文是词典键渲染出来的，随语言和服务商变。
export const TURN_OUTCOME = Object.freeze({
  RAN_WITH_TOOLS: 'ran-with-tools',
  RAN_NO_TOOLS: 'ran-no-tools',
  PROVIDER_ERROR: 'provider-error',
  NOT_STARTED: 'not-started',
})
/** 不可判的结局：模型没真正干活，这一轮不能进任何比率的分母。 */
export const UNJUDGEABLE_OUTCOMES = Object.freeze([TURN_OUTCOME.PROVIDER_ERROR, TURN_OUTCOME.NOT_STARTED])
export const isJudgeableOutcome = (outcome) => !UNJUDGEABLE_OUTCOMES.includes(outcome)

/**
 * 判一轮的结局。`panel` 是面板根选择器（如 CANVAS_PANEL）；`toolCallCount` 是这一轮从磁盘轨迹读到的工具调用数；
 * `sawRunning` 是发送后有没有观察到过「运行中」（快回合可能漏采，所以只是旁证之一，不是唯一依据）。
 * 顺序有讲究：先看工具（有调用就是真干过活，哪怕后面报了错）；再看错误块（没工具 + 有错误块 = 服务商 / 网络报错）；
 * 最后才分「只说话」与「根本没起来」。
 */
export async function classifyTurnOutcome(page, { panel, toolCallCount = 0, sawRunning = false }) {
  const errorBlock = page.locator(`${panel} ${ERROR_BAR}, ${panel} ${PANEL_ERROR}`).first()
  const errorText = (await errorBlock.isVisible().catch(() => false))
    ? ((await errorBlock.innerText().catch(() => '')) || '').trim().slice(0, 300)
    : null
  if (toolCallCount > 0) return { outcome: TURN_OUTCOME.RAN_WITH_TOOLS, errorText }
  if (errorText !== null) return { outcome: TURN_OUTCOME.PROVIDER_ERROR, errorText }
  const spoke = await page.locator(`${panel} ${ASSISTANT_MESSAGE}`).last().isVisible().catch(() => false)
  if (spoke || sawRunning) return { outcome: TURN_OUTCOME.RAN_NO_TOOLS, errorText: null }
  return { outcome: TURN_OUTCOME.NOT_STARTED, errorText: null }
}
