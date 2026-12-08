# 方向检查：付费找回重启按 Run 续查时「可找回只写显示、不写运行记录」导致卡片翻回旧红卡（RW 类根因复盘）

**这一处的全图在哪**：`docs/engineering/seams.json` 的 `result-to-project`（当前 `checked: false`、`map: "无"`，已覆盖 `src/workbench/generationCanvas/runner/` 与 `electron/capabilityCore/canvasShotRunApi`，补充 `src/workbench/generationCanvas/store/nodeRunOutcome.ts`、`src/workbench/generationCanvas/store/canvasSnapshotNormalizer.ts`、`src/workbench/production/releaseUnknownSubmission.ts`、`electron/capabilityCore/appIntegrationCanvasShot.ts`）。全链路：错误卡「去重新取回」`NodeErrorReport.tsx:182` → `reopenRecoverableNode` / 主进程 `readCanvasOpenRuns` → `synchronizeCanvasOpenRuns` → 节点事实写口 `nodeRunOutcome.ts`（`projectNodeDisplay` / `retrievalReopenedPatch` / `hostOpenRunPatch`）+ 装载收敛 `canvasSnapshotNormalizer.ts:convergeStuckMidFlightNode` → 开项续查 `ProductionCanvasLandingHost.tsx:68` → `resumeRecoverableProjectTasks` → `recoverNodeResult` → `pollCanvasShotRun`。

## 触发

- `node scripts/fix-churn.mjs` 命中 14 天热点文件与概念：`recoverTaskActions.ts`（`src/workbench/generationCanvas/runner/` 14 天第 9 次）、`nodeRunOutcome.ts`（14 天第 4 次）、`appIntegrationCanvasShot.ts`（14 天第 4 次）、`canvasRunActions.ts` / `canvasStoreTypes.ts`（14 天第 3 次）、`releaseUnknownSubmission.ts`（`src/workbench/production/` 14 天第 3 次），以及 `canvas.run-outcome-delivery`、`canvas.shot-run`、`canvas.run-progress-durability`。
- 真付费复现证据（0.25 切版抽检 `docs/evidence/2026-12-07-paid-025/pr0-retrieval-FAILED.json`，跑于 `870cd1d8a`）：`tests/ux/run-retrieval-recovery-real.paid.mjs` 下单 `apimart/gpt-image-2`（`task_01M964C3R6280W58Z086W88N2C`），断网重开 → 点重新取回又失败 → 老项目错误卡点「去重新取回」→ 解封重开后，120 秒内卡片一直停在 `error`（旧红卡「去重新取回」），未显示「正在拉取」也未在预算内落地。

### 0. 一句话根因

渲染层存在两处「只改节点显示 `node.status`、不改或猜不准任务记录 `node.runs`」的旁路（`reopenRecoverableNode` 调不带号的 `setNodeStatus('recoverable')` 以及 `synchronizeCanvasOpenRuns` 调 `setNodeRecoveryPresentation`，且 `CanvasOpenRunEntry` 未携带 `runRecordId`），违背了「运行记录是唯一正本、节点显示一律从记录重算」的不变量；结果一到重启续查按 `runId` 写状态或进 `projectNodeDisplay` 重算时，仍为 `error` 的 `runs[0]` 立刻把卡片翻回旧红卡。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 0.25 PR0 真付费抽检 `pr0-retrieval-FAILED.json`（`reopenRecoverableNode`） | `recoverTaskActions.ts:383` 调不带 `runId` 的 `setNodeStatus(id, 'recoverable', node.error)`，`statusPatch` 找不到未结束的 `run` 而放行了 `node.status = 'recoverable'`，`runs[0].status` 却仍停在 `'error'`；重开后 `resumeRecoverableProjectTasks` 调 `recoverNodeResult` 带 `runId` 写 `running`，`statusPatch` 走 `projectNodeDisplay(node, runs)` 瞬间把显示算回 `'error'`；同时 `run-retrieval-recovery-real.paid.mjs` 等上游出图只给了 120s（`operations: 8`）而非付费出图档（`turns: 1`） | 只写显示不写记录导致重算回滚类 |
| `synchronizeCanvasOpenRuns` 同步主进程开着的单（`releaseUnknownSubmission.ts`） | 此前 `CanvasOpenRunEntry` 只带 `runId`（`canvas-<runRecordId>`）而不带 `runRecordId` 与 `startedAt`，`synchronizeCanvasOpenRuns` 调 `setNodeRecoveryPresentation` 只改 `node.status` 不建/不改记录，一重算或切页就和 `runs` 分家 | 身份未随跨层载荷传递 + 旁路写显示类 |
| `#1121` 夜跑 `RUN-RECOVER` 组 52/53/55（`generation-idle` / `generation-lock-exit-approved` / `generation-lock-exit`） | 三者处于同一「重启续查 / 放行重发 / 三面恢复」交接域，但失败现场分别为自动续查/动作按钮（52）、429 普通失败超时（53）、英文丢包提交确认后等 POST（55），依协调 `#1586#issuecomment-7461677818` 留作 PR0 合入后独立分单核验，不与本次根因硬混 | 同域相邻待复验条目（已分流） |

