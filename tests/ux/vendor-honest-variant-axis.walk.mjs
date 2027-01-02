import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 穿透走查（规则 13）—— 「变体轴按渠道收窄」+「提案面板与画布同一套收窄」，**零额度**（全程不点生成）。
//
// ── 这份走查在证什么 ────────────────────────────────────────────────────────
//
// 变体（型号）的意义只有一个：**换一个真正发出去的 model 串**。档案里 `variant.modelKey` 就是那个串，
// 它要生效，渠道的 create op 必须把 model 字段**参数化**成 `{{request.params.model}}`。Runway 把 model
// 写成字面量——切变体什么也不会发生，控件摆在那儿纯属骗用户（点了没反应，比没有更糟）。所以收窄后
// Runway 整条变体选择器不显示。
//
// Runway 之所以敢写死，是因为它把 veo3.1 与 veo3.1_fast 建成**两个目录行**，本就不需要变体轴。
//
// 2026-11-14 起变体不再是底栏的一个小下拉，而是**模型菜单里的行**（「Veo 3.1 快速 / 高质」各占一行）。
// 所以「变体轴活着」= 菜单里同一个模型有多条变体行；「Runway 没有变体」= 菜单里 Runway 的行**恰好就是它的目录行**，
// 一条多的都没有（多一条 = 点了不会换型号的假行，和当年那个惰性小下拉是同一个骗局）。
//
// ── 为什么判据不能是「变体的 modelKey 在目录里有没有对应行」───────────────
//
// APIMart 的 veo 只有 `veo3.1-fast` 一行，quality/lite 根本不是独立行。按那个判据会把 APIMart 活着的
// 变体轴一起藏掉。判据必须是「这条渠道的线缆认不认 params.model」，不是「目录里有没有那行」。
//
// ── 即梦是这次改动的**回归警戒线**（最高风险行）──────────────────────────
//
// 即梦（dreamina）走本地 CLI，create op 根本**没有 HTTP body**——它的 model 藏在
// `--model_version={{request.params.model}}` 这条 argv 里。收窄逻辑若只扫 body，即梦会被误判成
// 「什么参数都发不出」→ 它 6 个活着的变体全被藏掉。所以 `wireReferencedParamKeys` 必须 body ∪
// process.args 一起算，而这一行就是那个判据的现场证人：**它必须仍然有变体选择器**。
//
// ── 为什么「Runway 没有变体」这句话必须先有阳性对照 ──────────────────────
//
// 「变体选择器不在」这种断言天然会空洞通过：模型下拉根本没渲染、composer 整个塌掉、选择器改了名——
// 三种情况下它一样成立。所以「Runway 没有变体行」先在**它该出现的那一屏**（APIMart /
// 即梦）当场证明探针抓得到，再去 Runway 那屏证明它不在。没有阳性对照的绿灯不作数。
//
// ── 只覆盖画布面；提案面板那一半**验不了**，文件末尾如实声明原因 ──────────
//
// Agent 提案卡与画布节点共用 archetypeVariantAxisIsLive / archetypeModeIsVisible 这两个函数，
// 所以「同一套收窄」是由同一份实现保证的。但要在真机上把提案卡渲染出来，需要一个**可执行**的
// 文本模型，而渲染层的凭据写入被产品硬护栏强制成 enabled:false（见文件末尾 B 段的详细说明）。
// 与其伪造一个绿的，不如把这条边界写清楚。
//
// 用法：pnpm run build && node tests/ux/vendor-honest-variant-axis.walk.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp, seedSavedFixtureCredentials } from './_launchApp.mjs'
import { expect, expectVisible, clickOrFail } from './_assert.mjs'
import { canvasAddBar, newProjectEntry } from './_shell.mjs'
import { modeName, modeCell, openModeMenu, closeModeMenu } from './_modeMenu.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/vendor-honest-variant-axis')
// 每次跑清空产出：上一轮的 PNG 留在盘里会被当成这一轮的证据去对账（比 mtime 才看得出的坑）。
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })

