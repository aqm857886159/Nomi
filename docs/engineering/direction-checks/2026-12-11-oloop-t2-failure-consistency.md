# 方向检查：付费提交账本、任务结算与同步坏结果收口（O-loop T2）

**这一处的全图在哪**：表外（涉及 `outboundDispatchEvidence` 付费派发账本、`submissionOutbox` 提交结局、`generationSettlement` 任务结算与 `acceptedTaskResult` 同步回执恢复四处交接）。

### 0. 一句话根因

非付费旁路出网（遥测上报）、任务终态结算（`task.settled`）和同步确定性媒体校验失败三件事各自绕开了付费提交唯一边界（`outsidePaidDispatch` / `submissionOutbox.submitOnce`），导致 UI 错误卡、主进程遥测、渲染层遥测和一键反馈口径分裂，且同步坏图被提前写入的 `durableId` 吞成无限轮询。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| Bug 1：`network`（`ECONNREFUSED`）开启遥测后误报「可能已经扣费」 | `intakeClient.postIntake` 未包 `outsidePaidDispatch`，`AsyncLocalStorage` 将 `/v1/events` 的 200 记入付费派发账本 `ledger.open` | 非付费旁路污染付费派发账本 |
| Bug 2：`vendor` 5xx 导致 `task.settled` 与 UI / `generation.completed` / 一键反馈分裂 | `observeGenerationSubmit` 挂在 `submissionOutbox` 内层 `runtime.ts:284`，在 5xx 改写为 `SubmissionReceiptUnknownError` 之前就按 `generation.server` 结算 | 终态结算早于提交结局权威改写层 |
| Bug 3：`ours` 同步坏结果卡死在「生成中」（`b4b0f33f9` 回归） | `checkpointProfileCreate` 提前写下 `durableId` 后，`submissionOutbox.ts:395` 无条件因 `durableId` 返回 `queued` 吞掉 `result_landing_failed`，`recoverAcceptedTask` 又将 `GeneratedMediaValidationError` 原样抛出形成死循环 | 确定性媒体校验失败与可恢复下载中断未在共享边界分离 |

### 2. 为什么这一类会一直出现

「提交前未发出 / 供应商拒收 / 供应商已答复但确定性校验失败 / 供应商已答复但下载暂时中断 / 结果未知」五种事实此前被混压在 `durableId` 存在性与内层 `runTask` catch 里：
1. 遥测上报与付费派发共用 `appFetch`，但只有素材上传包了 `outsidePaidDispatch`；
2. 结算挂在内层 `runTask` 而不是最终改写层 `submissionOutbox`，凡是外层改写结局（5xx→`submission-unknown`、安全重试、受理收据恢复）必然分裂；
3. `b4b0f33f9` 为防重复下单在 `localizeTaskAsset` 前持久化了 `durableId`，但未区分「暂时性下载中断（可重放收据取回）」与「确定性坏字节（重放一万次都失败）」，且 `pb07-failure-kinds.walk.mjs` 位于子目录未被 `nightly-walk-selection.mjs` 顶层扫描覆盖。

#### 三条体验铁律

- **⑫ 点了=以为的**：点击生成遇到建连失败、5xx 或同步坏图时，画布错误卡、主进程 `task.settled`、渲染层 `generation.completed` 与一键反馈四处必须报告同一真实结局，且同步坏图不能假装「生成中」无限转圈。证据：`tests/ux/oloop-t2-induced-failures.walk.mjs`（顶层走查，自动进夜跑）及 `verify-nomi` 真窗读回。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任意开启遥测的用户在断网/代理拒连下点生成都会锁死节点并误报「可能已经扣费」 | `pnpm exec vitest run electron/telemetry/intakeClient.test.ts` 与 `node tests/ux/oloop-t2-induced-failures.walk.mjs`（`network`） |
| 任意 5xx 或安全重试都会在 `task.settled` 产生与 UI/反馈分裂或重复的结算事件 | `pnpm exec vitest run electron/telemetry/taskSettlement.test.ts` 与 `node tests/ux/oloop-t2-induced-failures.walk.mjs`（`vendor-5xx`） |
| 同步出图供应商返回不可解码字节时，重启或首次提交都会永久卡在「生成中」 | `pnpm exec vitest run electron/productionRun/submissionOutbox.test.ts electron/tasks/acceptedTaskResult.test.ts` 与 `node tests/ux/oloop-t2-induced-failures.walk.mjs`（`ours`） |

