# 方向检查：macOS 冷启 Nomi Helper 误入桌面主进程闪出空白窗（Issue #1754）

> 触发：`node scripts/fix-churn.mjs` 命中 `electron/main.ts`（近 14 天第 4 个 fix）、`electron/productionRun/productionRunDesktopLifecycle.ts`（第 3 个）、概念 `desktop.launch-intent`（第 3 个）与概念 `host.quit-teardown`（第 19 个）；同时属 `#1629`（`docs/fixes/2026-11-23-issue-1629-mcp-background-focus.root-cause.json`）的冷启动情形复发。
> 逃逸账本结账挂的类检查：`tests/ux/full-walk/escapeLedger/USER-20261129-cold-helper-blank-window.json` → `classCheck: { kind: "matrix", file: "electron/productionRun/desktopLaunchIntent.test.ts" }`。

**这一处的全图在哪**：表外（桌面进程启动分流与单实例交接，详见 `docs/engineering/concept-owners/desktop.launch-intent.json` 与前序复盘 `docs/engineering/direction-checks/2026-11-23-mcp-background-launch-intent.md`）。

## 0. 一句话根因

`desktopLaunchIntent.ts` 在热启动（`classifySecondInstance`）里已经识别 `Nomi Helper` 可执行文件绝非用户交互启动，但冷启动唯一分类边界 `classifyProcessLaunch` 漏检了 `isHelperExecutable(argv[0]) / isHelperExecutable(execPath)`，导致外部宿主剥离 env 与脚本参数冷启 `Nomi Helper` 时落回 `interactive-desktop`，抢占 `SingletonLock` 并开出 1440×960 空白窗且引发 GPU / NetworkService 崩溃循环。

## 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| GitHub Issue #1629（热启动：Nomi 运行中启动 ChatGPT Desktop 抢回已收起主窗焦点） | 宿主剥离 `ELECTRON_RUN_AS_NODE` / `NOMI_MCP_STDIO` 后 `Nomi Helper` 进入 `main.js` 抢锁自杀并触发 `second-instance` 无条件亮窗 | 冷/热启动身份判定不完整，外部宿主可剥离 env |
| GitHub Issue #1754（冷启动：Nomi 未运行时 ChatGPT Desktop 启动或切回窗口拉起 `Nomi Helper` 闪出 1440×960 空白窗 + GPU/NetworkService 崩溃循环） | `classifyProcessLaunch` 漏检 `isHelperExecutable(argv[0])` 与 `process.execPath`（仅 `classifySecondInstance` 检了），当宿主同时剥离 env 与 `mcpNodeLauncher.js` 参数冷启 `Nomi Helper` 时落回 `interactive-desktop` 抢锁开窗 | 冷启动与热启动的「Helper 永非桌面主程序」不变量分叉（对称缺失） |
| 同类隐患：Preview 版 `Nomi Preview Helper` 及子 Helper（GPU/Renderer/Plugin）或 `argv[0]` 相对简写 | 原 `NOMI_HELPER_EXEC_RE` 只匹配 `Nomi Helper` 且只看 `commandLine[0]`，不覆盖 `Nomi Preview Helper` 与 `process.execPath` | 同上（可执行路径判据未按产品全族与 `execPath` 收口） |

## 2. 为什么这一类会一直出现

`#1634` 修 `#1629` 时补上了「带 MCP 脚本参数 → `mcp-stdio`」和「热启动 `second-instance` 遇到 `Nomi Helper` → 不亮窗」，但没有把「macOS 上 `Nomi Helper` 物理上永远不能充当桌面主进程（不论交互还是后台）」这一条源头不变量写进 `classifyProcessLaunch` 与统一启动守卫。只要任意新版宿主（如切到 owl 运行时的 ChatGPT Desktop）在不带 MCP 脚本参数与 env 的状态下探测/拉起 `Nomi Helper`，冷启动就会直接滑进完整 GUI 主进程。

### 三条体验铁律

落在 **⑫ 点了=以为的**：创作者只启动或切回 ChatGPT Desktop（从未打开 Nomi），预期桌面上绝不会凭空闪出 Nomi 空白窗口，也不会在 `~/Library/Logs/nomi/` 留下 30 次崩溃循环与游离 `SingletonLock`；而用户主动双击 `Nomi.app` / `Nomi Preview.app` 或开发态运行 `Electron` 时仍正常启动交互主窗。⑩ / ⑪ 不适用（与模型参数无关）。

## 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 宿主在 Nomi 未运行时以空 env + 空 args（或相对简写 `argv[0]`）拉起 `Nomi Helper`，仍落回 `interactive-desktop` 抢占 `SingletonLock` 并开窗 | `npx vitest run electron/productionRun/desktopLaunchIntent.test.ts electron/productionRun/productionRunDesktopLifecycle.test.ts` |
| 2. 安装 `Nomi Preview.app` 时，宿主拉起 `Nomi Preview Helper` 会在冷启动与热启动两边同时穿透防护 | 同上矩阵中 `Nomi Preview Helper` 冷启与 `second-instance` 用例 |
| 3. `stallMonitor` / `sessionExit` 若仅判 `isMcpStdioLaunch`，对新增的非桌面模式会误写桌面卡顿时间线与遥测退出标记 | `npx vitest run electron/diagnostics/stallMonitor.test.ts electron/telemetry/sessionExit.test.ts` |

## 4. 靶子独立性检查

