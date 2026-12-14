#!/usr/bin/env node
// 设计实验室门岗（2026-09-06）。
//
// 背景：用户当天拍板——**以后 UI 交付的定义 = 「实验室截图拍板 + 视觉基线绿」**，
// 不再靠手写 HTML 样张 + 人眼对比。样张与实现是两套代码描述同一个东西，中间靠人脑翻译，
// 漂移是结构性的。实验室把翻译层删掉了；本门岗守住实验室自己不腐坏。
//
// 它查五件事：
//   1. **注册表可解析、id 唯一**——`labStates.mjs` 那把源码正则一旦解析不出东西就当场红，
//      而不是静默地少截一张图（漏项在 CI 输出里和「本来就没有这个状态」长得一模一样）。
//   2. **设计文档的形态覆盖**——21 形态 + P0 17 件索引里的每一件，注册表里必须有对应状态。
//      设计文档新加一个形态而实验室没跟上 = 红。
//   3. **基线 ↔ 注册表一一对应**——多一张孤儿 PNG（状态删了图没删）或少一张（状态加了没录基线）都红。
//   4. **视觉比较**——CI 硬比拍板图；本机用同机渲染的 merge-base 比相对变化。
//   5. **陈列格声明它镜像的真实调用点**（2026-09-07 用户抓到的系统性缺陷，见下）。
//
// 关于第 5 条（`mirrors`）：
//   primitive 陈列三屏一直宣称「屏幕上那格就是**现役 React 组件**渲染的，不是手画样张」。
//   这话只对了一半——**组件是真的，props 是夹具作者编的**。于是一格可以「技术上是真组件」
//   却完全不像真实使用，而它顶着「这是真组件」的名义，比手画样张**更**容易误导。
//   活标本：`pf-06` 的比例分段给 `NomiSegmented` 喂纯文字选项、还用了生产从不用的
//   `density="default"`，渲成「大空框配文字」；而真身（`InlineParameterBar.tsx`，2026-07-17
//   用户拍板）画的是**按真实宽高比的描边矩形**——那个框是这个控件的全部意义。
//   幸亏用户先看到了：这一格当时还没录基线，否则就把一个从不存在的设计钉成「应该长的样子」，
//   以后谁改回真实形态反而会被门岗判成回归。
//   所以每个陈列格必须声明 `mirrors`：它镜像的 `src/….tsx:行号`，或 `'none'`（零采纳件，
//   本格只是能力展示、生产尚无调用点）。缺字段红；指到不存在的文件或越界的行号也红——
//   陈旧的指路牌比没有指路牌更糟。
//
// 关于第 4 条的比较对象：CI 的 macOS 基准机硬比已拍板 PNG，判据与取回方式不变。
// 本机用同机、同浏览器渲染的 git merge-base HEAD origin/main 比当前代码，不再拿 CI 图作参考。
// 基准放在工作树外的机器 / 浏览器 / 视口 / 提交缓存，临时源码与当前未提交文件隔离；
// Playwright 自己生成快照与差异图，逐格报告变化、新增、删除和本机不稳定格。
// 本机变化不阻断、合并以 CI 为准；服务器、页面或基准渲染失败非零，不能冒充没变。
// 实现与生命周期见 tests/ux/design-lab/localRelative.mjs；模式判定见 visualMode.mjs。
//
// 关于第 4 条**失败了怎么说**（2026-09-06 重修）：
//   在此之前，Playwright 只要非零退出，这里就一律说「视觉基线不符，差异图在 test-results/ 下」。
//   那句话有两个没被验证过的断言。实测反例：46 条用例全体 ERR_CONNECTION_REFUSED、
//   一张 -diff.png 都没有，门岗照旧那么说，于是人被指去找一批不存在的图。
//   现在结论由证据定（tests/ux/design-lab/failureTriage.mjs）：
//   有 -diff.png 才说像素不符；连接类错误单独、大声地报成基础设施失败。
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tscCommand } from './lib/tsc-run.mjs'
import { killProcessTree, processTreeSpawnOptions } from './lib/processTree.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { readLabStates, readCalibration, baselineDirFor, pendingApprovalScreens, LAB_SCREEN_IDS } = await import(pathToFileURL(path.join(repoRoot, 'tests/ux/design-lab/labStates.mjs')).href)

