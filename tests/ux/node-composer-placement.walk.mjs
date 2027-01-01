// R13 走查：节点生成浮框「钉在节点正下方、定宽、被挡就挡、不漂移」+ 底栏不被裁 + ×N 通用化。
//
// 2026-09-25 用户拍板改了放置规则：浮框不再 clamp 进视口、不再翻到上方、不再给左栏/底部停靠区让位，
// 宽度恒 = NODE_COMPOSER_WIDTH（屏幕像素，nodeSizing.ts）。原话：「有时候位置不在下面而是在节点中间」「遮挡就遮挡了，保持位置」。
// 所以这里的判据从「在视口内」换成「顶边 = 节点底边 + 14 × 缩放、中线 = 节点中线、宽 = NODE_COMPOSER_WIDTH」，
// 并在窄画布下反过来断：浮框**不**被收窄、**不**被推回视口。
//
// 症状（2026-09-10 用户真机反馈 #10 / #11）：
//   · 点击节点后浮出的 composer 来回漂移、不在节点正下方、有时被截断；
//   · 「一次生成几个」只有图片/视频节点有，声音节点没有。
// 根因：placement 之前把全场元素当障碍物做空矩形搜索，任何布局变化都重定位（漂移）。
//
// 底栏形态是 v1.1（见 docs/design/2026-09-10-node-composer-bar-v1.md）：一行三段
// `[模型 ▾][变体 ▾][16:9 · 5s ▾] │ [🎥][✦][✨] │ [×N ▾] ……… [↑]`，
// 参数区是**摘要 pill**（读得出当前配置、点开是统一参数面板）、锁回节点浮条、提示词区右端不留控件。
// 同日 02:10 拍板的「逐参数下拉 chip」于 04:30 被用户收回——**只给付费确认卡**，画布节点保持原样；
// 那个摆法的回归钉在设计实验室 `composer-bar-chips-mode` 那一格上，不在这里。
// 这里把那几条承诺连同原有的「单行」一起当**真机回归**守着：设计实验室那一屏证的是同一份代码
// 在受控夹具下的样子，这一条证的是它在打包 Electron 里被真实鼠标点出来之后还是那个样子。
//
// 全程 UI 驱动（建节点、选节点、拖画布都是真实鼠标动作），不灌 store、不注入夹具。
// 用法: node tests/ux/node-composer-placement.walk.mjs（需先 pnpm run build）
import { launchNomiApp } from './_launchApp.mjs'
import { buildWalkCatalog } from './_world.mjs'
import { NODE_COMPOSER_WIDTH } from './_composerWidth.mjs'
import { composerPlus } from './_composerPlus.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { bringNodeIntoView, expectArrivalsReachable, findNodeHitPoint, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { expect, screenshotSettled, proveProbe, expectAbsent } from './_assert.mjs'
import { addCanvasNode, canvasAddBar, canvasFitView, ensureAgentPanelOpen, newProjectEntry, switchWorkspace } from './_shell.mjs'

const repoRoot = process.cwd()
const shotsDir = path.join(repoRoot, 'tests/ux/shots/node-composer-placement')
fs.mkdirSync(shotsDir, { recursive: true })

const userData = path.join(repoRoot, '.tmp', 'nomi-composer-placement')
const projectsDir = path.join(repoRoot, '.tmp', 'nomi-composer-placement-projects')
for (const dir of [userData, projectsDir]) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }) }
const STAMP = '2026-09-10T00:00:00.000Z'
const adapter = (modes) => ({ state: 'verified', activeRevision: 'placement', publicationModes: modes, modes: modes.map((taskKind) => ({ taskKind, state: 'verified' })) })
buildWalkCatalog(userData, {
  version: 12,
  vendors: [{ key: 'ux-local', name: 'UX Local', enabled: true, authType: 'none', providerKind: 'openai-compatible', createdAt: STAMP, updatedAt: STAMP }],
  models: [
    { vendorKey: 'ux-local', modelKey: 'seedance-2-5', labelZh: 'Seedance 2.5', kind: 'video', enabled: true, createdAt: STAMP, updatedAt: STAMP, meta: { archetypeId: 'seedance-2.5', adapter: adapter(['text_to_video', 'image_to_video']) } },
    { vendorKey: 'ux-local', modelKey: 'gpt-image-2', labelZh: 'GPT Image 2', kind: 'image', enabled: true, createdAt: STAMP, updatedAt: STAMP, meta: { archetypeId: 'gpt-image-2', adapter: adapter(['text_to_image', 'image_edit']) } },
    { vendorKey: 'ux-local', modelKey: 'eleven-v3', labelZh: 'Eleven v3', kind: 'audio', enabled: true, createdAt: STAMP, updatedAt: STAMP, meta: { archetypeId: 'eleven-v3', adapter: adapter(['text_to_speech']) } },
  ],
  mappings: [], apiKeysByVendor: {},
})

const results = []
const narrowTrace = {}
function check(name, ok, detail) {
  results.push({ name, ok })
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const { app, win: initialWin } = await launchNomiApp({
  name: 'node-composer-placement',
  userDataDir: userData,
  settingsDir: userData,
  projectsDir,
  settleMs: 0,
})
let win = initialWin
const consoleErrors = []
win.on('console', (message) => { try { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 200)) } catch { /* 窗口已关 */ } })
const getWin = () => {
  const live = app.windows().filter((candidate) => { try { return !candidate.isClosed() && !candidate.url().startsWith('devtools://') } catch { return false } })
  win = live.find((candidate) => { try { return /projectId=/.test(candidate.url()) } catch { return false } }) || live[live.length - 1] || win
  return win
}
const dismiss = async () => { await getWin().keyboard.press('Escape').catch(() => {}); await getWin().waitForTimeout(150) }