### 4. 靶子独立性检查

- 复现与判定靶子由独立走查线 L2 通过 `tests/ux/oloop-t2-induced-failures.walk.mjs` 真实 Electron 桌面应用复现先行抓出并交协调定案，本线 L3 在修前先跑出相同红灯再修。
- 协调明确拍板了 5xx 口径（四处均为 `nomi.submission-unknown`，`vendor` 类在走查中以 429 `generation.quota` 验证），避免了「修对了反而与旧靶子冲突」。

### 5. 这一整块归谁（P0）

这一整块：付费生成从派发记账、提交结局判定、任务终态结算到同步受理回执恢复的共享状态机。
归谁：付费派发账本归 `electron/outboundDispatchEvidence.ts:307`（`outsidePaidDispatch` / `observeSubmissionHandoffs`）；提交结局与受理收据归 `electron/productionRun/submissionOutbox.ts:380` 与 `electron/productionRun/paidSubmissionReceipt.ts:92`；任务终态结算归 `electron/tasks/generationSettlement.ts:62`（`observeGenerationSubmission`）。
我们哪里绕开了它：`electron/telemetry/intakeClient.ts:159` 直接调 `appFetch` 绕开了 `outsidePaidDispatch`；`electron/runtime.ts:284` 在 `submissionOutbox` 内部提前调用 `recordTaskSettlement` 绕开了最终结局改写层；`electron/productionRun/submissionOutbox.ts:396` 与 `electron/tasks/acceptedTaskResult.ts:17` 在 `durableId` 存在时绕开了 `result_landing_failed` 与确定性校验终态收口。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个遥测调用点手动包 `outsidePaidDispatch`，或把 `checkpointProfileCreate` 推迟到 `localizeTaskAsset` 之后 | 调用点漏包必复发；推迟 `checkpointProfileCreate` 会破坏 U-2 防崩溃重复下单 | 会：新增上报路由会再污染账本，推迟落盘会破坏同步恢复 | 高（破坏钱安全） | 不推荐 |
| 换一种做法 | 收敛到三处唯一共享边界：`postIntake` 统一包 `outsidePaidDispatch`；`task.settled` 上移到 `submissionOutbox` 外层的单一 `observeGenerationSubmission` 并删去内层提前结算；`paidSubmissionReceipt.deterministicMediaLandingFailure` 在 `submissionOutbox` 与 `acceptedTaskResult` 共同分离确定性校验失败与可恢复下载中断 | 改动集中在 6 个既有主进程文件与配套单测，不引入新依赖或双轨 | 不会：三类旁路在源头共享边界被物理封口，顶层走查自动进入夜跑守回归 | 低（已由 `paidSubmissionRecovery.integration.test.ts` 9/9 与中英走查全绿护栏） | **推荐（协调已拍板）** |
| 删掉 | 删掉 `checkpointProfileCreate` 同步收据或 `task.settled` 生成埋点 | 丧失 U-2 同步断连零重扣恢复或丧失 O-loop 核心可观测指标 | 破坏既有产品价值 | 不可接受 | 不推荐 |

### 7. 用户要权衡的核心

在严格不放松 5xx 防双扣与同步收据防重下单的前提下，把确定性本机故障与非付费旁路彻底从「结果未知 / 排队恢复」通道剥离，让用户和四处观测永远看到同一句真话。

## 特征测试清单（动结构前先锁住）

- `electron/telemetry/intakeClient.test.ts`（`postIntake` 在 `observeSubmissionHandoffs` 内上报不污染账本 + `ECONNRESET` 护栏）
- `electron/telemetry/taskSettlement.test.ts`（`observeGenerationSubmission` 外层单次结算：5xx→`nomi.submission-unknown`、429、安全重试、`connect_failed`、持久收据恢复）
- `electron/productionRun/submissionOutbox.test.ts`（同步收据 + `GeneratedMediaValidationError` 落 `result_landing_failed` vs 暂时下载中断保留 `provider_accepted`）
- `electron/tasks/acceptedTaskResult.test.ts`（`recoverAcceptedTask` 确定性坏字节立即终态 `failed` vs 暂时下载中断继续抛错重试）
- `electron/capabilityCore/paidSubmissionRecovery.integration.test.ts`（9/9 磁盘重开零重扣恢复护栏）
- `tests/ux/oloop-t2-induced-failures.walk.mjs`（中英双轨 6 类 + `vendor-5xx` 四处一致 + 真点取消 + 隐私零泄漏）