const { triageLabRun, collectDiffImages, formatLabFailure } = await import(pathToFileURL(path.join(repoRoot, 'tests/ux/design-lab/failureTriage.mjs')).href)
const { inspectLabPort, formatForeignHolder, labChildEnv } = await import(pathToFileURL(path.join(repoRoot, 'tests/ux/design-lab/labServer.mjs')).href)
const { LAB_ORIGIN, LAB_RESULTS_DIR } = await import(pathToFileURL(path.join(repoRoot, 'tests/ux/design-lab/playwright.config.mjs')).href)
const { createStageClock } = await import(pathToFileURL(path.join(repoRoot, 'tests/ux/design-lab/labBudget.mjs')).href)
const { currentRunnerIdentity, decideVisualMode, describeRunner, isCiEnvironment, visualVerdict } = await import(pathToFileURL(path.join(repoRoot, 'tests/ux/design-lab/visualMode.mjs')).href)

const screenFlagIndex = process.argv.indexOf('--screen')
const requestedScreenArg = screenFlagIndex >= 0 ? process.argv[screenFlagIndex + 1] : undefined
const SKIP_VISUAL = process.argv.includes('--structure-only')
// 推送前钩子用（2026-10-09，#1145 在 CI 才撞到 mirrors 行号越界）：只跑注册表 / 基线 / mirrors 这些纯 node 的结构检查，跳过要几十秒的 tsc 和像素比对。
// 判据一字未动，只是少跑两块；完整版仍是 pnpm run check:design-lab（CI）。
const MIRRORS_ONLY = process.argv.includes('--mirrors-only')
// CI 矩阵用（2026-12-14，docs/engineering/direction-checks/2026-12-14-design-lab-per-state-check-budget.md）：
// `--lane visual` 只跑结构检查 + 像素基线；`--lane orphan` 只跑逐格短末行 / 词中断行，可带 `--shard i/n`（Playwright 原生分片，按格切）。
// 不带 `--lane` 与今天一样两道都跑（本机、gates 全量档、package.json 的 check:design-lab）。判据一字未动，只是分机器跑。
const laneIndex = process.argv.indexOf('--lane')
const LANE = laneIndex >= 0 ? process.argv[laneIndex + 1] : 'all'
if (!['all', 'visual', 'orphan'].includes(LANE)) {
  console.error(`❌ --lane 只认 visual / orphan（收到 ${LANE}）。`)
  process.exit(1)
}
const shardIndex = process.argv.indexOf('--shard')
const SHARD = shardIndex >= 0 ? process.argv[shardIndex + 1] : undefined
if (SHARD !== undefined && (LANE !== 'orphan' || !/^[1-9]\d*\/[1-9]\d*$/.test(SHARD))) {
  console.error('❌ --shard 只能和 --lane orphan 一起用，写法是 i/n（例：--shard 2/3）；像素基线整道留在一台机器上，证据与取回（design-lab:accept）才是一份。')
  process.exit(1)
}