/**
 * 一次量清「舞台 / 节点 / 浮框卡 / 底栏每个控件 / 摘要 pill」的真实几何。
 * evaluate 只读不写；所有状态改变都由上面的真实鼠标键盘动作造成。
 */
async function measure(targetId = null) {
  return getWin().evaluate((targetId) => {
    const stage = document.querySelector('.generation-canvas-v2__stage')
    // 依次新建时仍取最后挂载的浮框。回点旧卡时，DOM 顺序不能证明是哪一张。
    const target = targetId ? stage?.querySelector('.generation-canvas-v2-node[data-node-id="' + CSS.escape(targetId) + '"][data-kind="video"]') : null
    const anchor = targetId
      ? target?.querySelector('.generation-canvas-v2-node__composer[data-composer-host="canvas"]')
      : [...document.querySelectorAll('.generation-canvas-v2-node__composer')].pop()
    const card = anchor?.querySelector('.generation-canvas-v2-node__composer-card')
    const nodeEl = target ?? anchor?.parentElement
    const viewportEl = stage?.querySelector('.react-flow__viewport')
    if (!stage || !anchor || !card || !nodeEl) return null
    const box = (element) => {
      const rect = element.getBoundingClientRect()
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
    }
    const hits = (element) => {
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return false
      const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return Boolean(target && (element.contains(target) || target.contains(element)))
    }
    const footer = card.querySelector('[data-node-composer-footer]')
    const cardRect = card.getBoundingClientRect()
    // v1.1 底栏：段序、B 簇尺寸、提示词区有没有控件、锁在哪，全部量真实盒子，不看 class 名。
    const barSegments = footer ? [...footer.querySelectorAll('[data-bar-segment]')] : []
    const clusterIcons = footer ? [...footer.querySelectorAll('[data-prompt-tool]')] : []
    const nonClusterHeights = footer
      ? [...footer.querySelectorAll('button, [role="combobox"]')]
        .filter((element) => !element.closest('[data-prompt-tool-cluster="true"]'))
        .map((element) => element.getBoundingClientRect().height)
        .filter((height) => height > 0)
      : []
    const controls = footer
      ? [...footer.querySelectorAll('button, [role="button"], select')].filter((element) => {
        const style = getComputedStyle(element)
        return style.visibility !== 'hidden' && style.display !== 'none'
      })
      : []
    return {
      // 拖动期间浮框刻意不重排（也刻意 invisible），所以量之前必须等这面旗降下来，
      // 否则量到的是「拖到一半」的中间态，看起来和真 bug 一模一样。
      dragging: stage.getAttribute('data-dragging') === 'true',
      stage: box(stage),
      node: box(nodeEl),
      selectedNodeId: anchor.closest('[data-node-id][data-selected="true"]')?.dataset.nodeId,
      card: box(card),
      // 画布缩放：读 React Flow 视口自己的 transform（DOMMatrix.a），不读 store——量的是用户眼前那一帧。
      zoom: viewportEl ? new DOMMatrixReadOnly(getComputedStyle(viewportEl).transform).a : 1,
      // 「几行」按**竖直中心**聚类算，不能按 top：`items-center` 的同一行里控件高矮不同，
      // top 天生各不相同，按 top 数会把一条正常单行数成 4 行（第一版就是这么假红的）。
      footerRows: footer ? controls.reduce((rows, element) => {
        const rect = element.getBoundingClientRect()
        const centre = rect.top + rect.height / 2
        if (!rows.some((existing) => Math.abs(existing - centre) <= 4)) rows.push(centre)
        return rows
      }, []).length : 0,
      controlCount: controls.length,
      controlsInsideCard: controls.every((element) => {
        const rect = element.getBoundingClientRect()
        return rect.left >= cardRect.left - 1 && rect.right <= cardRect.right + 1
          && rect.top >= cardRect.top - 1 && rect.bottom <= cardRect.bottom + 1
      }),
      controlsHittable: controls.every(hits),
      variantControl: Boolean(card.querySelector('[aria-label="每次生成几个"]')),
      barSegments: barSegments.map((element) => element.getAttribute('data-bar-segment')),
      clusterTools: clusterIcons.map((element) => element.getAttribute('data-prompt-tool')),
      hasAdvanced: Boolean(footer?.querySelector('[data-advanced-settings-toggle]')),
      clusterTallest: clusterIcons.length ? Math.max(...clusterIcons.map((element) => element.getBoundingClientRect().height)) : 0,
      barTallestOutsideCluster: nonClusterHeights.length ? Math.max(...nonClusterHeights) : 0,
      // B 簇必须是纯 icon：渲出任何文字就是「缩小一号」只做了一半。
      clusterText: (footer?.querySelector('[data-prompt-tool-cluster="true"]')?.textContent || '').trim(),
      // 提示词区右端一件控件都不留（v1.1 的第一条主张）。
      promptControlCount: card.querySelectorAll('[data-node-composer-prompt] button, [data-node-composer-prompt] [data-prompt-tool]').length,
      // 节点锁已撤掉：整页一把锁都不该有。
      lockAnywhere: document.querySelectorAll('[data-node-lock]').length,
      // 参数区是摘要 pill：那串摘要本身挂在 pill 上，读它比读截图可靠，
      // 也不依赖中文 aria-label（换个语言就断了）。pill 不在时是 null（区别于「在但是空串」）。
      parameterSummary: card.querySelector('[data-parameter-summary]')?.getAttribute('data-parameter-summary') ?? null,
      summaryHittable: (() => {
        const pill = card.querySelector('[data-parameter-summary]')
        return pill ? hits(pill) : false
      })(),
      // 画布节点**不该**长出逐参数 chip（那是付费确认卡的摆法，用户 2026-09-11 04:30 收回）。
      // 数出来才断言得了「一颗都没有」。
      parameterChipCount: card.querySelectorAll('[data-parameter-chip]').length,
      // 参数面板里的参数组（面板 portal 到 body，所以从 document 找，不从卡里找）。
      panelControlKeys: [...document.querySelectorAll('[data-agent-parameter-panel="true"] [data-agent-parameter-control]')]
        .map((element) => element.getAttribute('data-agent-parameter-control')),
      panelOpen: document.querySelectorAll('[data-agent-parameter-panel="true"]').length,
    }
  }, targetId)
}

