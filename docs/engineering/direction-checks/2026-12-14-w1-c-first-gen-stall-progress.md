# 方向检查：首次生图主进程冷路径停顿与点击到等待空窗（W1 #1920 Item C）

**这一处的全图在哪**：表外。横跨启动后能力核预热与画布单镜派发（`electron/main.ts`、`electron/capabilityCore/appIntegration.ts`、`electron/capabilityCore/appIntegrationCanvasShot.ts`）、目录只读投影与凭据读缓存（`electron/catalog/catalogStore.ts`）、以及点击到等待面的渲染层反馈链（`src/workbench/generationCanvas/runner/generationRunController.ts`、`src/workbench/generationCanvas/nodes/GenerationWaitingSurface.tsx`）。

### 0. 一句话根因

宿主冷初始化、目录只读投影、画布点击提交与等待面语义共享了一条同步热路径，却没有按生命周期拆清「启动后分轮加载 / 画布传输按家供应 / 单发点击即时占位与可访问进度」四层职责。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| Windows W1 `#1920` 首次生图 `main-stall: 4,075ms` | `startCapabilityCore` 首窗后同轮加载整个 RPC/MCP 依赖图；首次 `submitCanvasShot` 经 `submissionProviders()` 同步构建整份规划注册表（212 模型，`330.9ms`）并重复查 `identity`（4 次）/ `providers`（2 次） | 生命周期未分层（首次交互替冷初始化买单） |
| 目录读取与快照推送重复读盘与整份深拷贝 | `getModelCatalogSnapshot()` 单次调用触发 6 次同步读盘、3 次整份 `structuredClone` 与重复解密；任意一家密钥锁住即取消缓存并牵连健康密钥重复解密 | 只读投影复用可变写口 |
| Windows W1 `#1920` `sawSpinner: false`、`sawProgress: false` | `confirmAndRunNode` 在进入 `queued` 前先串行等 `canvasResendDecide` 与无确认卡时也被白跑的 `withGenerationEtaStats` IPC；`GenerationWaitingSurface` 缺少原生 `role="progressbar"` 无障碍进度语义 | 点击到等待空窗 + 缺失标准无障碍语义 |
| Windows W1 `#1920` 迁移失败文案泄露 macOS 术语 | `electron/catalog/catalogStore.ts:472` 硬编码「请解锁系统钥匙串后重试」 | 平台特定术语硬编码 |

### 2. 为什么这一类会一直出现

此前每轮修补都把新防线（重发裁决、ETA 统计、目录可用性投影、单镜 Run 授权、RPC/MCP 暴露）直接顺手叠在首次点击的同步链路上，而特征测试默认从执行器或已预热状态起测，既看不到点击到 `queued` 之间的 IPC 空窗，也量不到首次 `liveGenerationRuntime.current()` 撞上画布派发的事件循环阻塞。

铁律：⑫ 点了=以为的 —— 创作者点下生成后应立即看到等待与标准可访问进度（`role="progressbar"`），不卡主线程也不因无弹窗的直发路径白等事件日志 IPC；最小证据：`canvasSingleSubmitCharacterization.test.ts`（裁决前已 `queued`、所有退出按号撤回）、`spendConfirmEtaAsync.test.ts`（直发不调 ETA）、`GenerationWaitingSurface.test.ts`（`role="progressbar"` 与 0 canvas draws）、`appIntegrationWarmup.test.ts`（单次 `identity`/`providers` + 启动分轮预热）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 每次新增内置模型档案，画布首次点击都会线性拉长主进程停顿（甚至触发 `stallMonitor` 冻结） | `electron/capabilityCore/appIntegrationWarmup.test.ts`：修改目录后调用 `canvasProviders()`，断言规划注册表构造次数仍为 `1` |
| 每次在单发前再加一道前置 IPC，点击到可见等待的空窗会继续变长 | `src/workbench/generationCanvas/runner/canvasSingleSubmitCharacterization.test.ts`：压住 `canvasResendDecide` 未返回时断言节点已处于 `queued` |
| 只要目录里多接一家供应商或有一家锁着，单次快照或只读列表都会放大同步读盘与整份 `structuredClone` | `electron/catalog/catalogReadCache.test.ts`：断言单次 `getModelCatalogSnapshot()` 读盘 1 次、整份目录克隆 0 次、健康密文解密 0 次 |

### 4. 靶子独立性检查

- 复现症状来自独立 Windows W1 体验走查（PR `#1920`）与真实 Electron `monitorEventLoopDelay` + `MutationObserver` 量测，非实现线自定靶子。
- 没有「修对了反而掉分」的先例；全部既有单测（含 `agentPanelSpendCardStop.e2e.test.ts`、`shotResultOwnership.test.ts`、`customConfigSecrets.test.ts`、`networkConfigSecrets.test.ts`）保持原断言不放宽。