const errors = []
const fail = (message) => errors.push(message)
// 类型检查的结论单独存：它红了不再提前结束，结构检查和截图比对照样跑完，最后一起报
// （2026-11-14：模型菜单那个 PR 类型检查红了两轮，第三轮才第一次跑到截图比对，才看到 19 张基线对不上）。
// 所有出口都走 finish()，所以不管后面哪一段先结束，类型检查的红都不会被吞掉。
let typecheckError = null
// 时间预算（labBudget.mjs）：分道计时；到点不等这一道跑完，先点名是哪一道、多少分钟，再以红退出，抢在 CI 超时（只会写 cancelled）之前。
let activeChild = null
// 子进程自成进程组（processTreeSpawnOptions）：预算到点、或人在终端按 Ctrl-C，都要连 Playwright 的 webServer 一起收掉。
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { if (activeChild) killProcessTree(activeChild, 'SIGTERM'); process.exit(1) })
const stageClock = createStageClock({
  onExceeded: (verdict) => {
    console.error(`\n${verdict.message}`)
    if (activeChild) killProcessTree(activeChild, 'SIGTERM')
    setTimeout(() => process.exit(1), 3000).unref()
  },
})
const finish = (code = 0) => {
  stageClock.end()
  stageClock.dispose()
  const timing = stageClock.report()
  console.log(`\n${timing.message}`)
  if (!timing.ok) code = code || 1
  if (typecheckError) {
    console.error(`\n❌ 设计实验室门岗：类型检查未通过（上面其余结论照常给出；退出码按「任一项不过」算）：\n${typecheckError}`)
    process.exit(1)
  }
  process.exit(code)
}

// 短末行 / 词中断行（逐格；判据在 scripts/lib/orphanLineProbe.mjs，spec 在 design-lab.orphan-lines.spec.mjs）。
// 不比像素，所以单独一份 spec / 配置，免得它的失败被说成「视觉基线不符」。
async function runOrphanStage() {
  const label = SHARD ? `短末行（逐格，分片 ${SHARD}）` : '短末行（逐格）'
  console.log(`\n▶ 短末行门岗（design-lab.orphan-lines.spec.mjs${SHARD ? `，分片 ${SHARD}` : ''}）`)
  stageClock.begin(label)
  const exit = await new Promise((resolve) => {
    const child = spawn('npx', ['playwright', 'test', '-c', 'tests/ux/design-lab/playwright.orphan-lines.config.mjs', ...(SHARD ? [`--shard=${SHARD}`] : [])], {
      cwd: repoRoot,
      stdio: 'inherit',
      ...processTreeSpawnOptions(),
      ...(process.platform === 'win32' ? { shell: true } : {}),
      env: { ...labChildEnv(process.env), ...(requestedScreenArg ? { NOMI_DESIGN_LAB_SCREEN: requestedScreenArg } : {}) },
    })
    activeChild = child
    child.on('close', (code) => resolve(code ?? 1))
  })
  stageClock.end()
  if (exit !== 0) console.error('❌ 有文字的最后一行只剩 1–2 个真字，或中文断行落在词中间：看上面每条的屏 / 状态 / 末行；根上 text-wrap 被覆盖了就删覆盖，否则按 tests/ux/design-lab/orphanLineAllowlist.json 的格式写理由。')
  return exit
}

// `--lane orphan`：只跑逐格短末行，不做类型检查 / 结构检查 / 像素比对（那些在 visual 那一道）。端口归属照问：这一口被别的 worktree 占着，量的就是别人分支的 UI。
if (LANE === 'orphan') {
  const orphanPort = inspectLabPort('visual')
  if (orphanPort.status === 'foreign') {
    console.error(`\n${formatForeignHolder(orphanPort)}`)
    finish(1)
  }
  finish(await runOrphanStage())
}

// ── 0. 实验室代码本身的类型检查 ───────────────────────────────────────────────
//
// `tsconfig.json` 只 include `src/main.tsx` 并顺着 import 图走，而实验室**刻意**不在那张图里
// （那正是它进不了安装包的原因）。副作用是：实验室代码此前一行都没被类型检查覆盖——
// 一处少了一层 `../` 的相对路径能一路静默到 Playwright 跑十几分钟后整屏白屏。
// 防线建在最早能拦住的那层（R28）：先跑一遍 tsconfig.devlab.json，再谈截图。
//
// 堆上限归统一 tsc 入口；同类先例：docs/engineering/direction-checks/2026-11-14-design-lab-tsc-heap.md。
if (!MIRRORS_ONLY) {
  stageClock.begin('类型检查')
  const typecheck = spawnSync(
    ...tscCommand(['--noEmit', '-p', 'tsconfig.devlab.json']),
    { cwd: repoRoot, encoding: 'utf8' },
  )
  if (typecheck.status !== 0) {
    typecheckError = `实验室代码类型检查未通过（tsconfig.devlab.json）：\n${(typecheck.stdout || typecheck.stderr || '').trim()}`
    // 先报类型错误，再跑后面的（截图比对要十几分钟，不能让人等到最后才看到它）。
    console.error(`❌ ${typecheckError}\n↷ 类型检查没过，但结构检查和截图比对照常继续，结论一起报。\n`)
  }
}