### 2. 为什么这一类会一直出现

1. **只改 `node.status` 的展示旁路绕开了 `runs` 正本**：之前为了「不污染运行记录」特意保留了 `setNodeRecoveryPresentation` 与无号 `setNodeStatus(..., 'recoverable')`，允许在 `runs` 全是已结束态时把界面摆成 `recoverable`。只要下一刻任何带 `runId` 的动作（重开自动续查、进度回写、其他 run 结算）触发 `projectNodeDisplay(node, runs)`，展示立刻回弹到 `runs[0].status`（旧红卡）。
2. **主进程开着的 Run 缺少渲染层记录号身份**：`appIntegrationCanvasShot.readCanvasOpenRuns` 已有 `open.runId`（即 `canvas-${runRecordId}`），却没把 `runRecordId` 和 `startedAt` 透给渲染层，逼着渲染层要么只改 `node.status`，要么去猜 `runs[0]`。
3. **老存盘兼容需要同核消化**：历史版本已落盘过「`node.status === 'recoverable'` 但 `runs[0].status === 'error'` 且带 `taskId`」的节点，若不在装载收口统一按 `retrievalReopenedPatch` 翻正记录，老项目重开后仍会翻红。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | **适用（主落点）**：创作者点完「去重新取回」且记录已交出或待取回时，重启自动续查期间面板必须摆出「正在拉取」（`running`），不能挂着「生成结果未能安全落入项目 / 去重新取回」旧红卡 | `src/workbench/generationCanvas/runner/retrievalReopenDisplay.test.ts`（续查门控未放行前断言 `node.status === 'running'`、`error === undefined`） |
| ⑪ 能选到 | 不适用：非模型目录筛选或能力暴露问题 | — |
| ⑫ 点了=以为的 | **适用（主落点）**：创作者在老错误卡点「去重新取回」以为已切回免费取回并可等待落地；修前重开后卡片变回旧红卡且需要重新点，修后重开自动显示正在拉取并在上游出片后不点即落地、POST 仍为 1 | `tests/ux/run-retrieval-recovery-real.rehearsal.walk.mjs` `restart-blocked` 场景与 `tests/ux/run-retrieval-recovery-real.paid.mjs` |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 只要 store 接口继续保留只写显示不写 `runs` 的 `setNodeRecoveryPresentation` 或允许无号 `setNodeStatus('recoverable')` 覆盖已结束 `runs`，任何新入口（任务中心、分镜格、开项同步）一调它，下次 `projectNodeDisplay` 重算必翻回旧态 | `pnpm vitest run src/workbench/generationCanvas/runner/retrievalReopenDisplay.test.ts` |
| 2. 若 `CanvasOpenRunEntry` 不携带 `runRecordId` 和 `startedAt`，点生成后未及落盘即强退重开，渲染层既补不出对应 `runId` 的记录，后续续查与再发确认也无法按号对齐到主进程那一笔 | `pnpm vitest run src/workbench/generationCanvas/runner/generationOpenRuns.test.ts` |

### 4. 靶子独立性检查

- 真付费靶子 `tests/ux/run-retrieval-recovery-real.paid.mjs` 与免费演练 `tests/ux/run-retrieval-recovery-real.rehearsal.walk.mjs` 在本轮前已存在；其中 `restart-blocked` 此前把 `unblockVendorOrigins` 与 `finishJobs` 同时执行，导致重开瞬间任务已完、跳过了「上游仍在跑时重开后卡片先显示正在拉取」这一段窗口。本轮先把上游完成推迟到重开断言 `running|success` 之后（`upstreamDone`），并在真付费脚本改用常规出图等时预算（`turns: 1`），让免费演练先稳定复现同一症状再转绿。
- 没有「修对了反而掉分」的先例；仅更新 `appIntegrationCanvasShot.test.ts`（C2/C7）与既有单测桩的 `CanvasOpenRunEntry` 新字段 `runRecordId`、`startedAt`。

### 5. 这一整块归谁（P0）