### 5. 这一整块归谁（P0）

这一整块：桌面端首次生图冷路径调度、目录只读投影缓存、单节点点击即时反馈与无障碍进度语义
归谁：Node `node:timers/promises` (`setImmediate`) + WAI-ARIA 1.2 `progressbar` 标准（https://www.w3.org/TR/wai-aria-1.2/#progressbar ），以及本仓既有单一主人 `electron/main.ts:154`、`electron/capabilityCore/appIntegration.ts:67`、`electron/capabilityCore/appIntegrationCanvasShot.ts:152`、`electron/catalog/catalogStore.ts:90`、`src/workbench/generationCanvas/runner/generationRunController.ts:437`、`src/workbench/generationCanvas/nodes/GenerationWaitingSurface.tsx:4`
我们哪里绕开了它：`appIntegration.ts:210` 原先把整份规划 `runtime.current().bootstrap.providers` 与 `readCatalog()` 深拷贝绑进画布提交执行器；`catalogStore.ts:180` 原先在纯读快照里四次走写口 `readCatalog()`；`generationRunController.ts:514` 原先在无确认卡时仍提前调 `withGenerationEtaStats` 且等裁决回包后才投 `attempt-started`；`GenerationWaitingSurface.tsx:27` 原先未按 WAI-ARIA 1.2 输出 `role="progressbar"`

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在测试驱动放宽等待超时或仅加一层局部缓存 | 小 | 会：首次点击仍会同步构规划表，直发仍白读 ETA，等待面仍无标准 `progressbar` | 掩盖真实卡顿与无障碍缺口 | |
| 换一种做法 | 按职责拆清四层共享核：① `main.ts`/`appIntegration.ts` 分轮延后 `rpcServer` 并把规划预热挪到启动后独立轮，画布点击只用 `canvasProviders()`；② `appIntegrationCanvasShot.ts` 单笔复用 `identity`/`providers` 并在新单耐久点间让出主线程；③ `catalogStore.ts` 纯读共享冻结快照与按密文复用的成功解密结果，修复 L472 跨平台文案；④ `generationRunController.ts` 复用 `attempt-started`/`attempt-refused` 在裁决前即时占位并跳过无卡 ETA，`GenerationWaitingSurface.tsx` 按 WAI-ARIA 1.2 露出 `role="progressbar"` 并经 `NodeGeneratingOverlay`/`NodePointer` 同源绑定 `statusLabel={feedback.message}` | 中（6 个专属文件，零双轨回退） | 不会：单发共享同一运行号与占位/撤回闭环，画布传输物理上不触发规划注册表，纯读快照不克隆整份目录，等待面 `aria-label` 与可见状态条同源 | 低：既有授权/批量交接/锁定密钥重试契约全由特征测试守住 | ✅ |
| 删掉 | 删掉 `canvasResendDecide` 或 `GenerationWaitingSurface` 静态等待面 | 小 | 会造成重复扣费或丢失生成中反馈 | 高：破坏付费安全边界与已拍板设计 | |

### 7. 用户要权衡的核心

无需用户拍板：保持既有单发免弹窗、防重复扣费、零动画开销的静态等待外观与安全存储语义不变，同时显著降低首次发图主线程阻塞并补齐即时排队与无障碍进度反馈。

## 特征测试清单（动结构前先锁住）

- `electron/mainCredentialStartup.test.ts`：启动期凭据安全边界与能力核禁用守卫
- `electron/capabilityCore/appIntegrationCanvasShot.test.ts` + `electron/capabilityCore/appIntegrationWarmup.test.ts`：画布单镜提交单次 `identity`/`providers`、启动分轮预热且目录变动不阻塞画布点击
- `electron/catalog/catalogReadCache.test.ts` + `electron/catalog/customConfigSecrets.test.ts` + `electron/catalog/networkConfigSecrets.test.ts`：快照单次读盘、零整份克隆、锁定密文逐条重试与跨平台中性安全存储文案
- `src/workbench/generationCanvas/runner/canvasSingleSubmitCharacterization.test.ts` + `shotResultOwnership.test.ts` + `spendConfirmEtaAsync.test.ts` + `storyboardConfirmationGuard.test.ts`：点击即时 `queued`、直发零 ETA、全退出路径撤回占位、跨入口竞争不丢图
- `src/workbench/generationCanvas/nodes/GenerationWaitingSurface.test.ts` + `src/workbench/observability/generationFeedback.test.ts`：`role="progressbar"` 确定/不确定无障碍属性、同源 `statusLabel` 跨阶段 `aria-label` 与 `GenerationStatusBar` 同步、完成态移除、零 canvas draw 与无百分比时不画假进度条