stageClock.begin('结构检查')

// ── 1. 注册表 + 2. 设计文档覆盖 ────────────────────────────────────────────────
//
// 覆盖的真相源是**拍板文档的编号**，不是这份脚本里的一句 magic number：
// - agent-panel-v4：覆盖真相源不是一份编号清单，而是 `agentPanelV4Types.ts` 里的**词表本身**。
//   一行收据七态、任务卡五态、介入槽八 kind、权限三档——每一个成员都必须在实验室里有一格。
//   （旧 `agent-panel` 屏的「形态 1–21 + P0 件 1–16」随 v4 接线整屏删除：那 45 张画的是
//   已经不存在的组件，留着只会让门岗守一个不存在的契约。）
//   `input-streaming` 是唯一的例外：投影层永不产出它（`tool-call` 事件的 args 整包到达，
//   没有流式片段），实验室那一格留作词表完整性的展示，不算进"必须可达"的那批。
// - editing：剪辑面这一族形态出自「关闭剪辑面浮层被祖先 overflow 裁掉」那次根因修复
//   （docs/lessons/overlay-clipped-by-ancestor-overflow.md）。它还没有编号化的覆盖真相源，
//   所以这里只查注册表可解析 + 基线一一对应；等设计合同落定再补编号覆盖。
// - storyboard：分镜表 v6 设计合同的章节号。合同里每一条**有形态的**章节都必须在实验室里
//   至少有一个状态认领它（认领方式 = 该状态的 `source` 里写着这个章节号）。
//   新加一节而实验室没跟上 = 红；这正是"设计改了但没人画出来"最容易漏掉的地方。
/**
 * v4 的覆盖清单 = 词表成员，逐条抄自 `src/workbench/ai/v4/agentPanelV4Types.ts`。
 * 抄一份而不是运行时 import：门岗是 `.mjs`，而词表是 TS union（编译后不存在）。
 * 抄漏一个的代价由下面那条断言兜住——它要求**每个** id 都能在注册表里找到。
 */
const V4_REQUIRED_STATES = [
  // ③ 一行收据 · 七态
  'v4-tool-input-streaming', 'v4-tool-input-available', 'v4-tool-approval-requested',
  'v4-tool-approval-responded', 'v4-tool-output-available', 'v4-tool-output-denied',
  'v4-tool-output-error',
  // ④ 任务卡 · 五态
  'v4-task-queued', 'v4-task-running', 'v4-task-complete', 'v4-task-failed', 'v4-task-stopped',
  // ⑤ 介入槽 · 八 kind
  'v4-intervention-irreversible', 'v4-intervention-reversible', 'v4-intervention-reject-reason',
  'v4-intervention-spend', 'v4-intervention-question', 'v4-intervention-plan',
  'v4-intervention-credential', 'v4-intervention-deviation',
  // ⑧ composer · 权限三档（工作方式三档已于 2026-09-06 拍板 ① 删除，不再有对应格）
  'v4-composer-permission-request', 'v4-composer-permission-direct',
  // ⑦ 收起坞 · 五档状态（`agentPanelV4DockStatus.ts::V4DockStatus`）
  // 2026-09-06 用户改：收起态从「右侧 32px rail 上的两颗 icon」换回「右上角 Nomi logo + 状态叠加」。
  // 词表加一档就得画一格，正是这条断言的意义。
  'v4-dock-logo', 'v4-collapsed-running', 'v4-collapsed-needs-confirm',
  'v4-collapsed-done', 'v4-collapsed-failed',
  // ② 助手文本三态 · ① 用户气泡 · ⑥ 队列 · ⑧ Context 环
  'v4-assistant-streaming', 'v4-assistant-complete', 'v4-assistant-interrupted',
  'v4-user-plain', 'v4-queue-mixed', 'v4-context-ring',
]
const STORYBOARD_SECTIONS = [
  '§2.1', '§2.2', '§2.3', '§2.4', '§2.4.1', '§2.6', '§2.7',
  '§2.9', '§2.10', '§3.1', '§3.2', '§3.3', '§4.1', '§4.2', '§4.3', '§4.4',
]
const statesByScreen = new Map()
for (const screen of LAB_SCREEN_IDS) statesByScreen.set(screen, readLabStates(screen))