const tempRoot = makeTempDir('nomi-variant-axis-')
const userDataDir = path.join(tempRoot, 'user-data')
const projectsDir = path.join(tempRoot, 'projects')
const capabilityDir = path.join(tempRoot, 'capability')
fs.mkdirSync(projectsDir, { recursive: true })

const launchOptions = {
  name: 'vendor-honest-variant-axis',
  userDataDir,
  settingsDir: userDataDir,
  projectsDir,
  capabilityDir,
  syntheticCredentialStorage: true,
  args: ['--no-proxy-server'],
  settleMs: 0,
}
// 占位 key 先经产品保存口存成密文、再在盘上翻成已启用（见 seedSavedFixtureCredentials）：直接在页面里存，
// 开网会把假 key 发给供应商（401），关网则存成「未验证、停用」，模型都进不了下拉（夜跑 run 40035294026）。
await seedSavedFixtureCredentials(launchOptions, ['runway', 'apimart'])
const { app, win } = await launchNomiApp(launchOptions)

const rendererUpdateDepthErrors = []
win.on('console', (message) => {
  if (message.type() !== 'error') return
  const text = message.text()
  if (text.includes('React error #185') || text.includes('invariant=185')) rendererUpdateDepthErrors.push(text)
})

let passed = 0
function record(label, detail = '') {
  passed += 1
  console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`)
}

let shotIndex = 0
async function shot(tag) {
  shotIndex += 1
  const file = path.join(shotsDir, `${String(shotIndex).padStart(2, '0')}-${tag}.png`)
  await win.screenshot({ path: file })
  return path.relative(repoRoot, file)
}

const composer = win.locator('.generation-canvas-v2-node__composer')
// 方式在底栏方式格的下拉里（2026-11-12 起）：读整份行名，读完关上；只有一种方式时没有方式格 → []。
async function readModes() {
  if (!(await modeCell(composer, 'zh').count())) return []
  const rows = await openModeMenu(win, composer, 'zh')
  await closeModeMenu(win)
  return rows.map((row) => row.name)
}
// 变体 = 模型菜单（底栏模型格点开）里的行。菜单行的名字在 [data-nomi-select-option-label] 里；
// 「更多」展开后才看得到默认收起的行。
const menuDropdown = win.locator('[data-nomi-select-dropdown]')
const menuOptions = win.locator('[data-nomi-select-dropdown] [role="option"]')
const menuLabelOf = (option) => option.locator('[data-nomi-select-option-label]')

/** 打开模型菜单并展开「更多」，返回现在看得到的全部行名（顺序 = 菜单顺序）。 */
async function openModelMenu() {
  await clickOrFail(composer.locator('[aria-label="模型"]'), '模型格')
  await expectVisible(menuDropdown.first(), '模型菜单打开了')
  await expect(menuOptions, '模型菜单点开了却一行都没有（目录空了？供应商没启用？）').not.toHaveCount(0)
  const more = menuDropdown.first().locator('[data-nomi-select-expand]')
  if (await more.count()) {
    await more.first().click()
    await win.waitForTimeout(250)
  }
  return readOptionLabels()
}
/** 每个 option 各取自己的行名（和 option 一一对应，点哪一行就按这个下标取那个 option）。 */
async function readOptionLabels() {
  // eslint-disable-next-line playwright-wait/no-restricted-syntax -- 选项个数正是要读出来的结果；打开菜单时已等到不为 0
  const options = await menuOptions.all()
  return Promise.all(options.map(async (option) => ((await menuLabelOf(option).first().textContent()) ?? '').trim()))
}
async function closeModelMenu() {
  await win.keyboard.press('Escape')
  await win.waitForTimeout(250)
}
/** 只读一眼菜单（读完关上）。 */
async function readMenuLabels() {
  const labels = await openModelMenu()
  await closeModelMenu()
  return labels
}

/**
 * 读节点**真正绑定到**的模型身份（vendor + modelKey），而不是下拉里点了哪一条。
 *
 * 为什么变体栏的断言不够、必须先验身份：变体栏是**下游**。用户点了 Runway 的行、节点却被改绑到
 * APIMart 的行时，变体栏会诚实地显示 **APIMart 的**变体——每一层都在正确工作，合起来却是错的。
 * 「绑错家」与「收窄没生效」长得一模一样，而两者修法完全不同。所以身份闸必须排在控件读取之前。
 * （这不是假想：runway-vendor-honest-modes 走查首跑就抓到过 modelKey 被变体归一改写成别家的串。）
 */
async function readBoundIdentity() {
  return win.evaluate(() => {
    const el = document.querySelector('.generation-canvas-v2-node')
    const empty = { modelKey: null, modelVendor: null, variantId: null, archetypeId: null }
    if (!el) return empty
    // DOM 上挂的 fiber 可能是上一轮渲染的备份（props 是旧的）。从根的 current 树往下找到这个 DOM，
    // 沿祖先读 node.meta，读到的才是当前这一帧的值。
    const rootEl = document.getElementById('root') || document.body.firstElementChild
    const containerKey = Object.keys(rootEl || {}).find((k) => k.startsWith('__reactContainer'))
    const rootFiber = containerKey ? rootEl[containerKey] : null
    const top = rootFiber?.stateNode?.current ?? rootFiber
    if (!top) return empty
    const path = []
    let found = null
    const walk = (f) => {
      while (f && !found) {
        path.push(f)
        if (f.stateNode === el) { found = [...path]; return }
        if (f.child) walk(f.child)
        if (found) return
        path.pop()
        f = f.sibling
      }
    }
    walk(top)
    if (!found) return empty
    for (let i = found.length - 1; i >= 0; i -= 1) {
      const meta = found[i].memoizedProps?.node?.meta
      if (meta && (meta.modelKey || meta.modelVendor)) {
        return {
          modelKey: meta.modelKey ?? null,
          modelVendor: meta.modelVendor ?? null,
          variantId: meta.archetype?.variantId ?? null,
          archetypeId: meta.archetype?.id ?? null,
        }
      }
    }
    return empty
  })
}

/**
 * 从模型菜单里点一行。`match` 按行名（不含供应商附注）判。点之前先把菜单展开，
 * 点的是 DOM 里这一行本身，不按下标猜。
 */
async function pickModel(match, humanLabel) {
  const labels = await openModelMenu()
  const index = labels.findIndex(match)
  if (index < 0) throw new Error(`WALK FAIL: 模型菜单里没有「${humanLabel}」。实际行名：${JSON.stringify(labels)}`)
  await menuOptions.nth(index).click()
  await win.waitForTimeout(600)
  return labels[index]
}

/** 选中模型 + 身份闸。控件读取一律排在它后面。 */
async function selectAndBind({ pick, humanLabel, expectVendor, expectModelKey, tag }) {
  const picked = await pickModel(pick, humanLabel)
  // 选中到 meta 落库有异步间隔：轮询到身份对上或超时再下结论，不按固定 600ms 一刀读。
  let identity = await readBoundIdentity()
  for (let i = 0; i < 20 && (identity.modelVendor !== expectVendor || identity.modelKey !== expectModelKey); i += 1) {
    await win.waitForTimeout(250)
    identity = await readBoundIdentity()
  }
  const file = await shot(tag)
  if (identity.modelVendor !== expectVendor || identity.modelKey !== expectModelKey) {
    throw new Error(
      `WALK FAIL: 在下拉里点的是「${picked}」，节点却被绑到了别的模型身份。\n`
        + `  期望：vendor=${expectVendor} modelKey=${expectModelKey}\n`
        + `  实际：vendor=${identity.modelVendor} modelKey=${identity.modelKey} variantId=${identity.variantId}\n`
        + '  这不是变体收窄的问题——是选中的模型身份被改写了，下游的变体/模式/参数/发送全都会跟着走错家。\n'
        + `  截图：${file}`,
    )
  }
  return { picked, identity, file }
}

function assertNoRendererUpdateDepth(label) {
  if (rendererUpdateDepthErrors.length === 0) return
  throw new Error(`WALK FAIL: ${label} renderer hit React #185 (Maximum update depth exceeded): ${rendererUpdateDepthErrors[0]}`)
}