/**
 * 浮框刚挂上的那几帧里，底栏还可能没渲染完（浮框按节点懒加载，见 LazyNodeGenerationComposer；
 * 画布拖动期间整块 `invisible`）。此时锚点的 getBoundingClientRect 照样有值、Playwright 也认它
 * 「visible」，但量到的是「0 个控件 / 0 行」，和「底栏整个没渲染」在观测上一模一样。
 * （2026-09-25 前这里等的是旧视口放置层算出可用区前的 `visibility: hidden`；
 * 那层已删，位置改由 composerCanvasPlacement 同步算出，不再有「未定位」这一态。）
 * 所以量之前先等它真的挂好：条件是「底栏里有可见控件」，不是等一个墙钟（R18）。
 */
async function settleComposer(label, targetId = null) {
  let prev = null
  await expect.poll(async () => {
    const m = await measure(targetId)
    if (!m || (targetId && m.selectedNodeId !== targetId) || m.dragging || m.controlCount <= 0) {
      prev = null
      return false
    }
    const sig = `${Math.round(m.node.bottom)}:${Math.round(m.card.top)}:${Math.round(m.card.left)}:${Math.round(m.card.width)}`
    const ok = prev === sig
    prev = sig
    return ok
  }, {
    message: `${label}浮框底栏必须完成定位且几何落定（连续两次采样一致）`,
  }).toBe(true)
}

/**
 * v1.1 底栏那几条承诺，逐条量。**每条都先证基线再断言不在**——「提示词区没有控件」
 * 在整个提示词区没渲染时也照样绿，那种绿和真绿在观测上一模一样。
 */
function checkComposerBarV1(label, m) {
  const wantedSegments = ['model-params', 'prompt-tools', 'generate']
  check(
    `${label} 底栏段序 = 模型/参数 → B 簇 → 生成`,
    m.barSegments.join(' → ') === wantedSegments.join(' → '),
    `实际「${m.barSegments.join(' → ')}」`,
  )
  check(
    `${label} B 簇是缩小一号的纯 icon（≤28px 且严格小于底栏最高控件）`,
    m.clusterTools.length > 0 && m.clusterTallest > 0 && m.clusterTallest <= 28
      && m.barTallestOutsideCluster > 0 && m.clusterTallest < m.barTallestOutsideCluster,
    `簇 ${m.clusterTools.join('/')} 高 ${Math.round(m.clusterTallest)}px，底栏其它控件最高 ${Math.round(m.barTallestOutsideCluster)}px`,
  )
  check(`${label} B 簇不渲染任何文字`, m.clusterText === '', `实际「${m.clusterText}」`)
  // 基线：簇真的渲染出来了（下面那条「提示词区没有控件」才不是句废话）。
  check(
    `${label} 提示词区右端一件控件都没有（基线：B 簇确实在底栏里）`,
    m.clusterTools.length > 0 && m.promptControlCount === 0,
    `簇 ${m.clusterTools.length} 颗 / 提示词区 ${m.promptControlCount} 个控件`,
  )
  check(
    `${label} 节点锁已撤掉：整页一把锁都没有`,
    m.lockAnywhere === 0,
    `页面上 ${m.lockAnywhere} 把`,
  )
  // 参数区是**一颗读得出当前配置、点得到的摘要 pill**（v1.1；「点开真能改」由 ⑤.6 在视频节点上
  // 真点一次，不在这里靠肉眼）。
  check(
    `${label} 底栏参数区是一颗读得出当前配置的摘要 pill，且点得到`,
    Boolean(m.parameterSummary && m.parameterSummary.trim()) && m.summaryHittable,
    `pill「${m.parameterSummary}」hittable=${m.summaryHittable}`,
  )
  // 画布节点**不该**长出逐参数 chip。这条不是废话：基线就是上面那句「pill 读到了」——
  // 参数区整个没渲染时上一条会先红，所以「一颗 chip 都没有」在这里是有观测基线的。
  check(
    `${label} 画布节点不摆逐参数 chip（那是付费确认卡的摆法，用户 09-11 04:30 收回）`,
    m.parameterChipCount === 0,
    `数到 ${m.parameterChipCount} 颗`,
  )
}

