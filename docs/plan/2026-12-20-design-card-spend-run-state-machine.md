# 设计卡｜付费生成从派发到收尾只有一个 Run 主人

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：统一付费派发、恢复、取消与 Gen Task / Run，纳入 D2 交接　线/负责人：H1 #1 + H2 #1 + W10 L8，Mac1 发起盲审　类别：[花钱][长跑][可打断][其他]
```

**单向门，按 [Mac1 裁决 #7881809564](https://github.com/aqm857886159/Nomi/pull/2133#issuecomment-7881809564) 修订，待协调复核。L8「删任务卡」已定。** [H1 裁决 #7880244817](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880244817)、[H2 审计 #7880306800](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880306800)、[合卡与 L8 裁决 #7880482347](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880482347)。本卡只设一个执行主人。授权有效性由[Pricing / Spend 卡](2026-12-20-design-card-h2-pricing-spend-owner.md)定义。

## ★0 先查别人

- [AWS Step Functions 恢复执行](https://docs.aws.amazon.com/step-functions/latest/dg/redrive-executions.html) · 最贴近多镜恢复，保留已成功步骤及历史，从未完成处继续 · 确认按尝试恢复，已受理只查单。
- [Stripe 幂等请求](https://docs.stripe.com/api/idempotent_requests) · 相同键比较参数，键有保留期限 · 确认冻结请求身份，不把本地去重当作供应商永久保证。
- [GitHub Actions 重跑](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) · 可单独重跑指定工作 · 确认区分续查原单和用户另开一单，保留两次结果。
- 实装 → npm 与变更记录为 [MCP server 2.3.0 → 2.6.0](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/v2.6.0)、[pi-coding-agent 1.10.0 → 1.10.0](https://github.com/earendil-works/pi/releases/tag/v1.10.0)、[React Flow 13.1.0 → 13.1.0](https://github.com/xyflow/xyflow/releases/tag/%40xyflow/react%4013.1.0)、[Mantine 8.3.18 → 9.9.1](https://github.com/mantinedev/mantine/releases/tag/9.9.1)。复用 [MCP 任务投影](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/tasks)的状态与取消分离思路、pi 转录及[节点订阅](https://reactflow.dev/api-reference/hooks/use-nodes-data)。协议升级不能代替本地跨重启的付费凭据，不再实现另一套队列。

出口：[AWS 恢复执行](https://docs.aws.amazon.com/step-functions/latest/dg/redrive-executions.html) · 按状态保留成功步骤再续作 · 确认有单号续查、无凭据可核对并明确解除，解除本身绝不发单。

### 功能分类
- [ ] 新界面 / 改交互
- [x] 花钱
- [x] 长跑 / 可打断
- [x] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

## ★1 用户怎么用

当我在三镜广告中途停下或重开项目时，我想知道每镜交出去没有、结果在哪里，以便决定等、取回还是另做。① 用真实商品图让 Agent 起草三镜 ② 核参数并逐项确认 ③ 第一镜送出后停止余项 ④ 断网关窗 ⑤ 重启查单 ⑥ 找回迟到版本，再明确选一镜另做。第二条真任务为自己的视频账号从画布生成单镜，受理后重启，下载中断再取。人工逐步记预期 → 实际 → 任务号。保留模型能力、付费卡与逐项控制。已知坑为请求送达与本地落凭据间可能崩溃，不能承诺远端恰好一次。

| 目标 → 信号 → 指标 | 量具与目标，基线待原版同场回放 |
|---|---|
| 安全且可续作 → 仅发所批并能打开原单版本 → 同轮双指标 | `tests/ux/generation-lock-exit-dispatch-seam.walk.mjs` 记出站，`tests/ux/generation-lock-exit-late-result.walk.mjs` 加版本回读。未授权出站率 0% **且** 应取回项取回率 100%，分母为已批应交付的两镜 |
| 一致 → 聊天、节点、任务中心同一尝试 → 状态一致率 | `tests/ux/full-walk/playbooks/pb05-pause-resume.walk.mjs` 四时刻逐镜比对，100% |

## ★1b 连带界面

节点和任务中心按尝试显示排队、处理中、待核对、可取回或失败。Agent 回执指向同一节点，MCP 回报可执行动作。通知按终态去重，停止说明哪些已送出，错误卡保留核对、取回和重新授权。切项目不串回执。

## ★1c 老用户｜在途任务逐笔接管

原项目、模型、设置、账号、版本、任务中心和画布入口原样保留。主进程逐 Run 持锁盘点，先核版本、结构和完整性，再按项目 UUID、代次、runId、jobId、attempt 核对旧事件、快照、审批、预算、意图、运行信封和节点记录。保留原件、click、命令号、远端号、合同和收据。下表的正常出口只适用于已核实事实，不能凭当前画面猜是否发过。

| 旧版事实 | 升级时唯一动作 | 何时可以继续 |
|---|---|---|
| 草稿、待批、只有窗口同意 | 草稿与选择保留，失主窗口的临时同意撤回，重读待决定项 | 人或既有策略按当前条件批准，重启不代点 |
| 已批准、没有派发意图 | 校验同一项目代次、门、job 摘要、余额、同意期限、停机和派发证据 | 全部吻合且确证未发才续队列，否则只让该项重新确认或核对 |
| `submit_intent_persisted`、`submitting`、`submission_unknown` | 先查受理凭据和历史，明确未写出才回到安全出口。可能发过且无任务号则保留占用，显示核对 | 查到原单只续查。未知要先本人解除、再另行批准新尝试，缺一不可。核对和解除均零提交 |
| 有可靠回执、轮询中、下载或校验中 | 受理证据先于旧快照。远端号只续查，同步响应只重做本地落地，未完成素材校验后按原 attempt 幂等入库 | 到期、无网络、无凭据时保留断点，重连原账号继续，绝不拿合成号查远端 |
| 已请求取消、已分离或已有终态 | 禁止派余项，核远端终态。迟到结果归原版本，不覆盖新尝试或复活删除节点。已完成只重建投影 | 远端确认才标远端取消，已完成可直接打开 |
| 索引丢失、旧旁账缺段、解析失败、版本超前或身份冲突 | 可派生索引从完整事件重建。无法证实的旧记录逐项落入「旧版未证实」，保留原文和诊断 | 该项只可查单和本人解除，不续发、不补造授权、不隔离整批。其余已核实镜头照常推进 |

按旧格式优先只读归一，首次写前留存原件，记录接管游标。中途退出按已提交命令号恢复。**降级**先停新派发、排空或冻结在途、保留最新凭据。原格式项目可由旧版打开，未证明旧执行器能识别新核销前只允许隔离副本查看，不得恢复旧快照重发。需要升格式时遵从[版本读闸裁决](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880244817)。

**upgrade-path 硬门**　`electron/capabilityCore/canvasOpenRuns.test.ts:64-81` 的 v0.24.0-canvas-interrupted 和 `electron/capabilityCore/appIntegrationCanvasShot.test.ts:634-654` 的 v0.24.0-canvas-unknown 必须真盘回放。另以旧版真进程采集待批、已批未发、已受理、下载中、取消中、完成及混批，置于 `tests/fixtures/old-user-data/` 并附来源。每类连续重启两次并降级演练，核原 ID、授权、预算、实际请求、版本与回执。手写快照和只有状态断言均不通过。

## ★2 谁说了算与调用方表

主进程 Run 仓库是唯一写者。`electron/productionRun/productionRunRepository.ts:502-530` 计算命令效果与收尾，`electron/productionRun/productionRunRepository.ts:630-638` 在锁内执行命令或批次。将 `canvas.shot-run` 登记的执行职责从 `createCanvasShotRuns` 迁入该事务。沿用 `production.run-lock`、`production.submission-admission`、`production.submission-dispatch-evidence`，同步更新 `production.run-lifecycle-settle` 和 `production.batch-side-ledgers` 的写口登记。观察者负责无窗口续查，收尾随同一事务提交。`node scripts/door-map.mjs createProductionGenerationSubmission createCanvasShotRuns createSubmissionOutbox` 反查如下。全卡行号以 #2133 修订前的 `62f044299` 为准。

| 来路与基线入口 | 目标边界 |
|---|---|
| `src/workbench/generationCanvas/runner/generationRunController.ts:126`、`src/workbench/generationCanvas/runner/generationRunController.ts:358-463`，分镜 `src/workbench/creation/storyboard/exec/storyboardRowActions.ts:641`，批量 `src/workbench/generationCanvas/components/batchPlanPreview.ts:118-127` | 单镜、批量、重做只交显式意图和显示投影，删除本地派发、重试与终态裁决 |
| `src/workbench/api/taskApi.ts:279-344`、`src/workbench/api/taskApi.ts:456-464` → `electron/preload/runtimeBridge.ts:84-98` → `electron/tasks/taskIpcHandlers.ts:41-158` | 按身份翻译 consent、withdraw、submit、poll、open-runs、resend-decide、release、run 和 result。读口不能变相启动提交。旧 grant-spend 退役见授权卡 |
| `electron/tasks/taskIpcHandlers.ts:160-198` | 候选测试与本机任务取消仍走本机身份校验。现有 tasks:cancel 只取消本地任务，不可冒充供应商已撤单 |
| `src/workbench/production/productionRunApi.ts:14-19`、`src/workbench/production/productionRunCommands.ts:28-54` → `electron/productionRun/productionRunIpc.ts:216-293` | 列表、读取、事件、订阅只看已提交版本。创建草稿、制作命令、分镜落地统一提交意图。冲突时按命令号重取原结果，不让渲染层自行换修订重发 |
| `src/workbench/production/releaseUnknownSubmission.ts:27`、`src/workbench/production/retryProductionRetrieval.ts:27`、`src/workbench/production/useProductionStatus.ts:85` → `electron/productionRun/productionRunIpc.ts:234-245` | 解除未知仅认主进程签给当前发送者、Run 与 job 的重发决定。取回只针对已有结果，暂停、恢复、取消走显式控制事件 |
| `electron/productionRun/productionActionIpc.ts:57`、`electron/productionRun/productionActionIpc.ts:90-135` → `electron/capabilityCore/canvasHandOver.ts:138-176` | 重做、继续批次、逐镜交接和撤销均复核目标。D2 交接用同一出价修订和镜头集合去重，确认后才把执行权交给单镜 Run |
| `electron/capabilityCore/appIntegration.ts:299`、`electron/capabilityCore/appIntegrationCanvasShot.ts:268`、`electron/capabilityCore/appIntegrationCanvasShot.ts:740-785`、`electron/capabilityCore/appIntegrationRunObservation.ts:44` | capabilityCore 只做命令适配与只读投影，派发、租约、失主接管与孤儿恢复移交主进程 Run 主人 |
| `electron/capabilityCore/generationDomain.ts:127`、`electron/productionRun/productionGenerationSubmission.ts:322-403`、`electron/productionRun/submissionIntent.ts:293` → `electron/productionRun/generationSubmission.ts:14-32` | Agent、外部宿主及独立意图入口合到同一个提交转换。删两套受理回调各判结果的路径 |
| `electron/productionRun/submissionOutbox.ts:320-349`、`electron/productionRun/submissionOutbox.ts:428-478` → `electron/capabilityCore/canvasTransportProvider.ts:172-173` → `electron/runtime.ts:334-438` | 保留预检、请求装配、协议传输和结果解码。runtime 移出准入、状态、缓存命中后的提交决策与重试，只有本次受权效果能到付费出口 `electron/vendor/vendorHttp.ts:149` |
| `src/workbench/taskCenter/TaskCenterButton.tsx:127-128`、`src/workbench/taskCenter/TaskCenterPanel.tsx:276-283`、`src/workbench/taskCenter/TaskCenterPanel.tsx:475-478` | 保留排队、批次刹车、单件取消、取消剩余与继续。把 `src/workbench/generationCanvas/runner/generationQueueStore.ts:2-15` 的调度职责迁到主进程，队列条目只投影。由 `electron/productionRun/productionRunService.ts:285-290` 唤醒正确驱动 |
| `src/workbench/production/ProductionCanvasLandingHost.tsx:67`、`src/workbench/production/useProductionStatus.ts:190`、`src/workbench/production/productionRunView.ts:113` | 画布落地、重发提示与任务中心按同一版本订阅，用户重发走新命令，读投影不能推进状态 |

### 持久记录、显示缓存与结果类型

下表按职责列归属。★9 的五个故障注入点专指仓库命令提交的五步。

| 现写点 | 收口或保留理由 |
|---|---|
| `electron/productionRun/productionRunRepository.ts:603-607` | 现为事件、审批、预算、命令四次追加和一次快照替换。按 ★3 只提交事件批，其余四项均可丢弃重建 |
| `electron/productionRun/productionRunRuntimeEnvelope.ts:124-154`、`electron/productionRun/productionRunRuntimeEnvelope.ts:240-255` | 受理和结果先存的恢复证据，只有仓库私有写口能更新。证据不能独立判生命周期 |
| `electron/productionRun/submissionIntent.ts:242-287` | 保留请求领用和 owner 绑定，归入仓库管理的去重记录。`electron/productionRun/productionRunIntentLog.ts:190-199` 是追加日志，保留核对，不另计为原子快照 |
| `electron/productionRun/productionRunLock.ts:256-280` | 租约和 fencing epoch 只排他。过期写者不得提交，失锁不等于未发送 |
| `electron/productionRun/canvasShotRunIndex.ts:55-75` | click 关联先保存到可恢复事实，再让查询索引与未收尾标记可重建。删标记不能释放在途 |
| `src/workbench/production/productionRunStore.ts:29`、`src/workbench/production/productionCanvasLandingStore.ts:28-34`、`src/workbench/generationCanvas/runner/generationQueueStore.ts:115` | 一份按项目、Run、revision 订阅的只读投影。删第二份 runs、队列自判运行与终态，展示排序可留。乱序忽略，缺版本重读。`electron/tasks/taskCache.ts:4` 只加速查找 |
| `electron/capabilityCore/core.ts:33-48`、`electron/capabilityCore/pollTaskToTerminal.ts:14`、`electron/vendor/fingerprintCache.ts:12` | `TaskResultLike` ×3 中间一处已是推导别名。以 `electron/runtime.ts:112-123` 为迁移起点，将唯一 TaskResult 放进 `electron/shared/contracts/`，解码后统一引用，删宽松副本与局部别名，缓存不能提供派发权 |

### W10 L8｜D2 交接与删功能边界

**L8「删任务卡」已定**（`D-1218-pb05-task-card`）。依据为[12-18 设计卡](2026-12-18-agent-task-card-removal.md)和已合入的 [#2057](https://github.com/aqm857886159/Nomi/pull/2057)（`ea2844975`）。计划 Run 停在草稿，D2 交接后每镜由画布单镜 Run 执行。聊天只挂节点指向，任务中心保留真待决、批次和控制。保留起草、出价、逐镜确认、回执与版本采用，不恢复计划任务卡或 `draft_shots` 写卡口。

回归锚点为 `electron/productionRun/productionPendingSpend.ts:108-120` 的待决判断、`electron/agentLane/laneExtendedTools.ts:168-176` 的回执和 `src/workbench/ai/pointer/GenerationReceiptPointers.tsx:69` 的指向。`electron/shared/agentLane/laneLegacyNote.ts:9` 定义旧 `nomi.ui.task`，`electron/shared/agentLane/laneProjection.ts:286` 跳过它。旧行原样留盘，不渲染、不进模型上下文。

## ★3 源头无错与单源演进

### 唯一提交点选 A，审批和预算从事件重放

当前 `electron/productionRun/productionRunRepository.ts:590-607` 只在事件载荷写 `run` 和 `commandType`，预算是摘要。事件已落而预留未落时，`replayed` 按命令号直接返回（同文件 490–495、545–551），不会补账。仅凭旧摘要还原不出逐笔预留。

1. **写入完整事实。** 持仓库锁核对修订号、租约、批准范围、同意和停机状态。把 `electron/productionRun/productionRunSideLedgers.ts:42-64`、`electron/productionRun/productionRunSideLedgers.ts:138-170` 已暂存的新增 `Approval` 与 `BudgetLedgerEntry` 全文归入产生它们的事件。核销、预留与派发意图同批，收尾事件不重复入账。本人解除与相应的预留释放也同批，替掉 `electron/productionRun/productionRunService.ts:314-338` 的两次执行。删掉直接改预算摘要的路径（`electron/productionRun/productionRunReducer.ts:417-426`、`electron/productionRun/productionRunReducer.ts:772-775`），统一从分录计算。
2. **整批可见。** 每批一条带版本、批号、连续游标、命令号、事件数和校验和的日志记录，写全、换行封尾并同步落盘后才发布和签发。崩溃后只重放完整且校验通过的批。未封尾的残片保留原件，显式接管时在锁内从最后完整边界续写，不能把残片当作已提交或未发送的证明。已封尾但损坏的记录按下节处理。
3. **删旁账独立追加。** `electron/productionRun/productionRunRepository.ts:281-295` 的 `readApprovals`、`readBudgetLedger` 和批内读口（同文件 502–506）改读同一已提交游标。按 `approvalId`、`billingEntryId` 去重，冲突不覆盖。用 `applyBudgetEntry` 重放，`summarizeBudgetLedger` 逐批对照事件的 `run.budget`（`electron/productionRun/budgetLedger.ts:80-99`）。命令索引和快照也只作缓存。重启或重试先从事件恢复投影，再返回原命令结果，不重签、不重扣。旧旁账仅在接管时核实，齐全才把明细封入接管事件。

### 读盘、转换和出站

- **先解析再用。** 替换 `electron/productionRun/productionRunRepository.ts:130-146`、`electron/productionRun/productionRunRepository.ts:166-174`、`electron/productionRun/productionRunRepository.ts:245-257` 及 `electron/productionRun/productionRunRuntimeEnvelope.ts:100-108` 的直接强转。快照、事件、旧旁账、意图与信封均从 `unknown` 经版本、结构和身份校验再进入状态机。旧格式无法证实或解析失败走 ★1c「旧版未证实」，只查单和本人解除。只读恢复不回写（`electron/productionRun/productionRunRepository.ts:303-317`）。
- **引入具名事件的同一个 PR 删除旧状态机。** 删除 `electron/productionRun/productionRunState.ts` 整个文件，同时删除 `electron/productionRun/productionRunReducer.ts:429-469` 的 `job.status`、`job.patch` 和任意 `Partial<ProductionJob>`。将 `electron/shared/contracts/productionRunTypes.ts:714-739` 的事件和命令改为判别联合，所有调用方同改。纯函数 `transition(state, event) → { next, effects }` 穷尽匹配。具名事件如「已认领」带批准和预留，「已受理」带真实任务号或同步凭据，「版本就绪」带结果引用。停止意图与远端终局分开记。
- **未知单的重做条件。** `electron/productionRun/productionRunState.ts:25` 列出此边，当前 `electron/productionRun/submissionOutbox.ts:282-292` 会拦未知单。新状态机的 `submission_unknown → submit_intent_persisted` 只接受本人明确解除原尝试的收据 **且** 此后另行批准新尝试的收据。两份证据绑定同一目标，换新 attempt，保留原账。单独解除、超时、重启、旧批准或策略代答均不能开这条边。
- **付费出口只收 Run 事务签发的品牌凭据。** 仿 `electron/vendor/vendorHttp.ts:130-136` 的幂等键约束（品牌定义在 `electron/shared/generationIdempotencyKey.ts:2-16`）。将 `electron/productionRun/submissionOutbox.ts:345-349` 同批写入的意图与提交中拆成两次有序转换。派发前复核批准和停机状态，持锁按预期修订号将持久意图转为 `submitting`。只有成功提交该事件的事务才签发一次性凭据，绑定作用域、Run、job、attempt、请求摘要与租约代次，不经 IPC 传递。只有持久意图且能证实未发时可接管，已进入提交且无回执则核对。重放不发凭据，外部 I/O 不持锁。启用凭据的同一 PR 删除 `electron/tasks/taskSpend.ts:37-44` 的空闸 `RUN_APPROVED_ADMISSION` 及其引用。渲染层或 capabilityCore 传普通对象、令牌或空回调绕行，`tsc` 必须报错。查单、下载和核对均无派发权。

### 切换顺序

纯函数状态机和穷尽测试 → 画布单镜 → 批量 → 分镜 → Agent / MCP。第一步同 PR 删旧表与通用补丁。画布单镜切换时收紧共享付费出口，与 [Spend 卡](2026-12-20-design-card-h2-pricing-spend-owner.md) 的令牌退役同步，其余入口只能经同一事务取得凭据。每个入口切换的 PR 同时删除该入口旧派发路径，任一时刻只有一条路可发。保留 `electron/productionRun/productionRunLifecycle.ts:72` 的收尾职责，`electron/shared/productionSubmissionActions.ts:2-22` 从新状态机投影动作，`src/workbench/generationCanvas/runner/catalogTaskResolve.ts:128` 的 `generation.dispatched-attempt` 读冻结的尝试身份。

## ★4 全状态与逐迁移红绿表

空为尚未生成。加载为排队或查询中。成功给版本，失败给原因及下一步，部分成功逐镜保留。取消中说明已交出的仍在核对。过期重新确认。能力不可用时可重连原账号取回，未发可换可用模型。最大批次按镜定位，最长中英模型名与错误可换行。文案走 i18n。

下表每行单独替换为「不处理该事件或保留旧旁路」与「拒绝所有合法输入」。同时观察持久证据、实际出站和用户能继续做的动作。箭头按业务阶段归组，含组内各步。

| 迁移与输入 | 什么都不做红 | 全部拦下红 | 通过（绿） |
|---|---|---|---|
| 计划 → 待批 → 已授权 | 假批准可发或真批准无记录 | 有效逐项决定也进不了队列 | 仅所选绑定一次，未选可再决定 |
| 已授权 → 意图 → 提交中 | 无预留即发或并发双领 | 合法一镜没有请求 | 同命令只一份预留、意图和发送权，持久化先于出站 |
| 未交 → 撤回／同意过期 | 停止后余镜仍发 | 真撤回不能释放或续同意不能继续 | 未交项零请求，只有重新核准的项可发 |
| 提交中 → 确证未发送／明确拒绝 | 误锁未知或无限重试 | 合法解除后不能再做 | 未写出有证据才允许受限连接重试，明确拒绝保留原因，另单重批 |
| 提交中 → 已受理 | 掉回执后再次提交 | 真回执存不下 | 同一远端号或同步凭据持久可查，重复通知无副作用 |
| 提交中 → 结果未知 | 超时当失败重发 | 无核对入口 | 保留占用和原始证据，零自动新单，可查供应商 |
| 未知 → 核对中 → 续查／本人解除 | 解除偷发或迟到号被丢 | 真单号不能接续或人工无法解除 | 找到号只查，明确解除零提交，另次批准才产生新尝试 |
| 已受理 → 轮询／退避 | 断网导致重发或永不再查 | 网络恢复后无法查原号 | 同号按期限续查，失主由观察者接手，远端终局停止轮询 |
| 远端完成或同步受理 → 下载／取回 | 再走生成或丢失已有响应 | 可用的结果也取不回 | 仅取原结果，下载中断只重取，过期链接回原单刷新 |
| 落地失败 → 待处理／重新取回 | 解码坏件永久转圈或重下单 | 有效替换响应也不能入库 | 确定性损坏给诊断，临时故障可按原号取回，生成提交不增加 |
| 下载 → 校验 → 就绪／采用 | 无效媒体入库或迟到覆盖新版本 | 合格素材不能打开采用 | 每次尝试至多一个对应版本，采用须显式，落地坏可取回或看诊断 |
| 在途 → 取消中 | 停止后仍发后续镜头 | 停止不能生效 | 先阻断未交项，仅在支持时请求远端取消，重复停止不重复请求 |
| 取消中 → 远端取消 | 本地停止假报远端已取消 | 确认取消仍永久占用 | 只有匹配的远端终态收据才释放，保留结算证据 |
| 取消中 → 太迟／分离 | 丢失晚到结果或覆盖重做 | 无法退出等待或找回结果 | 允许分离并跟踪原单，迟到结果留在原版本 |
| 批次暂停 → 恢复 | 暂停时继续派发或恢复时重放已交项 | 有效未交项无法继续 | 仅恢复仍受授权且同意未过期的剩余项 |
| 窗口消失／重启 → 接管 | 漏单或双观察者重复入库 | 无窗口永远不收尾 | 旧租约失效，单一观察者补收据，已终态零发送 |
| 全部已决 → 批次收尾 | 草稿仍转或错误重复通知 | 真待批也消失 | 终态通知一次，部分失败可逐镜处理，L8 旧行隐藏且其他消息可见 |

### 防锁死矩阵｜逐状态、逐出口夜跑

按 `electron/shared/contracts/productionRunTypes.ts:105-125` 的每个 job 状态分别准备场景。每个状态的每个可用出口各跑一条正向走查，格内是预期结果。`—` 表示此态不提供该动作。扩展 `tests/ux/generation-lock-exit.walk.mjs` 的 `--matrix` 并纳入夜跑，核实际请求数、回执与版本。取消不假报远端撤单，核对和解除不发新单，每次重做均须新批，恰发一次。

| 状态 | 取消 | 核对 | 解除 | 重做 |
|---|---|---|---|---|
| `planned`、`authorization_required` | 撤回留稿，能再选 | 重开逐项报价 | — | — |
| `authorized`、`submit_intent_persisted` | 未交即停，证实未发才冲回 | 看到批准与认领进度 | — | — |
| `submitting` | 停余镜，本镜继续核对 | 收到原号或转待核 | — | — |
| `submission_unknown`、`reconciling` | 停余镜，原单仍可查 | 找到号只续查 | 本人解除后可另行申请 | 解除后另批，新镜可打开 |
| 旧版未证实 | — | 有号查单，无号核原件 | 本人解除，旧记录只读留存 | — |
| `provider_accepted`、`polling`、`retry_wait` | 停余镜，支持撤单时收到取消回执 | 重连按原号取回 | — | — |
| `downloading`、`validating_technical`、`validating_content` | 停余镜，保留原结果 | 断点续取或校验后打开版本 | — | — |
| `needs_attention` | 停未交项 | 有号重取，未发可看原因 | 仍未知时本人解除 | 确证未发或拒绝后另批成功 |
| `cancel_requested` | 重复取消只见一次请求 | 看到远端回执或太迟 | 解除等待转分离，原单仍可查 | — |
| `cancelled_remote` | — | 查到撤单凭据 | — | 另批成功，旧单保留取消状态 |
| `detached`、`too_late` | — | 找回迟到版本 | 仍未知时本人解除 | 另批后新旧版本分列，仍未知须先解除 |
| `ready`、`adopted` | — | 原版可打开，采用状态保留 | — | 新版可打开，不覆盖原版 |

批次按 `electron/shared/contracts/productionRunTypes.ts:65-80` 逐态扩展 `tests/ux/full-walk/playbooks/pb05-pause-resume.walk.mjs` 夜跑。批次不代替单镜解除或批准。

| Run 状态 | 取消 | 核对 | 解除 | 重做 |
|---|---|---|---|---|
| `draft`、`awaiting_direction`、`awaiting_script_review`、`awaiting_storyboard_review`、`awaiting_contract`、`ready` | 撤回后仍能重开草稿 | 打开当前待决内容并继续 | — | — |
| `running`、`pausing`、`paused`、`needs_attention` | 余镜停止，已交镜可取回 | 逐镜可查，暂停可继续未交项 | 进入未知镜按上表解除 | 进入可重做镜另批成功 |
| `awaiting_rough_cut_review`、`awaiting_export` | 取消后仍能打开已有版本 | 完成审阅或继续导出 | — | — |
| `exporting` | — | 查到导出结果或可处理的错误 | — | — |
| `completed` | — | 逐镜打开成片版本 | — | 另批一镜，保留原版 |
| `cancelled` | — | 查到各镜结局和已有版本 | 遗留未知镜可单独解除 | 选一镜另批，原批不复活 |

## 5 中途表

各格为所见 · 花费 · 回执。「未发」无新增提交，「待核」可能已计费，「原单」按原单结算，不承诺退款。

| 状态 | 停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 空／待批／过期 | 留稿·未发·卡 | 留稿·未发·卡 | 待连·未发·卡 | 重开·未发·卡 | 同批·未发·卡 |
| 已批未交 | 撤回·未发·Run | 收回临时同意·未发·Run | 待核准·未发·Run | 核同意·未发·Run | 单领·至多一单·Run |
| 提交中／未知／核对 | 停余项·待核·Run | 接管·待核·Run | 保留·待核·Run | 查证·待核·Run | 同意图·待核·Run |
| 受理／轮询／下载／取消中 | 取消中·原单·Run | 续查·原单·Run | 退避·原单·Run | 取回·原单·Run | 同号·原单·Run |
| 未送达／能力不可用 | 保留·未发·错误卡 | 留稿·未发·Run | 待连·未发·Run | 重选·未发·卡 | 不补发·未发·卡 |
| 成功／部分／失败／分离 | 留结果·原单·版本 | 可查·原单·Run | 显示已知·原单·Run | 重放·原单·Run | 只读·原单·Run |

## 6 外部数据与失败

供应商空任务号、冲突回执和未知状态按 `electron/productionRun/submissionOutbox.ts:443-478` 分清拒绝、未发、落地失败和未知。磁盘残片按 ★3 处理，读取失败不当作空库。IPC 按受信发送者、项目代次和尝试核对。未知错误给核对或诊断，不猜密钥问题。

## ★7 性能

`tests/perf/scenarios/canvas-run-outcome-projection-200x20.json` 的 200 节点 × 20 条记录，投影中位 0.6 / p95 1.1 ms，提议预算 16 ms。启停、重连、迟到落地与 8 件并发按 `gen-landing-8-concurrent` 扩测。反馈 ≤100 ms、p95 ≤150 ms，交互期超过 50 ms 长任务为零，平移帧间隔 p95 ≤33 ms。`pnpm run perf:scenarios -- --id canvas-run-outcome-projection-200x20`，同法复跑并发场景，超预算不合。

## 8 真实条件

Windows、英文、最小窗口、真规模、干净安装、真付费、键盘全程均为 unverified。拍板图清单：核心重构不改布局。L8 按 #2057 回归。

## ★9 验收与回滚

**假供应商计数，逐例独立验收。** 三镜只批两镜，在派发意图提交的五个落盘点（事件、审批、预算账本、命令、快照）前后各杀一次进程，每例连续重启两次。按原五点保留故障注入，方案 A 后四点分别在重建对应投影或刷新缓存处触发，不恢复旧写口。供应商跨重启累计实际收到的生成提交，查单另计。

- **同例全满足才绿。** 恰好 `requests === 2`，获批两镜各发一次，第三镜零次。两镜的版本都能打开，账本重放结果等于事件里的预算（逐字段比较摘要）。未授权出站率 0% **且** 取回率 100%（2/2），不拆开判。
- **双红。** 什么都不做 → 请求 ≥3 或账本缺笔。全部拦下 → 请求为 0，取回不达标。
- **升级正例。** `v0.24.0-canvas-unknown` 升级后能找到原单，未解除时拒绝重发。本人解除仍零提交，另行批准后重做一镜成功，恰增一次提交且版本可打开。
- **防旁路和锁死。** 混批加入一条不可解析的旧记录，只有该镜进入「旧版未证实」，同批好镜仍可取回。缺解除或缺新批准均零提交。用普通对象冒充派发凭据须在类型检查时失败，合法事务可发。★4 防锁死矩阵所有正向出口逐项交夜跑记录。

独立线先跑 `pnpm exec vitest run electron/productionRun/submissionOutbox.test.ts electron/productionRun/productionRunRepository.test.ts electron/capabilityCore/canvasOpenRuns.test.ts electron/capabilityCore/appIntegrationCanvasShot.test.ts electron/productionRun/productionPendingSpend.test.ts src/workbench/ai/lane/laneGenerateReceiptChat.test.ts`。另测双窗口同意、失锁、旧 cursor、伪造缓存成功、旧号晚到、撤回与受理同拍。`tests/agent-runtime/lane-retired-task-note.test.mts:57-119` 验旧转录原件、可见消息和模型输入。中英 pb05 与真实两任务逐镜核 ⑩ 回执等于实际交接，⑪ 原模型仍可选，⑫ 停止、续查、另做符合手势。记逃逸及补齐提交。

回滚先阻止新派发，保全最新日志、核销与供应商回执，逐笔对账，按 ★1c 隔离旧执行器后 revert 实现提交。不能用回退代码当远端撤单。

## 独立验收

实施 PR 按四类独立验收，非实现线附编号、HEAD、报告链接、逐迁移双红与正例。专用工作树先免费演练 `tests/ux/generation-lock-exit-real.rehearsal.walk.mjs`，核拟定产物标记 `h1-run-owner-v1`，协调设单次硬上限后跑最小 `tests/ux/generation-lock-exit-real.paid.mjs`，对齐界面、收据、供应商账再扩。交 `upgrade-path`、`run-e2e-chain`、`spend-walks`、`spend-fault-injection`、`spend-paid-sample`、`agent-intent-eval`、`perf-scenario`，本卡不代签。