const v4Ids = new Set(statesByScreen.get('agent-panel-v4').map((state) => state.id))
for (const required of V4_REQUIRED_STATES) {
  if (!v4Ids.has(required)) {
    fail(`Agent 面板 v4 词表成员「${required}」在实验室里没有对应状态 —— 加了一个状态词却没画它`)
  }
}

const storyboardSources = statesByScreen.get('storyboard').map((state) => state.source).join(' | ')
for (const section of STORYBOARD_SECTIONS) {
  // 加边界：`§2.4` 不该被 `§2.4.1` 顶掉（前者讲几何、后者讲作用域，是两件事）。
  const matcher = new RegExp(`${section.replace('.', '\\.')}(?![0-9.])`)
  if (!matcher.test(storyboardSources)) {
    fail(`分镜表 v6 合同 ${section} 在实验室里没有任何状态认领（在该状态的 source 里写上章节号）`)
  }
}

// ── 3. 生产不可达 ────────────────────────────────────────────────────────────
//
// 实验室进不了生产包，靠的是「它是另一个根 HTML 入口，而 vite build 只吃 index.html」。
// 这条只要被人不小心破坏（把 lab 接进 index.html 的模块图、或给 rollup 加 input），
// 实验室代码就会被打进安装包。三道静态断言把这三种破法都钉住。
const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8')
if (/design-lab/.test(indexHtml)) {
  fail('index.html 引到了 design-lab —— 实验室会被打进生产包')
}
const viteConfig = fs.readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8')
if (/rollupOptions[\s\S]{0,400}?\binput\b/.test(viteConfig)) {
  fail('vite.config.ts 给 rollupOptions 加了 input —— 多入口一旦开启，design-lab.html 可能被打进生产包；改了这里就得同步改本门岗')
}
const productionImports = []
const walkSrc = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) { walkSrc(full); continue }
    if (!/\.tsx?$/.test(entry.name)) continue
    if (full.includes(`${path.sep}devlab${path.sep}`)) continue
    const code = fs.readFileSync(full, 'utf8')
    if (/from\s+['"][^'"]*devlab\//.test(code)) productionImports.push(path.relative(repoRoot, full))
  }
}
walkSrc(path.join(repoRoot, 'src'))
if (productionImports.length) {
  fail(`生产代码 import 了 devlab：${productionImports.join(', ')} —— 实验室会被打进生产包`)
}

// ── 4. 基线 ↔ 注册表 ─────────────────────────────────────────────────────────