// 「点开面板真能改一个值」这条路整场必须真的走到过：模型碰巧一个分段组都没有（全是搜索下拉 /
// 输入框）时，上面那段会**静静跳过**，那种绿和真绿在观测上一模一样（走查里最贵的一类假绿）。
let sawPanelPick = false

// 浮框钉在节点正下方的唯一判据（与 composerCanvasPlacement 同一个不变量，这里在真机屏幕坐标里验）：
// 顶边 = 节点底边 + 14 × 缩放；中线 = 节点中线；屏幕宽 = NODE_COMPOSER_WIDTH。不看视口、不看停靠区——那些不再是输入。
const COMPOSER_WIDTH = NODE_COMPOSER_WIDTH
const COMPOSER_GAP = 14
function assertPinned(label, m) {
  const expectedTop = m.node.bottom + COMPOSER_GAP * m.zoom
  const centreDelta = (m.card.left + m.card.right) / 2 - (m.node.left + m.node.right) / 2
  check(`${label}：浮框顶边 = 节点底边 + 14×缩放（在节点下面，不压在节点身上）`, Math.abs(m.card.top - expectedTop) <= 2,
    `card.top=${Math.round(m.card.top)} 期望 ${Math.round(expectedTop)}（node.bottom=${Math.round(m.node.bottom)} zoom=${m.zoom.toFixed(2)}）`)
  check(`${label}：浮框中线 = 节点中线`, Math.abs(centreDelta) <= 2, `偏 ${centreDelta.toFixed(1)}px`)
  check(`${label}：浮框宽恒 ${COMPOSER_WIDTH}`, Math.abs(m.card.width - COMPOSER_WIDTH) <= 1, `实测 ${m.card.width.toFixed(1)}`)
}

/**
 * 首启引导/弹层清场。锚点抄自已跑通的 tests/ux/canvas-control-clarity.walk.mjs：
 * 起始页停在 #/studio 而不进项目，就是引导层还压着没被点掉。
 */
// 等待一律不写死 ≥5s 的超时：那是私有墙钟，`check:test-waits`（R18）会拦，
// 单跑绿、并行翻红也正是它拦的那一族。用 Playwright 自己的默认超时。
async function dismissFirstRun() {
  for (let index = 0; index < 6; index += 1) {
    const action = getWin().locator('button, [role="button"], a', { hasText: /跳过|完成|知道了|开始创作|稍后/ }).first()
    if (await action.isVisible().catch(() => false)) await action.click({ timeout: 900 }).catch(() => {})
    await getWin().keyboard.press('Escape').catch(() => {})
    await getWin().waitForTimeout(180)
  }
}

