# 设计卡｜付费生成从派发到收尾只有一个 Run 主人

```
改动名：统一付费派发、恢复、取消与 Gen Task / Run，纳入 D2 交接　线/负责人：H1 #1 + H2 #1 + W10 L8，Mac1 发起盲审　类别：[花钱][长跑][可打断][其他]
```

**单向门，待 Mac1 盲审。L8「删任务卡」待用户拍板。** [H1 裁决 #7880244817](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880244817)、[H2 审计 #7880306800](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880306800)、[合卡与 L8 裁决 #7880482347](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880482347)。本卡只设一个执行主人。授权有效性由[Pricing / Spend 卡](2026-12-20-design-card-h2-pricing-spend-owner.md)定义。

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
| 续作 → 原单结果能取回 → 可恢复项取回率 | `tests/ux/generation-lock-exit-late-result.walk.mjs` 加项目版本回读，100% |
| 一致 → 聊天、节点、任务中心同一尝试 → 状态一致率 | `tests/ux/full-walk/playbooks/pb05-pause-resume.walk.mjs` 四时刻逐镜比对，100% |
| 安全 → 恢复、急停或双击额外提交 → 未授权出站率 | `tests/ux/generation-lock-exit-dispatch-seam.walk.mjs` 加真实发送记录，0% |

## ★1b 连带界面

节点和任务中心按尝试显示排队、处理中、待核对、可取回或失败。Agent 回执指向同一节点，MCP 回报可执行动作。通知按终态去重，停止说明哪些已送出，错误卡保留核对、取回和重新授权。切项目不串回执。

## ★1c 老用户｜在途任务逐笔接管

原项目、模型、设置、账号、版本、任务中心和画布入口原样保留。首次打开由主进程在完成初始盘点前暂停该项目新派发，取得仓库锁，读取旧版同一份项目绑定、Run 事件和快照、批准、预算、意图、运行信封、节点运行记录及索引。先核格式版本和完整性，按项目 UUID、代次、runId、jobId、attempt 对齐，保留旧 click、命令号、远端任务号、合同及收据。禁止按节点当前画面推断是否发过。

| 旧版事实 | 升级时唯一动作 | 何时可以继续 |
|---|---|---|
| 草稿、待批、只有窗口同意 | 草稿与选择保留，失主窗口的临时同意撤回，重读待决定项 | 人或既有策略按当前条件批准，重启不代点 |
| 已批准、没有派发意图 | 校验同一项目代次、门、job 摘要、余额、同意期限、停机和派发证据 | 全部吻合且确证未发才续队列，否则只让该项重新确认或核对 |
| `submit_intent_persisted`、`submitting`、`submission_unknown` | 先查受理凭据和历史，明确未写出才回到安全出口。可能发过且无任务号则保留占用，显示核对 | 允许查供应商、本人确认放弃原单跟踪或明确批准另一尝试。核对、解除均零 POST |
| 有可靠回执、轮询中、下载或校验中 | 受理证据先于旧快照。远端号只续查，同步响应只重做本地落地，未完成素材校验后按原 attempt 幂等入库 | 到期、无网络、无凭据时保留断点，重连原账号继续，绝不拿合成号查远端 |
| 已请求取消、已分离或已有终态 | 禁止派余项，核远端终态。迟到结果归原版本，不覆盖新尝试或复活删除节点。已完成只重建投影 | 远端确认才标远端取消，已完成可直接打开 |
| 索引丢失、旁账缺段、版本超前、身份冲突 | 重建可派生索引。部分批次、签名或绑定不一致保全原件、隔离该项并给核对入口，不把坏记录读成空 | 其他项目照常。旧数据可只读查看，确认修复后从上次完整提交续跑 |

按旧格式优先只读归一，首次写前留存原件，记录接管游标。中途退出按已提交命令号恢复。**降级**先停新派发、排空或冻结在途、保留最新凭据。原格式项目可由旧版打开，未证明旧执行器能识别新核销前只允许隔离副本查看，不得恢复旧快照重发。需要升格式时遵从[版本读闸裁决](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880244817)。

**upgrade-path 硬门**　`electron/capabilityCore/canvasOpenRuns.test.ts:64-81` 的 v0.24.0-canvas-interrupted 和 `electron/capabilityCore/appIntegrationCanvasShot.test.ts:634-653` 的 v0.24.0-canvas-unknown 必须真盘回放。另以旧版真进程采集待批、已批未发、已受理、下载中、取消中、完成及混批，置于 `tests/fixtures/old-user-data/` 并附来源。每类连续重启两次并降级演练，核原 ID、授权、预算、实际请求、版本与回执。手写快照和只有状态断言均不通过。

## ★2 谁说了算与调用方表

归谁：主进程 `electron/productionRun/productionRunRepository.ts:502-530` 的命令事务是 Run 唯一写者。将 `canvas.shot-run` 登记的执行职责从 `createCanvasShotRuns` 迁入该事务。沿用 `production.run-lifecycle-settle`、`production.run-lock`、`production.batch-side-ledgers`、`production.submission-admission`、`production.submission-dispatch-evidence`。观察者负责无窗口续查，收尾随同一事务提交。`node scripts/door-map.mjs createProductionGenerationSubmission createCanvasShotRuns createSubmissionOutbox` 与基线 `fa4d76a45` 反查如下。

| 来路与基线入口 | 目标边界 |
|---|---|
| `src/workbench/generationCanvas/runner/generationRunController.ts:126`、`src/workbench/generationCanvas/runner/generationRunController.ts:358-463`，分镜 `src/workbench/creation/storyboard/exec/storyboardRowActions.ts:445`，批量 `src/workbench/generationCanvas/components/batchPlanPreview.ts:127` | 单镜、批量、重做只交显式意图和显示投影，删除本地派发、重试与终态裁决 |
| `src/workbench/api/taskApi.ts:279-335` → `electron/preload/runtimeBridge.ts:84-98` → `electron/tasks/taskIpcHandlers.ts:41-155` | 按身份翻译 consent、withdraw、submit、poll、open-runs、resend-decide、release、run 和 result。读口不能变相启动提交。旧 grant-spend 退役见授权卡 |
| `electron/tasks/taskIpcHandlers.ts:160-198` | 候选测试与本机任务取消仍走本机身份校验。现有 tasks:cancel 只取消本地任务，不可冒充供应商已撤单 |
| `src/workbench/production/productionRunApi.ts:14-19`、`src/workbench/production/productionRunCommands.ts:28-54` → `electron/productionRun/productionRunIpc.ts:216-293` | 列表、读取、事件、订阅只看已提交版本。创建草稿、制作命令、分镜落地统一提交意图。冲突时按命令号重取原结果，不让渲染层自行换修订重发 |
| `src/workbench/production/releaseUnknownSubmission.ts:27`、`src/workbench/production/retryProductionRetrieval.ts:27`、`src/workbench/production/useProductionStatus.ts:85` → `electron/productionRun/productionRunIpc.ts:234-245` | 解除未知仅认主进程签给当前发送者、Run 与 job 的重发决定。取回只针对已有结果，暂停、恢复、取消走显式控制事件 |
| `electron/productionRun/productionActionIpc.ts:57`、`electron/productionRun/productionActionIpc.ts:90-127` → `electron/capabilityCore/canvasHandOver.ts:138-176` | 重做、继续批次、逐镜交接和撤销均复核目标。D2 交接用同一出价修订和镜头集合去重，确认后才把执行权交给单镜 Run |
| `electron/capabilityCore/appIntegration.ts:299`、`electron/capabilityCore/appIntegrationCanvasShot.ts:268`、`electron/capabilityCore/appIntegrationCanvasShot.ts:740-785`、`electron/capabilityCore/appIntegrationRunObservation.ts:44` | capabilityCore 只做命令适配与只读投影，派发、租约、失主接管与孤儿恢复移交主进程 Run 主人 |
| `electron/capabilityCore/generationDomain.ts:127`、`electron/productionRun/productionGenerationSubmission.ts:322-403`、`electron/productionRun/submissionIntent.ts:293` → `electron/productionRun/generationSubmission.ts:14-32` | Agent、外部宿主及独立意图入口合到同一个提交转换。删两套受理回调各判结果的路径 |
| `electron/productionRun/submissionOutbox.ts:320-349`、`electron/productionRun/submissionOutbox.ts:428-478` → `electron/capabilityCore/canvasTransportProvider.ts:172-173` → `electron/runtime.ts:334-438` | 保留预检、请求装配、协议传输和结果解码。runtime 移出准入、状态、缓存命中后的提交决策与重试，只有本次受权效果能到付费出口 `electron/vendor/vendorHttp.ts:149` |
| `src/workbench/taskCenter/TaskCenterButton.tsx:127-128`、`src/workbench/taskCenter/TaskCenterPanel.tsx:276-283`、`src/workbench/taskCenter/TaskCenterPanel.tsx:475-478` | 保留排队、批次刹车、单件取消、取消剩余与继续。把 `src/workbench/generationCanvas/runner/generationQueueStore.ts:2-15` 的调度职责迁到主进程，队列条目只投影。由 `electron/productionRun/productionRunService.ts:285-290` 唤醒正确驱动 |
| `src/workbench/production/ProductionCanvasLandingHost.tsx:67`、`src/workbench/production/useProductionStatus.ts:190`、`src/workbench/production/productionRunView.ts:113` | 画布落地、重发提示与任务中心按同一版本订阅，用户重发走新命令，读投影不能推进状态 |

### 五个原子写盘点、三个 Zustand 缓存与三处结果声明

审计给出计数，以下按源码中的写入职责逐个归类。**五个文件不等于五份完整 Run**。

| 现写点 | 收口或保留理由 |
|---|---|
| `electron/productionRun/productionRunRepository.ts:603-607` | 事件是提交依据，快照、命令索引与审批、预算旁账同属一个事务。保留重建旁账所需的完整事件内容，旧事件缺证据不可补造 |
| `electron/productionRun/productionRunRuntimeEnvelope.ts:124-154`、`electron/productionRun/productionRunRuntimeEnvelope.ts:240-255` | 受理和结果先存的恢复证据，只有仓库私有写口能更新。证据不能独立判生命周期 |
| `electron/productionRun/submissionIntent.ts:242-287` | 保留请求领用和 owner 绑定，归入仓库管理的去重记录。`electron/productionRun/productionRunIntentLog.ts:190-199` 是追加日志，保留核对，不另计为原子快照 |
| `electron/productionRun/productionRunLock.ts:256-280` | 租约和 fencing epoch 只排他。过期写者不得提交，失锁不等于未发送 |
| `electron/productionRun/canvasShotRunIndex.ts:55-75` | click 关联先保存到可恢复事实，再让查询索引与未收尾标记可重建。删标记不能释放在途 |
| `src/workbench/production/productionRunStore.ts:29`、`src/workbench/production/productionCanvasLandingStore.ts:28-34`、`src/workbench/generationCanvas/runner/generationQueueStore.ts:115` | 一份按项目、Run、revision 订阅的只读投影。删第二份 runs、队列自判运行与终态，展示排序可留。乱序忽略，缺版本重读。`electron/tasks/taskCache.ts:4` 只加速查找 |
| `electron/capabilityCore/core.ts:33-48`、`electron/capabilityCore/pollTaskToTerminal.ts:14`、`electron/vendor/fingerprintCache.ts:12` | `TaskResultLike` ×3 中间一处已是推导别名。以 `electron/runtime.ts:112-123` 为迁移起点，将唯一 TaskResult 放进 `electron/shared/contracts/`，解码后统一引用，删宽松副本与局部别名，缓存不能提供派发权 |

### W10 L8｜D2 交接与删功能边界

**「删任务卡」待用户拍板，由 Mac1 提交用户决定。** 推荐保留节点指向与任务中心，计划 Run 不出 Agent 任务卡，老转录的 `nomi.ui.task` 不渲染、不进模型上下文，删 `draft_shots` 写任务卡端口。保留起草、出价、逐镜确认、回执、版本采用和真正等人的入口。旧转录字节原样保留。代价是没有独立计划进度卡。

基线已体现这组三项的主要行为，不能当成本轮新删除或用户已批准。`electron/productionRun/productionPendingSpend.ts:108-120` 说明计划停在 draft、执行归画布单镜。`electron/shared/agentLane/laneProjection.ts:286` 已跳过旧记录。`electron/agentLane/laneExtendedTools.ts:172`、`electron/agentLane/laneExtendedTools.ts:238` 与 `src/workbench/ai/pointer/GenerationReceiptPointers.tsx:69` 给出回执路线。`git grep -nE 'appendTaskNote|onTaskCreated|taskCardFor' fa4d76a45 -- electron src` 无生产写卡命中。对照 `docs/plan/2026-12-18-agent-task-card-removal.md` 核原入口，未拍板不再删功能，也不重建第二份状态。

## ★3 源头无错与单源演进

沿用 `electron/shared/contracts/productionRunTypes.ts:105-125` 的持久状态词，升级为按阶段携带必需证据的判别联合。只接受「当前状态 + 明确事件 → 新状态 + 可执行效果」，穷尽匹配。待派发必须有 Spend 核准，已受理必须有可查任务号或同步受理凭据，未知只允许核对，已完成必须有结果引用。停止意图与远端结局分别记录，禁止任意 status 补丁跨阶段写入。

拟定的转换签名为 `transition(state, event) → { next, effects }`。其中 `Submit` 只从带有效授权和持久认领的分支产出，`Poll` 只接受远端任务号，`Materialize` 只接受已取回的响应，`Reconcile` 不持有提交能力。效果完成后只能携原尝试标识回送事件。`electron/productionRun/productionRunRepository.ts:303-317` 的只读恢复不写盘，接管由显式启动命令执行。

按项目代次、Run、job、attempt 与命令号去重，以 revision 和租约代次拒绝迟到写者。发送前复查停机与同意，核销、预留、意图、提交中一次持久提交。收据先留证再推进，崩溃重读只补未完成步骤。半批记录隔离，完整事件可重放，外部 I/O 不持长锁。实际派发身份随受理尝试冻结，`src/workbench/generationCanvas/runner/catalogTaskResolve.ts:128` 的 `generation.dispatched-attempt` 改读该事实，不从现节点倒推。沿用 `electron/productionRun/productionRunLifecycle.ts:72` 收尾与 `electron/shared/productionSubmissionActions.ts:2-22` 的可行动作，随实现删除旧写口并更新归属。代价为主进程负责续查，不能依赖窗口存活。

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

供应商空任务号、冲突回执和未知状态按 `electron/productionRun/submissionOutbox.ts:443-478` 分清拒绝、未发、落地失败和未知。磁盘撕裂按 `electron/productionRun/productionRunRepository.ts:541-549` 隔离。IPC 按受信发送者、项目代次和尝试核对。未知错误给核对或诊断，不猜密钥问题。

## ★7 性能

`tests/perf/scenarios/canvas-run-outcome-projection-200x20.json` 的 200 节点 × 20 条记录，投影中位 0.6 / p95 1.1 ms，预算 16 ms。启停、重连、迟到落地与 8 件并发按 `gen-landing-8-concurrent` 扩测。反馈 ≤100 ms、p95 ≤150 ms，交互期超过 50 ms 长任务为零，平移帧间隔 p95 ≤33 ms。`pnpm run perf:scenarios -- --id canvas-run-outcome-projection-200x20`，同法复跑并发场景，超预算不合。

## 8 真实条件

Windows、英文、最小窗口、真规模、干净安装、真付费、键盘全程均为 unverified。拍板图清单：核心重构不改布局。L8 按基线回归，若拍板引出可见变更先补逐态图与清单。

## ★9 验收与回滚

独立线先跑 `pnpm exec vitest run electron/productionRun/submissionOutbox.test.ts electron/productionRun/productionRunRepository.test.ts electron/capabilityCore/canvasOpenRuns.test.ts electron/capabilityCore/appIntegrationCanvasShot.test.ts electron/productionRun/productionPendingSpend.test.ts src/workbench/ai/lane/laneGenerateReceiptChat.test.ts`。在每个耐久写点前后杀进程，重放双窗口同意、失锁、旧 cursor、伪造缓存成功、旧号晚到、撤回与受理同拍。`tests/agent-runtime/lane-retired-task-note.test.mts:57-84` 验旧转录原件、可见消息和模型输入。中英 pb05 与真实两任务逐镜核 ⑩ 回执等于实际交接，⑪ 原模型仍可选，⑫ 停止、续查、另做符合手势。记逃逸及补齐提交。

回滚先阻止新派发，保全最新日志、核销与供应商回执，逐笔对账，按 ★1c 隔离旧执行器后 revert 实现提交。不能用回退代码当远端撤单。

## 独立验收

Mac1 盲审重点为受理落盘前崩溃、取消竞态和跨版本核销。实施后非作者线附编号、HEAD、报告链接、逐迁移双红与正例。专用工作树先免费演练 `tests/ux/generation-lock-exit-real.rehearsal.walk.mjs`，核拟定产物标记 `h1-run-owner-v1`，协调设单次硬上限后跑最小 `tests/ux/generation-lock-exit-real.paid.mjs`，对齐界面、收据、供应商账再扩。交 `upgrade-path`、`run-e2e-chain`、`spend-walks`、`spend-fault-injection`、`spend-paid-sample`、`agent-intent-eval`、`perf-scenario`，本卡不代签。