const calibration = readCalibration()
const runnerIdentity = currentRunnerIdentity()
const visualMode = decideVisualMode({ identity: runnerIdentity, calibrated: calibration.calibratedRunner, ci: isCiEnvironment() })
// CI 的 macOS 机器上，新状态缺基线不在结构这一关拦：视觉那一关会把它判成「快照缺失」照样红，
// 同时产出这一格的新图供 design-lab:accept 取回——在这里先拦，新状态就永远拿不到第一张基线。
// 本机（local-relative）也一样：推送前钩子在这里拦，PR 推不上去，CI 就永远产不出第一张图（11-09 弹窗迁移撞上，
// 10-18 起没有新状态进来过）。合并照样被拦：CI macOS 视觉关判「快照缺失」红，Linux 上这一关（skip-platform）仍判缺基线红。
const missingBaselineIsVisualStage = visualMode === 'strict' || visualMode === 'runner-drift' || visualMode === 'local-relative'
// 「基线待用户拍板」的屏：见 calibration.json 的 why.pendingApprovalScreens。
// 没被人看过的屏没有可回归的对象，现在录基线只会把「今天碰巧长这样」钉成「应该长这样」。
const pending = pendingApprovalScreens()
let baselineTotal = 0
let stateTotal = 0
for (const screen of LAB_SCREEN_IDS) {
  const ids = new Set(statesByScreen.get(screen).map((state) => state.id))
  stateTotal += ids.size
  const baselineDir = baselineDirFor(screen)
  const baselineFiles = fs.existsSync(baselineDir)
    ? fs.readdirSync(baselineDir).filter((name) => name.endsWith('.png'))
    : []
  baselineTotal += baselineFiles.length
  const baselineIds = new Set(baselineFiles.map((name) => name.replace(/\.png$/, '')))
  // 孤儿基线照查：取回新图从来不删图，删状态没删图的欠账必须在这一次就暴露；
  // 待拍板的屏也照查孤儿——登记豁免的只有「还没录」，不是「录错了不用管」。
  if (!pending[screen]) {
    for (const id of ids) {
      if (baselineIds.has(id)) continue
      if (visualMode === 'local-relative') console.log(`↷ ${screen}/${id} 尚无 CI 拍板基线；本机仍按同机主分支比较`)
      else if (missingBaselineIsVisualStage) console.log(`↷ ${screen}/${id} 还没有基线：视觉那一关会判红并产出新图，用 pnpm run design-lab:accept 取回`)
      else fail(`${screen} 的状态 ${id} 没有视觉基线：PR 上 CI 的 Design Lab (macOS) 会产出新图，用 pnpm run design-lab:accept -- --run <运行号> 取回`)
    }
  }
  for (const id of baselineIds) {
    if (!ids.has(id)) fail(`孤儿基线 ${screen}/${id}.png：注册表里已经没有这个状态了，删掉它`)
  }
}

// ── 5. 陈列格 ↔ 真实调用点（mirrors）────────────────────────────────────────
//
// 只对 primitive 陈列三屏必填。另外 9 屏画的是**某个功能界面**的形态（Agent 面板、分镜表、
// 剪辑浮层……），它们镜像的是一整块界面而不是某个组件的调用点，「这一格对应哪一行」不成立；
// 把字段硬填满 180 格只会逼出一堆编造的行号，那正是这个字段要消灭的东西。
//
// 任何屏只要**填了**，就照验存在性——写下的指路牌必须是真的。
const MIRROR_REQUIRED_SCREENS = ['primitives-actions', 'primitives-forms', 'primitives-menu', 'primitives-surfaces']
// `'none'` = 零采纳件（设计系统提供了这个能力、生产还没有调用点）。写出来而不是省略，
// 是为了把「想过、确实没有」和「忘了写」分开——后者才是要红的那个。
const MIRROR_NONE = /^none\b/