try {
  await getWin().waitForLoadState('domcontentloaded')
  await getWin().evaluate(() => localStorage.setItem('nomi-color-scheme', 'light')).catch(() => {})
  let mounted = false
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const buttons = await getWin().evaluate(() => document.querySelectorAll('button,[role="button"]').length).catch(() => 0)
    if (buttons > 0) { mounted = true; break }
    await getWin().waitForTimeout(500)
  }
  check('应用 mount（起始页就绪）', mounted, `console 错误 ${consoleErrors.length} 条`)
  await dismissFirstRun()

  const blankProject = newProjectEntry(getWin())
  await blankProject.waitFor()
  await blankProject.click()
  await getWin().waitForTimeout(2200)
  await dismissFirstRun()
  check('新建并进入项目', /projectId=/.test(getWin().url()), getWin().url())

  // 进「生成」工作区并等真实 React Flow 画布挂载（不是等超时）。
  await switchWorkspace(getWin(), 'generation', '进入生成画布')
  const toolbar = canvasAddBar(getWin())
  await toolbar.waitFor()
  await getWin().locator('.react-flow').first().waitFor()
  check('生成画布就绪（React Flow 已挂载）', true)

  // 保留已创建的身份。平移后旧卡可能退出视口，新卡也可能要点边缘提示才进来。
  const createdIds = []
  async function addNode(kind, label) {
    await addCanvasNode(getWin(), kind)
    const { ids } = await expectArrivalsReachable(getWin(), { knownIds: createdIds, label: `添加${label}节点` })
    createdIds.push(...ids)
    await expect(getWin().locator(`[data-node-id="${ids[0]}"][data-kind="${kind}"]`)).toBeVisible()
  }

  await addNode('video', '视频')
  const composer = getWin().locator('.generation-canvas-v2-node__composer').last()
  if (!(await composer.isVisible().catch(() => false))) {
    await getWin().locator('[data-node-id]').last().click({ timeout: 3000 }).catch(() => {})
  }
  await composer.waitFor({ state: 'visible' })
  check('视频节点选中后浮框出现', true)

  await screenshotSettled(getWin(), { path: path.join(shotsDir, '01-video-node-composer.png') })
  const first = await measure()
  if (!first) throw new Error('量不到浮框几何：舞台 / 节点 / 卡片有一个没找到')
  console.log('  几何:', JSON.stringify(first, null, 2))

  // ① 钉在节点正下方：顶边 = 节点底边 + 14×缩放，中线 = 节点中线，宽 = NODE_COMPOSER_WIDTH。三条同一个判据函数。
  assertPinned('视频节点', first)
  // ③ 底栏所有控件都在卡内并且真的点得到（不是被 overflow-hidden 裁在外面）。
  check('底栏控件全部在卡内', first.controlsInsideCard, `控件 ${first.controlCount} 个，${first.footerRows} 行`)
  check('底栏控件全部可命中（没有被别的东西盖住）', first.controlsHittable)
  // ④ 底栏仍是单行：用户拍板「单行没有问题」，这条守住它不被后续改动挤成两行。
  check('底栏仍是单行（控件竖直中心只有一条）', first.footerRows === 1, `${first.footerRows} 行 / ${first.controlCount} 个控件`)
  // ⑤ 「一次生成几个」已于 2026-10-06 拍板删除（按一次出一版）。
  check('视频节点「每次生成几个」控件已按拍板删除', !first.variantControl)
  // ⑤.5 v1.1 底栏形态（段序 / B 簇缩小一号 / 提示词区清空 / 锁归位）。
  checkComposerBarV1('视频节点', first)
  await expect(composerPlus(composer.locator('[data-node-composer-references]')), '视频节点在参考排保留唯一的「+」').toBeVisible()
  check('视频节点 B 簇：效果 → 翻译 → 优化（有高级设置时含高级）',
    first.clusterTools.join() === ['effects', 'translate', 'optimize', ...(first.hasAdvanced ? ['advanced'] : [])].join(),
    `实际「${first.clusterTools.join(' → ')}」`)

  // ⑤.6 摘要 pill 的那两句主张：**读得出** + **点得开真能改**（v1.1 形态；同日 02:10 的逐参数
  // chip 已于 04:30 被用户收回，只给付费确认卡）。像真人一样点 pill → 面板打开 →
  // 在面板里挑一个别的档 → 那一组的选中态真的挪过去了（面板是受控的，读的就是节点 meta，
  // 所以选中态挪过去 = 值写进了 store）。不灌 store、不注入夹具，全程鼠标。
  const pill = getWin().locator('[data-parameter-summary]').last()
  const summaryBefore = await pill.getAttribute('data-parameter-summary')
  check('视频节点底栏是一颗读得出当前配置的摘要 pill', Boolean(summaryBefore && summaryBefore.trim()),
    `pill「${summaryBefore}」`)
  await pill.click()
  const paramPanel = getWin().locator('[data-agent-parameter-panel="true"]').last()
  await paramPanel.waitFor({ state: 'visible' })
  const withPanel = await measure()
  if (!withPanel) throw new Error('打开参数面板后量不到浮框几何')
  check('点开 pill 弹的是统一参数面板，里面确实有参数组（基线：不是一块点开空白的面板）',
    withPanel.panelControlKeys.length > 0, `面板里 ${withPanel.panelControlKeys.join(' / ') || '空'}`)
  // v1.2（2026-09-11 13:00 用户真机拍板）：**面板里一个下拉都没有**——枚举参数的选项直接摊成
  // 可点项（一排/一列 chip，>8 项才是默认就展开的搜索列表）。改一个值因此是「pill → 点那一项」两步，
  // 不再是「pill → 面板 → 下拉 → 列表 → 选」四步。
  await expectAbsent(getWin().locator('[data-agent-parameter-panel="true"] [aria-haspopup="listbox"]'), {
    provenBy: await proveProbe(paramPanel.locator('[role="radio"]'), '视频参数面板已摊开可点选项'),
    message: '视频节点参数面板里没有下拉',
  })
  check('视频节点是多参数，面板里摊开不止一组',
    withPanel.panelControlKeys.length > 1,
    `参数 ${withPanel.panelControlKeys.length} 组`)
  await screenshotSettled(getWin(), { path: path.join(shotsDir, '06-video-param-panel.png') })
  // 挑一个**没被选中**的分段档。定位先在页面里算好「哪一组的第几项」再用稳定选择器点：
  // 直接写 `[aria-checked="false"]` 会在点完之后指向另一项（选择器自己失效了），
  // 那种「永远为真」的轮询和真绿长得一样。
  const pickTarget = await getWin().evaluate(() => {
    const groups = [...document.querySelectorAll('[data-agent-parameter-panel="true"] [data-agent-parameter-control]')]
    for (const group of groups) {
      const radios = [...group.querySelectorAll('[role="radio"]')]
      if (radios.length < 2) continue
      const index = radios.findIndex((radio) => radio.getAttribute('aria-checked') !== 'true' && !radio.hasAttribute('disabled'))
      if (index >= 0) return { key: group.getAttribute('data-agent-parameter-control'), index }
    }
    return null
  })
  if (pickTarget) {
    const radio = paramPanel.locator(`[data-agent-parameter-control="${pickTarget.key}"] [role="radio"]`).nth(pickTarget.index)
    await radio.click()
    await expect.poll(() => radio.getAttribute('aria-checked'),
      { message: '面板里选完必须把新值写进节点（store）——面板是受控的，选中态没挪过去就是没写进去' }).toBe('true')
    check(`面板里改「${pickTarget.key}」一次点击即生效，且面板不关（可连改多项）`, await paramPanel.isVisible())
    sawPanelPick = true
  }
  await dismiss()
  const afterPick = await measure()
  if (!afterPick) throw new Error('改完参数后量不到浮框几何')
  check('改完参数摘要 pill 仍读得出当前配置（打开期间冻结、关掉回到实时值）',
    Boolean(afterPick.parameterSummary && afterPick.parameterSummary.trim()), `pill「${afterPick.parameterSummary}」`)
  check('改完参数底栏仍是单行', afterPick.footerRows === 1, `${afterPick.footerRows} 行`)

  // ⑥ 拖动画布后浮框仍贴着节点：节点动了多少，浮框就动多少（相对偏移逐像素不变 = 不漂移）。
  // 基线要**现量**，不能拿最上面那次 `first`：上一步刚在面板里改过一个参数，改的若是比例，
  // 节点会因此变高、浮框相对节点顶边的偏移本来就该跟着变——拿改参数之前的偏移来比，
  // 量到的是「参数改了」不是「漂移了」。
  const beforeDrag = await measure()
  if (!beforeDrag) throw new Error('拖动前量不到浮框几何')
  const stageBox = await getWin().locator('.generation-canvas-v2__stage').first().boundingBox()
  if (!stageBox) throw new Error('舞台不可见，无法拖动画布')
  const emptyPoint = { x: stageBox.x + stageBox.width - 80, y: stageBox.y + stageBox.height - 80 }
  await getWin().mouse.move(emptyPoint.x, emptyPoint.y)
  await getWin().mouse.down()
  await getWin().mouse.move(emptyPoint.x - 160, emptyPoint.y - 90, { steps: 14 })
  await getWin().mouse.up()
  await expect.poll(async () => Math.round((await measure())?.node.left ?? beforeDrag.node.left), { message: '拖画布后节点必须真的移动了（否则这条断言什么都没验）' })
    .not.toBe(Math.round(beforeDrag.node.left))

  // 等拖动旗降下来 + 位置落定，再量。
  await expect.poll(async () => (await measure())?.dragging, { message: '松手后画布必须退出拖动态' }).toBe(false)
  // 再等它连着两帧不动，避免量到重排的中间帧。
  let settled = null
  await expect.poll(async () => {
    const sample = Math.round((await measure())?.card.left ?? Number.NaN)
    const stable = settled !== null && settled === sample
    settled = sample
    return stable
  }, { message: '浮框横向位置必须落定（连续两次采样相同）' }).toBe(true)
  const dragged = await measure()
  if (!dragged) throw new Error('拖动后量不到浮框几何')
  const offsetBefore = { x: beforeDrag.card.left - beforeDrag.node.left, y: beforeDrag.card.top - beforeDrag.node.top }
  const offsetAfter = { x: dragged.card.left - dragged.node.left, y: dragged.card.top - dragged.node.top }
  // 竖直方向必须逐像素贴着节点底边——这是「跟着这个节点走」的判据。
  check(
    '拖动画布后浮框仍贴在节点底边下方（竖直偏移逐像素不变）',
    Math.abs(offsetAfter.y - offsetBefore.y) <= 2,
    `before=${JSON.stringify(offsetBefore)} after=${JSON.stringify(offsetAfter)}`,
  )
  // 横向也必须逐像素不变：浮框不再被视口 clamp，横向偏移只由节点决定。
  check(
    '拖动画布后浮框横向偏移逐像素不变（不 clamp、不躲边）',
    Math.abs(offsetAfter.x - offsetBefore.x) <= 2,
    `before=${JSON.stringify(offsetBefore)} after=${JSON.stringify(offsetAfter)}`,
  )
  assertPinned('拖动后', dragged)
  await screenshotSettled(getWin(), { path: path.join(shotsDir, '02-after-canvas-drag.png') })

  // ⑦ ×N 通用化：声音节点以前没有这个控件，现在按执行类派生 → 也有。
  await getWin().keyboard.press('Escape').catch(() => {})
  await addNode('audio', '声音')
  const audioComposer = getWin().locator('.generation-canvas-v2-node__composer').last()
  if (!(await audioComposer.isVisible().catch(() => false))) {
    await getWin().locator('[data-node-id]').last().click({ timeout: 3000 }).catch(() => {})
  }
  await audioComposer.waitFor({ state: 'visible' })
  await settleComposer('声音节点')
  const audio = await measure()
  if (!audio) throw new Error('量不到声音节点浮框几何')
  check('声音节点「每次生成几个」同样已删除（与图片/视频一致）', !audio.variantControl)
  assertPinned('声音节点', audio)
  check('声音节点底栏控件全部在卡内且可命中', audio.controlsInsideCard && audio.controlsHittable, `控件 ${audio.controlCount} 个，${audio.footerRows} 行`)
  check('声音节点底栏同样是单行', audio.footerRows === 1, `${audio.footerRows} 行`)
  await screenshotSettled(getWin(), { path: path.join(shotsDir, '03-audio-node-composer.png') })

  // ⑦.5 图片节点同样常驻引用入口。
  await getWin().keyboard.press('Escape').catch(() => {})
  await addNode('image', '图片')
  const imageComposer = getWin().locator('.generation-canvas-v2-node__composer').last()
  if (!(await imageComposer.isVisible().catch(() => false))) {
    await getWin().locator('[data-node-id]').last().click({ timeout: 3000 }).catch(() => {})
  }
  await imageComposer.waitFor({ state: 'visible' })
  await settleComposer('图片节点')
  const image = await measure()
  if (!image) throw new Error('量不到图片节点浮框几何')
  check('图片节点底栏同样是单行', image.footerRows === 1, `${image.footerRows} 行 / ${image.controlCount} 个控件`)
  checkComposerBarV1('图片节点', image)
  await expect(composerPlus(imageComposer.locator('[data-node-composer-references]')), '图片节点在参考排保留唯一的「+」').toBeVisible()
  check('图片节点 B 簇三颗：效果 → 翻译 → 优化', image.clusterTools.join() === 'effects,translate,optimize',
    `实际「${image.clusterTools.join(' → ')}」`)
  // 图与视频的摘要**不是同一句**（图没有时长，报的是比例 + 清晰度）——证明这两个值是按各自档案
  // derive 的，不是一张写死的清单在到处渲染。
  check('图片与视频的参数摘要各按各的档案来（两边不是同一句）', image.parameterSummary !== first.parameterSummary,
    `视频「${first.parameterSummary}」/ 图片「${image.parameterSummary}」`)
  await screenshotSettled(getWin(), { path: path.join(shotsDir, '05-image-node-composer.png') })

  // ⑦.6 图片节点点开之后那一层，也必须是摊开的（v1.2 同一条规则，两种节点各量一次：
  // 「面板里没有下拉」若只在视频节点上验，换个档案就可能悄悄退回下拉）。
  const imagePill = getWin().locator('[data-parameter-summary]').last()
  await imagePill.click()
  const imagePanel = getWin().locator('[data-agent-parameter-panel="true"]').last()
  await imagePanel.waitFor({ state: 'visible' })
  const imageOpen = await measure()
  if (!imageOpen) throw new Error('点开图片节点的参数后量不到浮框几何')
  await expectAbsent(getWin().locator('[data-agent-parameter-panel="true"] [aria-haspopup="listbox"]'), {
    provenBy: await proveProbe(imagePanel.locator('[role="radio"]'), '图片参数面板已摊开可点选项'),
    message: '图片节点参数面板里没有下拉',
  })
  // 「单参数直出 / 多参数走面板」是同一条规则的两面。这台机器上**没有**单参数的图片模型
  // （内置可用的那个档案声明了比例 + 清晰度，pill 只是按 v1.1 的口径挑两个值报），
  // 所以真机这一侧只量得到「多参数 → 面板、不走直出」这半边；
  // 只有一项的面板（Agnes Image 只声明一个「尺寸」）由设计实验室 `composer-bar-panel-solo-direct` 那一格守：
  // 2026-11-14 起它也是同一只面板，按内容定宽，选完不关。
  check(
    `图片节点是多参数（${imageOpen.panelControlKeys.join(' / ')}），面板里摊开不止一组`,
    imageOpen.panelControlKeys.length > 1,
    `参数 ${imageOpen.panelControlKeys.length} 组`,
  )
  await screenshotSettled(getWin(), { path: path.join(shotsDir, '07-image-param-panel.png') })
  await dismiss()

  // ⑧ 窄视口：真实场景不是缩小 OS 窗口（主窗口最小宽见 electron/shared/mainWindowSize.json，缩不下去，而且 Electron
  // 真实窗口下 `page.setViewportSize` 只改 CDP 上报的量值、不动原生边界，会撞出「布局和
  // React Flow 各读各的尺寸」——实测就是这条路先炸了：composer 整个从 DOM 消失，量了 8 次全
  // null）。真实会让画布变窄的是**拉宽常驻 Agent 面板**这个既有 UI（`AssistantPane` 的
  // 分隔条，键盘 End 直接跳到当前视口下的最大宽度），画布宽度因此被真实地挤掉一块，
  // 不用碰原生窗口。2026-09-25 起这里断的是反面：画布变窄了，浮框**照旧** NODE_COMPOSER_WIDTH 宽、照旧钉在节点下，
  // 伸出画布的那截就被挡住（用户拍板「遮挡就遮挡了」）——不收窄、不推回视口。
  // 生成页的 Agent 默认是小球：拉宽要先叫出来并停靠（分隔条只有停靠形态才有）。
  // 新建声音和图片时画布可能平移，第一张视频卡可能已在最右侧。只认原卡身份。
  const videoId = createdIds[0]
  const nodeSelector = `[data-node-id="${videoId}"][data-kind="video"]`
  let videoHit = await findNodeHitPoint(getWin(), { nodeSelector })
  if (!videoHit) {
    await canvasFitView(getWin(), '找回第一张视频卡')
    await waitForCanvasViewportSettled(getWin())
    videoHit = await findNodeHitPoint(getWin(), { nodeSelector })
  }
  if (!videoHit) throw new Error(`找不到可点击的视频卡 ${videoId}`)
  await getWin().mouse.click(videoHit.x, videoHit.y)
  const selectedVideo = getWin().locator(`${nodeSelector}[data-selected="true"] .generation-canvas-v2-node__composer-card`)
  narrowTrace.videoId = videoId
  await expect(selectedVideo, '拉宽前选中原视频并显示生成框').toBeVisible()
  // 点回已有卡会在浮框挂载后才启动露出动画。等真实视口落定，避免中键和它同时写位置。
  await waitForCanvasViewportSettled(getWin())
  narrowTrace.selected = await measure(videoId)
  // 在停靠前用中键把原卡带进视野中部，避免收窄后整张卡被 onlyRenderVisibleElements 卸载。
  // 从停靠开始不再移动视口，验证生成框在真实收窄中始终钉在原卡下方。
  await bringNodeIntoView(getWin(), getWin().locator(nodeSelector), { label: '窄画布原视频卡' })
  await settleComposer('窄画布视频节点', videoId)
  narrowTrace.beforeDock = await measure(videoId)
  await ensureAgentPanelOpen(getWin(), '叫出 Agent 并停靠', { form: 'dock' })
  const resizeName = uiText('zh-CN', 'generationCommon.workspace.resizeAssistant')
  const assistantResizer = getWin().locator('[data-assistant-resize]').and(getWin().getByRole('separator', { name: resizeName, exact: true }))
  await expect(assistantResizer).toBeVisible()
  await expect(selectedVideo, '助手停靠后仍显示原视频生成框').toBeVisible()
  const max = await assistantResizer.getAttribute('aria-valuemax')
  if (!Number(max)) throw new Error('助手分隔条未声明最大宽度')
  narrowTrace.docked = await measure(videoId)
  narrowTrace.max = max
  await assistantResizer.press('End')
  await expect(assistantResizer, 'End 将停靠的助手拉到最宽').toHaveAttribute('aria-valuenow', max)
  let narrowSettled = null
  await expect.poll(async () => {
    const sample = await measure(videoId)
    narrowTrace.afterEnd = sample
    const signature = sample?.selectedNodeId === videoId && !sample.dragging && sample.controlCount > 0
      ? `${Math.round(sample.card.left)},${Math.round(sample.card.width)},${Math.round(sample.stage.width)}` : null
    const stable = narrowSettled !== null && narrowSettled === signature
    narrowSettled = signature
    return stable
  }, { message: '拉宽 Agent 面板后浮框位置必须落定（连续两次采样相同）' }).toBe(true)
  const narrow = await measure(videoId)
  if (!narrow) throw new Error('拉宽 Agent 面板后量不到浮框几何')
  await expect(selectedVideo, '拉宽后仍显示原视频生成框').toBeVisible()
  check('拉宽前后量到的是同一张视频卡', narrow.selectedNodeId === videoId, narrow.selectedNodeId)
  check('拉宽 Agent 面板确实挤窄了画布（这条断言不是摆设）', narrow.stage.width < first.stage.width - 40,
    `narrow.stage.width=${Math.round(narrow.stage.width)} first.stage.width=${Math.round(first.stage.width)}`)
  check('窄画布下原视频卡仍在视野内，生成框右端伸出画布', narrow.node.left < narrow.stage.right && narrow.node.right > narrow.stage.left
    && narrow.node.top < narrow.stage.bottom && narrow.node.bottom > narrow.stage.top && narrow.card.right > narrow.stage.right,
    JSON.stringify({ node: narrow.node, card: narrow.card, stage: narrow.stage }))
  assertPinned('窄画布下', narrow)
  await screenshotSettled(getWin(), { path: path.join(shotsDir, '04-narrow-canvas.png') })

  check('「点开面板改一个值」这条路整场至少走到一次（否则那几条断言等于没跑）', sawPanelPick)

  fs.writeFileSync(path.join(shotsDir, 'geometry.json'), JSON.stringify({ first, dragged, audio, image, narrow, narrowTrace }, null, 2))
} catch (error) {
  console.error(`VERIFY ERROR: ${error?.stack || error?.message || error}`)
  process.exitCode = 1
  if (narrowTrace.videoId) {
    // 失败时不能再等待稳定，也不点回卡片。保留原现场和第一处异常。
    const page = getWin()
    narrowTrace.failure = await page.evaluate(() => {
      const stage = document.querySelector('.generation-canvas-v2__stage')
      const view = stage?.querySelector('.react-flow__viewport')
      const handle = document.querySelector('[data-assistant-resize]')
      return {
        stage: stage?.getBoundingClientRect().toJSON(), dragging: stage?.getAttribute('data-dragging'),
        viewport: view && getComputedStyle(view).transform, width: handle?.getAttribute('aria-valuenow'),
        nodes: [...document.querySelectorAll('.generation-canvas-v2-node[data-node-id]')].map(node => ({
          id: node.dataset.nodeId, selected: node.dataset.selected, box: node.getBoundingClientRect().toJSON(),
        })),
        anchors: [...document.querySelectorAll('.generation-canvas-v2-node__composer')].map(anchor => ({
          id: anchor.closest('[data-node-id]')?.dataset.nodeId, host: anchor.dataset.composerHost,
          visibility: getComputedStyle(anchor).visibility, card: anchor.querySelector('.generation-canvas-v2-node__composer-card')?.getBoundingClientRect().toJSON(),
        })),
      }
    }).catch(() => null)
    fs.writeFileSync(path.join(shotsDir, '04-narrow-FAIL.json'), JSON.stringify(narrowTrace, null, 2))
    await page.screenshot({ path: path.join(shotsDir, '04-narrow-FAIL.png') }).catch(() => undefined)
  }
} finally {
  await app.close().catch(() => undefined)
}

const failed = results.filter((entry) => !entry.ok)
if (failed.length) { console.error(`\n✗ ${failed.length}/${results.length} 项未过`); process.exitCode = 1 }
else if (!process.exitCode) console.log(`\n✓ 全部 ${results.length} 项通过`)