/** Runway 目录里的视频行（种子目录）。菜单里 Runway 的行必须恰好是它们，一条变体行都不能多。 */
const RUNWAY_VIDEO_ROWS = [
  'Runway Gen-4.5', 'Runway Seedance 2', 'Runway Seedance 2 Fast', 'Runway Seedance 2 Mini',
  'Runway Veo 3.1', 'Runway Veo 3.1 Fast', 'Runway Gemini Omni Flash', 'Runway HappyHorse 1.0',
]
async function expectRunwayRowsAreCatalogRows(label, message) {
  const labels = (await readMenuLabels()).filter((t) => t.startsWith('Runway '))
  expect([...labels].sort(), `${label}：${message}\n  实际 Runway 行：${JSON.stringify(labels)}`).toEqual([...RUNWAY_VIDEO_ROWS].sort())
}

const observations = {}

try {
  // 语言/引导偏好钉死：模式栏与变体栏的断言都是中文文案，界面落到 en 会整片假红。
  // 这些偏好在首帧就被读走，所以写完让页面重载一次再往下走。
  //
  // 这里用 reload 是安全的、**且仅此一处**：此刻还在项目库那一屏、**一个项目都还没建**，
  // 不存在「activeProjectId 被刷成 null、面板静默空掉」的那个坑（那个坑的前提是已经打开了项目）。
  // 后面所有步骤都在这次 reload **之后**开始，全程不再 reload。
  await win.waitForLoadState('domcontentloaded')
  await win.evaluate(() => {
    localStorage.setItem('nomi:locale:v1', 'zh-CN')
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) {
      localStorage.setItem(key, 'seen')
    }
  })
  await win.reload({ waitUntil: 'domcontentloaded' })
  await win.waitForTimeout(2000)

  // 启用供应商（占位 key 起 App 前已备好）：只为让这三家的视频模型进下拉。全程不点生成 → 零额度。
  // 即梦是 authType:"none"（本地 CLI 的设备码登录态，不是 HTTP bearer），故只 upsertVendor 不塞 key。
  await win.evaluate(async () => {
    for (const vendor of ['runway', 'apimart']) {
      await window.nomiDesktop.modelCatalog.upsertVendor({ key: vendor, enabled: true })
    }
    await window.nomiDesktop.modelCatalog.upsertVendor({ key: 'dreamina', enabled: true })

  })
  await win.waitForTimeout(2500)

  const browserWindow = await app.browserWindow(win)
  await browserWindow.evaluate((target) => {
    target.setBounds({ x: 0, y: 0, width: 1680, height: 1050 })
    target.center()
  })

  // ── 进场：新建空白项目 → 生成画布 → 加一个视频节点 ──────────────────────
  await clickOrFail(newProjectEntry(win), '新建空白项目')
  await clickOrFail(win.getByRole('button', { name: '生成', exact: true }), '顶栏「生成」')
  await expectVisible(canvasAddBar(win), '生成画布工具栏出现')
  // data-node-kind 是结构锚点，不随语言变（aria-label「添加视频节点」走 i18n）。
  await clickOrFail(canvasAddBar(win).locator('button[data-node-kind="video"]'), '工具条「视频」')
  await expectVisible(composer, '视频节点的浮动 composer 出现')
  record('新建空白项目 → 生成画布 → 加视频节点')

  // ══ A ①（阳性对照，必须排在 Runway 之前）APIMart Veo 3.1：变体轴**活着** ══
  // APIMart 的 veo mapping 写的是 model:"{{request.params.model}}" → 切变体真会换发出去的串
  // → 控件必须在。这一屏同时是下面「Runway 没有」的探针证明现场。
  const apimart = await selectAndBind({
    pick: (t) => /^Veo 3\.1 /.test(t),
    humanLabel: 'APIMart Veo 3.1（变体行）',
    expectVendor: 'apimart',
    expectModelKey: 'veo3.1-fast',
    tag: 'apimart-veo31-variant-present',
  })
  // 阳性对照：APIMart 的 Veo 3.1 在菜单里有 ≥2 条变体行（快速 / 高质…）。这是下面「Runway 没有」的探针证明现场。
  const veoLabels = await readMenuLabels()
  const veoVariantRows = veoLabels.filter((t) => /^Veo 3\.1 /.test(t))
  expect(veoVariantRows.length, `APIMart 的 veo mapping 参数化了 model，菜单里 Veo 3.1 必须有多条变体行。实际：${JSON.stringify(veoLabels)}`).toBeGreaterThanOrEqual(2)
  apimart.variant = { rows: veoVariantRows, bound: apimart.identity.variantId }
  apimart.modes = await readModes()
  observations['apimart/veo3.1-fast'] = apimart
  record(`APIMart Veo 3.1 绑定 ${apimart.identity.modelVendor}/${apimart.identity.modelKey} · 变体 = ${JSON.stringify(apimart.variant)} · 模式栏 = ${JSON.stringify(apimart.modes)}`, apimart.file)

  // ══ A ②（回归警戒线）即梦 Seedance：**没有 HTTP body**，变体全靠 CLI argv ══
  // 只扫 body 的实现会在这里把 6 个活着的变体一起藏掉。它必须仍然有变体选择器。
  const dreamina = await selectAndBind({
    pick: (t) => t === '即梦 Seedance（会员）',
    humanLabel: '即梦 Seedance（会员）',
    expectVendor: 'dreamina',
    expectModelKey: 'dreamina-seedance-2.0',
    tag: 'dreamina-seedance-variant-present',
  })
  const dreaminaLabels = await readMenuLabels()
  const dreaminaVariantRows = dreaminaLabels.filter((t) => t.startsWith('即梦 Seedance（会员） '))
  expect(
    dreaminaVariantRows.length,
    '即梦走本地 CLI、create op 根本没有 HTTP body，model 藏在 --model_version={{request.params.model}} 这条 argv 里。\n'
      + '  菜单里丢了即梦的变体行 = 收窄只扫了 body、没算 process.args（wireReferencedParamKeys 的回归），\n'
      + `  后果是即梦 6 个真能用的型号被一起藏掉——这是「收窄过头砍掉真功能」，比不收窄更糟。实际：${JSON.stringify(dreaminaLabels)}`,
  ).toBeGreaterThanOrEqual(2)
  dreamina.variant = { rows: dreaminaVariantRows, bound: dreamina.identity.variantId }
  dreamina.modes = await readModes()
  observations['dreamina/dreamina-seedance-2.0'] = dreamina
  record(`即梦 Seedance 绑定 ${dreamina.identity.modelVendor}/${dreamina.identity.modelKey} · 变体 = ${JSON.stringify(dreamina.variant)}`, dreamina.file)

  // ══ A ③（核心）Runway Veo 3.1：model 写死 → 变体轴整条不显示 ══════════════
  const runway = await selectAndBind({
    pick: (t) => t === 'Runway Veo 3.1',
    humanLabel: 'Runway Veo 3.1',
    expectVendor: 'runway',
    expectModelKey: 'veo3.1',
    tag: 'runway-veo31-variant-absent',
  })
  assertNoRendererUpdateDepth('Runway Veo 3.1 选中后')
  await expectRunwayRowsAreCatalogRows('Runway Veo 3.1 选中后', 'Runway 把 create op 的 model 写成字面量——切变体一个字节都不会变。\n'
    + '  菜单里多出来的变体行 = 摆一排点了没反应的行骗用户（比没有更糟）。\n'
    + '  Runway 本就不需要这条轴：它把 veo3.1 / veo3.1_fast 建成了两个目录行。')
  // 同屏顺带钉住模式栏与比例没被这次改动误伤（变体轴与模式轴正交，收窄一条不许波及另一条）。
  expect(await readModes(), 'Runway Veo 3.1 的方式菜单不该被变体轴收窄波及').toEqual([modeName('zh', 'text'), modeName('zh', 'image')])
  await clickOrFail(composer.locator('button[aria-label="生成参数"]'), '「生成参数」（Runway Veo 3.1）')
  const paramPanel = win.locator('[role="group"][aria-label="生成参数面板"]')
  await expectVisible(paramPanel, '生成参数面板打开')
  await expect(paramPanel, 'Runway 的 Veo 比例应当仍是像素式枚举 1280:720').toContainText('1280:720')
  runway.paramText = (await paramPanel.innerText()).replace(/\s+/g, ' ').trim().slice(0, 160)
  runway.paramShot = await shot('runway-veo31-params')
  await win.keyboard.press('Escape')
  await win.waitForTimeout(400)
  runway.variant = null
  runway.modes = await readModes()
  observations['runway/veo3.1'] = runway
  record(`Runway Veo 3.1 绑定 ${runway.identity.modelVendor}/${runway.identity.modelKey} · 变体行 = 无（已收窄，菜单里只有它的目录行） · 模式栏 = ${JSON.stringify(runway.modes)}`, runway.file)
  record('核心对照成立：同一条变体轴 APIMart / 即梦 露出、Runway 收窄消失')

  // ══ A ④ Runway 的其余变体行：同一条判据，逐行钉死 ══════════════════════════
  // 静态探针（对真实种子目录跑 wireReferencedParamKeys）说 Runway 的 6 个带变体行**全部**惰性。
  // 只验 veo3.1 一行的话，「收窄只对某一行生效」这种半吊子回归会溜过去，所以逐行都走一遍。
  for (const row of [
    { pick: (t) => t === 'Runway Seedance 2', label: 'Runway Seedance 2', modelKey: 'seedance2', tag: 'runway-seedance2-variant-absent' },
    { pick: (t) => t === 'Runway Seedance 2 Fast', label: 'Runway Seedance 2 Fast', modelKey: 'seedance2_fast', tag: 'runway-seedance2-fast-variant-absent' },
    { pick: (t) => t === 'Runway Seedance 2 Mini', label: 'Runway Seedance 2 Mini', modelKey: 'seedance2_mini', tag: 'runway-seedance2-mini-variant-absent' },
    // Runway Wan 3 与 APIMart 的 Wan 3.0 合并成菜单里的同一行（按家族去重），没有独立的 Runway 行，所以不在这里点。
  ]) {
    const bound = await selectAndBind({
      pick: row.pick, humanLabel: row.label, expectVendor: 'runway', expectModelKey: row.modelKey, tag: row.tag,
    })
    await expectRunwayRowsAreCatalogRows(`${row.label} 选中后`, `${row.label} 的 create op 同样把 model 写死，菜单里不该有它的变体行。`)
    bound.variant = null
    bound.modes = await readModes()
    observations[`runway/${row.modelKey}`] = bound
    record(`${row.label} 绑定 ${bound.identity.modelVendor}/${bound.identity.modelKey} · 变体行 = 无（已收窄） · 模式栏 = ${JSON.stringify(bound.modes)}`, bound.file)
  }

  // ── 回切阳性对照：证明「消失」不是整个控件层塌了 ──────────────────────────
  // 上面连着 5 行都「没有变体选择器」。如果此刻 composer 其实已经渲染坏了、或者选择器改了名，
  // 这 5 条会一起假绿。所以最后回到 APIMart 再证一次它**还回得来**——一次性排除这两种系统性假绿。
  const backToApimart = await selectAndBind({
    pick: (t) => /^Veo 3\.1 /.test(t),
    humanLabel: 'APIMart Veo 3.1（回切）',
    expectVendor: 'apimart',
    expectModelKey: 'veo3.1-fast',
    tag: 'contrast-back-to-apimart-variant-returns',
  })
  const backLabels = await readMenuLabels()
  expect(
    backLabels.filter((t) => /^Veo 3\.1 /.test(t)).length,
    '回切 APIMart 后菜单里的 Veo 3.1 变体行必须重新出现。它没回来 = 上面那几条「Runway 没有变体行」全是假绿（菜单读坏了/改名了），\n'
      + '  而不是收窄生效——两者长得一模一样，这一条就是用来把它们分开的。',
  ).toBeGreaterThanOrEqual(2)
  observations['contrast/back-to-apimart'] = backToApimart
  record(`回切阳性对照成立：变体行重新出现 = ${JSON.stringify(backToApimart.variant)}`, backToApimart.file)

  // ══ B：Agent 提案面板的模式/变体收窄 —— **本走查无法覆盖，如实声明** ══════
  //
  // 这不是「懒得验」，是**验不了**，原因在产品的一条硬护栏上：
  //
  // 提案卡（GenerationProposalEditor）只在「Agent 真的发起了一轮、并回了一条生成类工具调用」时才渲染。
  // 要让 Agent 跑起来，得有一个**可执行**的文本模型；而 `listOnboardingAgentCandidates` 要求该供应商
  // 的凭据能被 `decryptApiKeyRecord` 解出非空明文、且 `apiKeysByVendor[vendor].enabled === true`。
  //
  // 关键在后半句：渲染层写凭据的唯一入口 `upsertRendererCatalogVendorApiKey` 会**强制**
  // `sanitizeRendererVendorApiKeyMutation → { enabled: false }`（rendererCatalogMutation.ts:156），
  // 注释写明「渲染层的凭据写入只是配置，永远不能把供应商提升为可用，那是 certification 的职责」。
  // 也就是说：**任何只靠渲染层 API 播种的走查都造不出一个能跑的 Agent**——这是有意的 fail-closed 护栏，
  // 不是可以绕的障碍。绕过去（直接改盘上 catalog 文件 / 伪造 certification）就不再是真机走查了。
  //
  // 因此本走查**只证 A（画布面）**，B 面留给下列已有手段，别在这里造一个骗自己的绿：
  //   · 单测已覆盖同一判据：`channelModeReach.test.ts` 直接喂 (body, wireParamKeys) 断言
  //     `archetypeVariantAxisIsLive` / `archetypeModeIsVisible`，而提案卡与画布**共用**这两个函数
  //     （GenerationProposalEditor 与 NodeParameterControls 都 import 它们）——即「同一套收窄」这件事
  //     本身是由「同一个函数」保证的，不是靠两处各写一遍期望值。
  //   · 真要在 UI 上验 B，得走 agent-runtime 系列走查那条路（它们在有可执行凭据的环境里跑）。
  record('B（提案面板）如实声明未覆盖：渲染层无法播种可执行凭据 → 提案卡渲染不出来，见文件内注释')


  const summaryPath = path.join(shotsDir, 'observed-variant-axis.json')
  fs.writeFileSync(summaryPath, JSON.stringify(observations, null, 2))
  console.log('\n观察到的变体轴（DOM 读数）：')
  for (const [key, value] of Object.entries(observations)) {
    console.log(`  ${key.padEnd(34)} 变体=${value.variant === null || value.variant === undefined ? (value.variantPresent === false ? '不存在' : 'n/a') : JSON.stringify(value.variant)}  模式=${JSON.stringify(value.modes ?? [])}`)
  }
  console.log(`\n✅ 走查通过：${passed} 条判据 · 截图 ${path.relative(repoRoot, shotsDir)}/`)
} catch (error) {
  await shot('FAIL').catch(() => {})
  console.error(`\n${error?.message || error}`)
  await app.close().catch(() => {})
  process.exit(1)
} finally {
  await app.close().catch(() => {})
}