for (const screen of LAB_SCREEN_IDS) {
  const required = MIRROR_REQUIRED_SCREENS.includes(screen)
  for (const state of statesByScreen.get(screen)) {
    const mirrors = state.mirrors
    if (!mirrors) {
      if (required) {
        fail(
          `${screen} 的陈列格 ${state.id} 没有声明 mirrors —— ` +
          `写上它镜像的真实调用点（'src/….tsx:123'，可给多条），` +
          `或写 'none — 零采纳件'（生产尚无调用点，本格只是能力展示）`,
        )
      }
      continue
    }
    for (const entry of mirrors) {
      if (MIRROR_NONE.test(entry)) continue
      const match = /^(.+?):(\d+)$/.exec(entry)
      if (!match) {
        fail(`${screen}/${state.id} 的 mirrors「${entry}」不是 'src/….tsx:行号' 也不是 'none…'`)
        continue
      }
      const [, relative, lineText] = match
      const absolute = path.join(repoRoot, relative)
      if (!fs.existsSync(absolute)) {
        fail(`${screen}/${state.id} 的 mirrors 指向不存在的文件：${relative}`)
        continue
      }
      // 行号越界 = 指路牌指到了文件外面。行**内容**变没变这里不判：那要么得把源码抄一份
      // （第二个真相源），要么得钉住行内容（改一个字就红）——两条都比问题本身更糟。
      const lines = fs.readFileSync(absolute, 'utf8').split('\n').length
      const line = Number(lineText)
      if (line < 1 || line > lines) {
        fail(`${screen}/${state.id} 的 mirrors ${relative}:${line} 越界（该文件只有 ${lines} 行）—— 代码挪过位置了，更新行号`)
      }
    }
  }
}

if (errors.length) {
  console.error('❌ 设计实验室门岗：')
  for (const message of errors) console.error(`   · ${message}`)
  finish(1)
}
if (MIRRORS_ONLY) {
  console.log('✅ 设计实验室结构 + mirrors 行号检查通过（--mirrors-only：未跑 tsc 与像素比对，完整版在 CI）')
  finish(0)
}

console.log(
  `✅ 设计实验室结构检查：${LAB_SCREEN_IDS.length} 屏、${stateTotal} 个状态、${baselineTotal} 张基线，一一对应；`
  + `${MIRROR_REQUIRED_SCREENS.length} 块陈列屏的每一格都声明了它镜像的真实调用点`,
)

for (const [screen, why] of Object.entries(pending)) {
  if (!LAB_SCREEN_IDS.includes(screen)) {
    console.error(`❌ calibration.json 登记了不存在的屏 ${screen}——登记过期了，删掉它`)
    finish(1)
  }
  console.log(`\n⚠️  ${screen} 屏的视觉基线**尚未拍板**，本次没有比对它的像素。\n   ${why}`)
}

// ── 5. 视觉基线 ──────────────────────────────────────────────────────────────

if (SKIP_VISUAL) {
  console.log('↷ --structure-only：跳过视觉比对')
  finish(0)
}
if (visualMode === 'skip-platform') {
  console.log(
    `↷ 视觉基线道在本平台（${process.platform}）不比对像素。\n` +
    `   基线由 CI 的 macOS 机器（${describeRunner(calibration.calibratedRunner)}）渲染；跨平台字体栅格化不同，逐像素比会红在平台上不是设计上。\n` +
    `   改了界面的 PR 由 CI 的 Design Lab (macOS) 任务比对。`,
  )
  finish(0)
}
if (isCiEnvironment()) {
  // 把这台机器的身份留在产物里：design-lab:accept 取回新图时据此更新 calibratedRunner。
  const runnerFile = path.join(repoRoot, 'outputs/design-lab/runner.json')
  fs.mkdirSync(path.dirname(runnerFile), { recursive: true })
  fs.writeFileSync(runnerFile, `${JSON.stringify(runnerIdentity, null, 2)}\n`)
}
if (visualMode === 'runner-drift') {
  console.log(`⚠️  这台 CI 机器（${describeRunner(runnerIdentity)}）与录基线的机器（${describeRunner(calibration.calibratedRunner)}）版本不同：照样比对，只按像素判红绿。`)
}

// 起跑前先问端口归属：这一口要是被别的 worktree 占着，跑出来的每一张图都是别人分支的 UI。
// 放在这里（结构检查之后、Playwright 之前）是为了在花掉十几分钟之前就说清楚。
const portVerdict = inspectLabPort('visual')
if (portVerdict.status === 'foreign') {
  console.error(`\n${formatForeignHolder(portVerdict)}`)
  finish(1)
}
if (portVerdict.status === 'unknown') {
  console.log(`↷ 端口 ${portVerdict.port} 的归属问不出来（${portVerdict.reason}）——继续跑，但这一趟没有归属证明。`)
}