这一整块：画布单镜运行态从主进程开项同步、创作者「去重新取回」到重启自动续查落地期间的记录与节点展示单一投影。
归谁：src/workbench/generationCanvas/store/nodeRunOutcome.ts:91（`projectNodeDisplay` / `retrievalReopenedPatch` / `hostOpenRunPatch` / `statusPatch` 唯一节点事实与显示投影核）+ src/workbench/generationCanvas/events/canvasWriteBoundary.ts:156（`RunStateWriters` 编译期闭集）+ electron/productionRun/canvasShotRunIndex.ts:36（`canvasRunRecordIdOf` 反查单一映射）
我们哪里绕开了它：src/workbench/generationCanvas/store/canvasRunActions.ts:35 原有 `setNodeRecoveryPresentation` 与 `src/workbench/generationCanvas/runner/recoverTaskActions.ts:383` 原调无号 `setNodeStatus(id, 'recoverable', node.error)` 只改节点 `status` 而不改 `runs`，且 `electron/capabilityCore/appIntegrationCanvasShot.ts:194` 此前未在 `CanvasOpenRunEntry` 带上 `runRecordId` 与 `startedAt` 供 `src/workbench/production/releaseUnknownSubmission.ts:58` 按号落记录。

- **现成库判定**：属于 Nomi 画布节点运行记录、恢复语义与本地项目快照的独有领域边界（`docs/engineering/self-written.json` 中 `electron/capabilityCore/canvas*` 与 `src/workbench/generationCanvas/runner/` 对应），无通用第三方库可替代；已在本文件同提交同步更新 `docs/engineering/concept-owners/canvas.run-outcome-delivery.json` 废除旧的「只改展示不改 runs」约定。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留 `setNodeRecoveryPresentation` 和无号 `setNodeStatus('recoverable')`，在 `performRecoverNodeResult` / `projectNodeDisplay` 里特判「如果 `node.status === 'recoverable'` 就别覆盖成 `error`」 | 改数行 | **必再出现**：显示和 `runs` 两份真相继续打架，任何新入口、撤销/重做、装载收敛或后台事件重放都会再次把显示翻回红卡 | 每次新写口都得补「别覆盖 `recoverable`」特例，冲突不断 | 否 |
| **换一种做法（推荐）** | **源头消除双轨展示（route-deletion + type-or-schema + shared-core）**：① 物理删除 `setNodeRecoveryPresentation` 并用 `RunStateWriters` 类型闭集锁死；② `nodeRunOutcome.ts` 新增 `retrieval-reopened` 与 `host-open-run` 结局，且 `statusPatch` 拒绝给已有全结束 `runs` 的节点写无号 `recoverable`；③ 主进程 `CanvasOpenRunEntry` 随负载携带 `runRecordId` 与 `startedAt`；④ 装载收敛 `convergeRecoverableDisplay` 自动把历史只改显示的旧存盘翻正进记录 | 中（涉及主进程回包字段、store 结局联型、装载收口及 4 组测试桩同步字段） | **同类不会再从显示旁路出现**：构造上已不存在不经 `runs` 写出 `recoverable` 的路径，显示永远由 `projectNodeDisplay(node, runs)` 算出 | 需同步旧单测桩里手写的 `CanvasOpenRunEntry` 形状，无兼容回退包袱 | **是（协调已定方向）** |
| 删掉 | 最小单位：删掉错误卡上的「去重新取回」按钮（`reopenRecoverableNode`）与自动续查对旧错误卡的放行 | 小，但直接废掉老项目 / 取回失败后的恢复入口 | 不再从该按钮触发，但 `synchronizeCanvasOpenRuns` 仍存在无记录旁路，且创作者失去付费错误卡找回能力 | 严重退化用户体验，直接损害 0.25 付费安全 | 否 |

### 7. 用户要权衡的核心

在主进程与渲染层彻底废除「只改显示不改任务记录」的旧约定（删掉 `setNodeRecoveryPresentation` 并让 `CanvasOpenRunEntry` 带号同步记录），保证创作者无论在线、关窗还是重启后看到的都是运行记录的唯一真相；`#1121` 的 52/53/55 按协调分工在本单合入后单开后续 PR 复验收口（无需额外方向拍板，事后报用户）。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/runner/retrievalReopenDisplay.test.ts`（9 条：老错误卡 → 去重新取回 → 重开续查期间显示 `running` 而非旧红卡并出片落地且不铸令牌；重开查错回 `recoverable`；标记失败不自动查；老存盘只改显示未改记录的兼容收口；无任务号不翻；有记录节点写不出与记录矛盾的不带号 `recoverable`）
- `src/workbench/generationCanvas/runner/generationOpenRuns.test.ts`、`shotResultOwnership.test.ts`、`multiResultOwnership.test.ts`、`canvasSingleSubmitCharacterization.test.ts`、`electron/capabilityCore/appIntegrationCanvasShot.test.ts`、`electron/capabilityCore/canvasOpenRunsRecovery.test.ts`、`src/workbench/production/ProductionCanvasLandingHost.projectScope.test.tsx`、`src/workbench/creation/storyboard/exec/storyboardBatchOwnership.test.ts`
- `tests/ux/run-retrieval-recovery-real.rehearsal.walk.mjs`（含 `restart-blocked` 先断网→去重新取回→解封重开时上游未完先显 `running` 再不点落地）与 `tests/ux/run-retrieval-recovery-real.paid.mjs`