- 原测试 `desktopLaunchIntent.test.ts` 只测了「`Nomi Helper` 触发 `second-instance`」，没有测「`Nomi Helper` 无 env/脚本冷启经 `classifyProcessLaunch` 与启动守卫零锁零窗退出」。
- 本次按先红后绿补充了 Issue #1754 冷启矩阵（含 `argv[0]` 简写 + `execPath`、`Nomi Preview Helper`、子 Helper、游离 `NOMI_LAUNCH_BACKGROUND=1`）与正对照（`Nomi.app`、`Nomi Preview.app`、开发态 `Electron`、`Nomi.exe`、父目录含 `Nomi Helper` 字样的正常 `Nomi`），以及启动守卫集成测试验证零锁零窗退出顺序，确保「什么都不做」与「全部拦下」都红。

## 5. 这一整块归谁（P0）

这一整块：Electron 桌面主进程启动身份分类、冷启动前置守卫与无损立即退出（`desktopLaunchIntent` + `runDesktopLaunchGate` + `quitTeardown`）。
归谁：Electron 43.4.1 官方 `app` 启动与退出 API（https://www.electronjs.org/docs/latest/api/app#appexitexitcode 与 https://www.electronjs.org/docs/latest/api/app#appdockhide-macos ）+ 仓库内启动身份唯一主人 `electron/productionRun/desktopLaunchIntent.ts:75` + 进程退出唯一主人 `electron/quitTeardown.ts:144`。
我们哪里绕开了它：`electron/productionRun/desktopLaunchIntent.ts:137` 在热启动 `classifySecondInstance` 里已拒绝 `isHelperExecutable`，但同文件冷启动入口 `classifyProcessLaunch`（`electron/productionRun/desktopLaunchIntent.ts:60`）漏掉了该判定且未读 `process.execPath`；`electron/main.ts:104` 此前把启动分流散写在顶层脚本里，无法在源头上阻止 `unexpected-helper-main` 进入 `requestSingleInstanceLock()` 与 `app.whenReady()`。

## 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `electron/main.ts` 里针对 `argv[0].includes("Nomi Helper")` 加一条 `if` 并直接写 `app.exit(0)` | 小 | 会：`execPath` 简写、`Nomi Preview Helper` 漏判；`stallMonitor`/`sessionExit` 仍按 `isMcpStdioLaunch` 漂移；绕过 `quitTeardown` 唯一退出主人被 ESLint 拦截 | 高（违反退出主人门岗且分叉） | 否 |
| 换一种做法 | 在源头唯一边界收口（P0 源头无错）：① `desktopLaunchIntent.ts#classifyProcessLaunch` 补齐 `isHelperExecutable(argv[0]) \|\| isHelperExecutable(execPath)`（覆盖 `Nomi Helper` / `Nomi Preview Helper` / 子 Helper 变体），排在 `mcp-stdio` 之后、`background-desktop`/`interactive-desktop` 之前，返回独立模式 `unexpected-helper-main`；导出 `isDesktopMainLaunch` 供 `stallMonitor` 与 `sessionExit` 共用；② 在 `productionRunDesktopLifecycle.ts` 收成唯一启动守卫 `runDesktopLaunchGate`，命中 `unexpected-helper-main` 时按序 `dock.hide()` → 写一条脱敏诊断日志 → 经 `quitTeardown#exitBeforeBoot(app, 0)` 立即退出，零锁零窗零能力核；③ `electron/main.ts` 委托同一守卫并短路所有顶层副作用 | 小-中（改动 7 个现有文件，无新依赖，`main.ts` 净减行） | 所有 macOS Helper 冷启 / 热启、`argv[0]` 简写、`Nomi Preview Helper` 均在唯一边界源头消灭，无法进入桌面主流程 | 极低；正对照锁定 `Nomi` / `Nomi Preview` / `Electron` / `Nomi.exe` 绝不误伤 | **推荐** |
| 删掉 | 删掉 MCP 宿主配置里的 `Nomi Helper` 启动项 | 中 | 老用户已写在 `~/.codex/config.toml` 等外部配置里的 `Nomi Helper` 仍会被宿主拉起，不解决冷启闪窗，且破坏离线/旧版 MCP 兼容（★1c） | 高（破坏既有用户配置） | 否 |

## 7. 用户要权衡的核心

在 `desktopLaunchIntent` 与 `runDesktopLaunchGate` 源头确立「macOS `Nomi Helper` 永非桌面主程序」硬不变量并经 `quitTeardown#exitBeforeBoot` 零锁零窗安静退出，既彻底消除冷启闪出 1440×960 空白窗与崩溃循环，又保持老用户 MCP 配置与正常 `Nomi` / 开发态 `Electron` 启动零回归。

## 特征测试清单（动结构前先锁住）

- 已有：`electron/productionRun/desktopLaunchIntent.test.ts`、`electron/productionRun/productionRunDesktopLifecycle.test.ts`、`electron/mainProcessLifecycle.test.ts`、`electron/diagnostics/stallMonitor.test.ts`、`electron/telemetry/sessionExit.test.ts`、`electron/quitLifecycleGuard.test.ts`、`electron/quitTeardown.test.ts`。
- 新增：上述测试中的 Issue #1754 冷启动矩阵（含 `execPath`、`Nomi Preview Helper`、子 Helper、游离后台 env 与 5 条正对照）与 `runDesktopLaunchGate` 零锁零窗集成测试。