if (visualMode === 'local-relative') {
  stageClock.begin('本机与 merge-base 相对比')
  const { runLocalRelative } = await import(pathToFileURL(path.join(repoRoot, 'tests/ux/design-lab/localRelative.mjs')).href)
  finish(await runLocalRelative({ repoRoot, runner: runnerIdentity, calibration, resultsDir: LAB_RESULTS_DIR, screen: requestedScreenArg }))
}

// 之前留下的差异图会让「这一趟有没有产出图」这个判据失真——先清干净，判据才成立。
fs.rmSync(LAB_RESULTS_DIR, { recursive: true, force: true })

const playwrightArgs = ['playwright', 'test', '-c', 'tests/ux/design-lab/playwright.config.mjs']
// 输出既要**实时给人看**（跑十几分钟总得看见进度），又要留一份给分诊读，所以是 pipe + 转发，
// 不是 stdio:'inherit'。inherit 时脚本自己看不见任何输出，于是只剩一个退出码可判——
// 「所有失败都说成视觉基线不符」正是这么来的。
const transcript = []
stageClock.begin('视觉基线')
const runStatus = await new Promise((resolve) => {
  const child = spawn('npx', playwrightArgs, {
    cwd: repoRoot,
    stdio: ['inherit', 'pipe', 'pipe'],
    ...processTreeSpawnOptions(),
    ...(process.platform === 'win32' ? { shell: true } : {}),
    // labChildEnv：把本机地址并进 NO_PROXY，免得 shell 里的 HTTP_PROXY 把「本机服务起来没有」的探测截走、误报基础设施失败。
    env: {
      ...labChildEnv(process.env),
      ...(requestedScreenArg ? { NOMI_DESIGN_LAB_SCREEN: requestedScreenArg } : {}),
    },
  })
  const tee = (stream, sink) => stream.on('data', (chunk) => {
    transcript[transcript.length] = String(chunk)
    sink.write(chunk)
  })
  tee(child.stdout, process.stdout)
  tee(child.stderr, process.stderr)
  activeChild = child
  child.on('close', (code) => resolve(code ?? 1))
})
stageClock.end()

if (runStatus !== 0) {
  const triage = triageLabRun({
    output: transcript.join(''),
    diffImages: collectDiffImages(LAB_RESULTS_DIR),
    exitCode: runStatus,
  })
  console.error(formatLabFailure(triage, { resultsDir: LAB_RESULTS_DIR, origin: LAB_ORIGIN }))
}
const verdict = visualVerdict({ mode: visualMode, pixelsPassed: runStatus === 0 })
if (verdict.kind === 'mismatch-other-runner') {
  console.error(
    `\n   这台机器（${describeRunner(runnerIdentity)}）不是录基线的那台（${describeRunner(calibration.calibratedRunner)}）：` +
    '如果差异图里只是字形 / 抗锯齿变了、界面没改，是镜像换了系统字体——确认后跑 pnpm run design-lab:accept -- --run <这次运行号> 重录。',
  )
}
if (verdict.kind === 'pass-other-runner') {
  console.log(`\n✅ 视觉基线全绿（这台 ${describeRunner(runnerIdentity)} 与录基线的 ${describeRunner(calibration.calibratedRunner)} 版本不同，像素都在容差内，不用重录）`)
}
if (verdict.kind === 'pass') {
  console.log('\n✅ 视觉基线全绿')
}

// ── 6. 短末行（文字换行的门岗，2026-12-13）────────────────────────────────────
// 同一批陈列格再跑一遍，量每段文字最后一行是不是只剩 1–2 个真字（实现在上面 runOrphanStage）。
// 像素那一遍红了就不再跑：先修画面，再谈换行。CI 里它是矩阵里单独的几格（--lane orphan --shard i/n），这里只在不带 --lane 时顺着跑。
let orphanExit = 0
if (LANE === 'all' && verdict.exitCode === 0) orphanExit = await runOrphanStage()
finish(verdict.exitCode || orphanExit)
