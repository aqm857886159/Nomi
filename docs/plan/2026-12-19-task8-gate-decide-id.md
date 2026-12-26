# 任务 8 设计卡：任务中心 `gate.decide` 认 Run 现存待批门（修复带冒号门号被拒）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

> 分支：`fix/task8-gate-decide-colon-id`（基于 `origin/main` `b841fe1f2`）
> 档位：**严（四类 · 付费路径）**；根因合同：[`docs/fixes/2026-12-19-gate-decide-colon-id.root-cause.json`](../fixes/2026-12-19-gate-decide-colon-id.root-cause.json)

## 9 格设计卡

- ★0 先查别人（≥3 条出处 · 做法 · 对决定的影响）：
  1. `docs/engineering/concept-owners/production.command-id.json` + `electron/shared/productionRunCommandId.ts:7-10` · 2026-09-29 旧案中渲染层手拼 `detach-canvas:<runId>:<nodeIds>` 被同一条 `/^[A-Za-z0-9._-]{1,160}$/` 正则拒掉，最终把「造号规则」收成唯一模块而非放宽正则 · 本次同样不放宽 `PRODUCTION_RUN_IDENTIFIER_PATTERN`，避免连带 `projectId` / `runId` / `commandId` / `nodeId` / `shotId`。
  2. `electron/capabilityCore/runOwnedGenerationGateAuthority.ts:403-429`（`mainProcessGateApproval`）+ `docs/engineering/concept-owners/spend.approval-decision.json` · 画布点击（`appIntegrationCanvasShot.ts:387`）在主进程里通过 `mainProcessGateApproval` 签发人证收据并写入 `gate.decide`（含 `receiptId`、`authorizationDigest`、`projectRevision`），不重复造第二处收据签发口 · 本次 IPC 批准带 `authorizationDigest` 的付费门时，复用同一 `mainProcessGateApproval` 签发口。
  3. OWASP Insecure Direct Object Reference (IDOR) Prevention Cheat Sheet / Authorize by Lookup Against Server-Side Collection（https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html） · 不只靠客户端字符集校验，而是用服务端（主进程）持有的目标资源集合校验引用存在且属于当前主体与状态 · 本次 `gate.decide` 在 IPC 入口对 `gateId` 只保留非空 + 控制字符 + 512 长度上限，真正身份判据改为查询当前 Run 现存 `status === "waiting"` 的门集合，并按主进程时钟校验未过期。
  - 出口：https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html · 服务端拒绝不存在、非待批或跨归属的对象引用并返回明确错误，允许用户刷新回到最新状态或走幂等重放继续 · 确认并改变了我们 `productionRunIpc.ts` 的校验顺序（幂等重放 → 门存在性 `Invalid gate id` → revision CAS `ProductionRunRevisionConflictError` → 待批态 → 主进程有效期/策略校验 → 收据签发），使并发双击可恢复、伪造/过期门 fail-closed 且零残留收据。

- ★1 用户结果与量具：外部客户端用 `nomi_operation_create` 建单镜（不传 `shots`，原平铺输入），再用 `nomi_request_generation_gate` 申请带冒号的门。创作者在任务中心点「核对并确认」→「批准并继续」（先 `policy.refresh`，再由受信 IPC 给 `gate.decide` 盖 `humanGesture`），必须拿到 providerTaskId。验收看同一个 Run 的门已批准、可验真的 `receiptId` 和 `approvals.ndjson`、计划已提交、调度唤醒 1 次、回环供应商只收到 1 个请求且返回的任务号与作业一致。两镜仍各发一次。外部客户端只交收据时保持 sealed / authorized，零唤醒、零请求，自己调 `nomi_start_generation` 才发一次。过期、伪造和跨 Run 门均拒绝。量具为 `electron/productionRun/productionGateDecideIpc.e2e.test.ts` 与 `productionRunIpc.test.ts`。不改界面、画布引擎、#2012、通用标识、密钥或计价，不付费。
  - ★1c 老用户：`prepareProductionGenerationAuthorization.ts:206,361` 默认有效期 10 分钟。按超过这段时间再升级的前提，存量平铺待批门均已过期。用 `v0.24.1-readonly-open` 真实画布事件的 cursor 2 证明拒绝 `Production gate has expired`、不签收据且不妨碍同项目另起一笔。重新申请要新建操作再请求门，单独对旧 operationId 重发请求不会重建计划。不改写历史合同或延长有效期。若在 10 分钟内升级，TTL 本身不能保证门已过期，本轮不迁移在途快照。

- ★2 唯一主人与读写边界：`gate.decide` 渲染层入口边界归 `electron/productionRun/productionRunIpc.ts`（`registerProductionRunIpc`、`gateDecisionId`），付费收据签发唯一主人仍是 `electron/capabilityCore/runOwnedGenerationGateAuthority.ts`（`mainProcessGateApproval`），Run 门状态与唤醒唯一写口是 `electron/productionRun/productionRunService.ts`（`command`）；通用标识形状 `isProductionRunIdentifier` 仍归 `electron/shared/productionRunCommandId.ts`。门数（由 `scripts/door-map.mjs` 产出）：`registerProductionRunIpc` 1 扇（`electron/main.ts`），`isProductionRunIdentifier` 1 扇（`electron/productionRun/productionRunIpc.ts`），`mainProcessGateApproval` 原 1 扇（`appIntegrationCanvasShot.ts`）本次新增 IPC 批准入口后共 2 扇（均复用同一主人函数，画布与任务中心为两个真实入口）。到点/过期以后由主进程 `now()` 判定并拒收（不接受渲染层 `issuedAt` 伪造），未批的门保持 `waiting` 归 Run 持有。

- ★3 源头消灭错误路径与决策对比：类根因是「造号（`prepareProductionGenerationAuthorization.ts:217,359` 带冒号）和验号（`productionRunIpc.ts:71` 套用无冒号 `identifier()`）不是同一个主人」。对比三条路：① 沿原方向只把造号冒号换成点 → 救不了老用户项目里已落盘的带冒号待批门，且放任第二个契约分叉；② 放宽 `PRODUCTION_RUN_IDENTIFIER_PATTERN` 收冒号 → 连带放宽 `projectId` / `runId` / `commandId` / `nodeId` / `shotId` 等全部标识入口，扩大攻击面；③ 换做法（本方案，采用）：`gate.decide` 在 IPC 边界与其余标识解耦，仅校验非空 + 无控制字符 + 长度上限，真正身份校验改为查目标 Run 现存 `status === "waiting"` 的门，并对付费授权门经唯一收据主人 `mainProcessGateApproval` 签发收据、在 `productionRunService` 批准后唤醒多镜调度器。

- ★4 状态表：
  - 空（无匹配门 / 伪造门号 / 他 Run 门号）：IPC 抛 `Invalid gate id`，门与账本不变、不签收据。
  - 加载 / 幂等重放（已记录的 `commandId`）：跳过等待门查找，交由 `service.command` / `repository.execute` 幂等回放。
  - 成功（`approved`，任务中心批准未过期、有 shots 的生成门）：门落 `approved`，带可验真 `receiptId`，`approvals.ndjson` 落盘，作业进入 `authorized`，多镜批次调度器被唤醒并提交拿上游任务号。
  - 失败（收据权威缺失或信封不完整）：fail-closed 抛 `HumanApprovalRequiredError` / `Generation authorization gate is incomplete or inconsistent`，门保持 `waiting`。
  - 拒绝（`rejected`）：允许拒绝带冒号等待门，不签收据，按原有 reducer / 钩子推进。
  - 取消中 / 已决议（非 `waiting` 门）：抛 `Invalid gate id`，不得重决。
  - 过期（主进程 `now() >= gate.expiresAt` 或 `envelope.expiresAt`）：即便渲染层回填旧 `issuedAt` 也抛 `Production gate has expired`，门保持 `waiting`、零收据、零出站。
  - 能力不可用（`approvalReceiptAuthority` 未装配）：付费授权门批准 fail-closed 拒收。

- ★5 花钱语义（不碰价格与额度计算）：仅打通任务中心「批准并继续」已有付费门的正规审批链；收据通过唯一主人 `mainProcessGateApproval` 逐字绑定信封内 `immutableProjectUuid`、`projectGeneration`、`projectRevision`、`costScope`、`authorizationDigest` 与 `expiresAt`，不修改 `spendConfirmGrant`、密钥存储或价格估算，也不触碰 `#2012` 在途 4 文件。

- ★6 长跑与可打断：IPC 校验与收据签发为单次同步/原子命令；批准落库前若失败无副作用、无残留收据绑定；批准落库后经 `kickBatchSchedulerForRun` 异步唤醒现有调度器，沿用既有 Run 锁与幂等键，中断重启后仍按持久化 Run 状态恢复。

- ★7 性能预算（不适用新增重路径）：`current.gates.find(...)` 为单 Run 内门数组线性查找（典型长度 1–10，O(gates) 微秒级），无额外磁盘扫描或网络请求；多镜唤醒复用既有异步 `kickBatchSchedulerForRun`。

- ★8 拍板图清单：不适用——本次不改动任何渲染层组件、样式或文案（`src/**` 零改动），改动限主进程的计划创建与编辑、IPC 边界和批准后唤醒。

- ★9 验收与回滚：
  - 验收项（动手前写全）：
    1. 主目标（`prepareProductionGenerationAuthorization` 造出的带冒号付费门）：经 `nomi:production-runs:command` + `trustedEvent()` 发送 `gate.decide`（无渲染层 `receiptId`），门变 `approved`、`gate.receiptId` 经 `receiptAuthority.verifyReceipt` 验真、`approvals.ndjson` 有记录、作业由 `authorization_required` → `authorized` → 拿到本地回环供应商 `providerTaskId`。
    2. 拒绝带冒号付费门：`status: "rejected"` 经 IPC 成功，不签收据。
    3. 反例 A（过期门）：主进程时钟晚于 `gate.expiresAt`（即使渲染层 `issuedAt` 回填到过期前），IPC 抛 `Production gate has expired`，门仍 `waiting`、零收据、零出站。
    4. 反例 B（跨 Run 门号）：将 Run B 的合法待批冒号门号发给 Run A，IPC 抛 `Invalid gate id`，两端门不变、零收据。
    5. 反例 C（伪造/已决/控制字符/超 512 字符 `gateId`，以及 `projectId` / `runId` / `commandId` 含冒号）：全部被拒，`identifier()` 未放宽。
    6. 老用户存量夹具（`tests/fixtures/old-user-data/projects/v0.24.1-readonly-open/`）：截取 cursor 2（`waiting` 状态的带冒号门）复制到临时目录，未过期时钟下 IPC 可批（`approved` + 可验真收据 + 作业 `authorized`），过期时钟下被拒。
    7. 变异红/绿证明：对 (a) 退回旧 `identifier()` 正则、(b) 去掉付费门收据签发、(c) 去掉主进程过期检查、(d) 去掉等待门存在性与归属检查 四处逐一改坏变红、按字节还原回绿。
  - 独立验收：本 PR 属付费路径（四类），推上后由主协调另派独立验收线复核。
  - 回滚：`git revert <merge-sha>`，无盘上 schema 迁移。

## 第二轮调用方普查（Mac1 #7866242635，V-2070 #7866235573，行号基于 ca4886284）

路径相对 `electron/`，同一行省略重复目录。按 `createGenerationDraft` 的每个写点追到上游，再核对 `generation.single-shot` 和 `generationPlan` 的构造点。

| 入口或写点 | 传入形状 | 归属 | 本轮处理 |
| --- | --- | --- | --- |
| `capabilityCore/mcpGenerationToolCatalog.ts:77,125` → `generationDispatcher.ts:29,32,374` | 单镜可省略 shots，gate 按操作号取草稿 | MCP 工具与派发 | 保持协议。申请门经 `runOwnedGenerationGateAuthority.ts:206` 封已有草稿 |
| `capabilityCore/generationDispatcher.ts:41,374` | `nomi_propose_adopt_artifact` 也映射到 create | 派发表 | 仓内未找到此方法的公开工具或调用方。若传入合法候选仍共用同一写口 |
| `capabilityCore/generationTransportAdapters.ts:399,588` | 内置 Agent 起草，允许单镜或镜表 | Agent 传输 | 共用规划。文稿草稿走原分镜确认 |
| `capabilityCore/mcpGenerationTools.ts:244,212` | 顶层候选或显式 shots / 剧本拟镜 | 规划 | 两种输入共用 operations.create。已有文稿追加（:295）不建 Run |
| `capabilityCore/appIntegration.ts:176`、`mcpStdioServer.ts:256` → `generationDomain.ts:121` | 两宿主共用耐久存储 | 生成装配 | 只装配，不分宿主补镜 |
| `productionRun/productionGenerationOperationStore.ts:100,114` | 原先缺省或空数组写成平铺 | 制作操作存储 | **改**。唯一操作写口要求非空镜表，单镜用 candidateId 作 shotId，显式镜表保留 |
| `productionRun/productionRunService.ts:185,203` → `productionRunRepository.ts:389,421,441,462` | 有镜表走批次，缺省为平铺 | 策略与唯一 Run 构造器 | 保持通用入参，兼容下列非操作调用方 |
| `capabilityCore/appIntegrationCanvasShot.ts:354,689` | dispatch 直接创建、consent 逐节点预建均平铺 | 画布引擎 | 自己签收据、派发和观察，不走任务中心首批提交 |
| `productionRun/submissionIntent.ts:234` ← `capabilityCore/modelOnboarding/tryModel.ts:196,254` | 隐藏的平铺 intent Run | 提交意图 claim | 独立作业、尝试与回执，#2012 不改 |
| `capabilityCore/canvasDerivedSubmission.ts:16,90,92` | 复用已有画布 Run | 画布派生提交 | 只调用 `claimProjectRun` 记归属，不走创建 intent Run 的 `claim` |
| `capabilityCore/mcpGenerationOperationMemoryStore.ts:24`、`../tests/perf/canvas-scale/productionIdleFixture.ts:18` | 测试内存操作或性能夹具可平铺 | 测试 | 前者不写 Run，后者直接构造空闲样本，均无生产门 |

### 取舍与删除条件

V-2070 的平铺计划在批准后停在 sealed / authorized，补一次 kick 也只会进入观察者。旧测试 `mcpMultiShotCreateEntrance.e2e.test.ts:338` 甚至要求它平铺。删除制作操作存储的可选写法，在传给 Run 服务前用非空元组约束。旧客户端只改顶层候选时，同一镜的执行候选也必须随之更新。审批路径不加例外。

`isSemanticMultiShotRun`（`productionRunDriverOps.ts:88`）判镜表非空，含一镜。直接调用为同文件 :155/390/510/520（QA、生成推进、批次收尾、导出）、`productionRunService.ts:287,496,518`（唤醒、首批提交、批准后调度）、`productionRetrievalReopen.ts:20`（重新取回）。独立的平铺分支仍负责旧操作显式启动与重放（`generationDomain.ts:194,223`、`generationDocumentPlan.ts:463`）、观察与重启恢复（`appIntegrationRunObservation.ts:137`、`appIntegration.ts:397–430`、`singleShotRunLifecycle.ts:46`）、顶层节点绑定（`productionRunCanvasLandingReducer.ts:33,96`）和旧合同读写（`mcpGenerationMultiShot.ts:469,529`、`productionGenerationSeal.ts:58,125`、`productionGenerationSubmission.ts:300`）。`shared/contracts/productionRunTypes.ts:379` 仍允许省略 shots。只有画布与 intent 迁出或也采用逐镜记录，旧平铺 Run 无待启动、在途、恢复、重取需求或已可安全迁移，并能独立区分非生成剧本后，才可删除平铺分流并收紧全局类型。

### 真实场景复现与复查

在 `ca4886284` 上单跑 `productionGateDecideIpc.e2e.test.ts` 的 `external single shot without shots`，收据已验真，实际值为 `sealed / authorized`、0 次唤醒、0 个请求、无任务号。只改创建后，旧客户端不带 shotId 改稿，顶层已为第 2 版，镜头合同仍为第 1 版。改由同一镜的候选更新预览与执行后，两份合同相等。用真实 dispatcher、项目租约、生成装配、Run 服务、IPC 与调度器。窗口事件和节点落地用夹具，供应商为本机 HTTP 回环，未走桌面点击或真实扣费。

2027-01-19 复查上述测试及 `mcpMultiShotCreateEntrance.e2e.test.ts`。预测每次任务中心批准一镜有 1 个请求和 1 个匹配的任务号，外部只交收据为 0 个请求，客户端显式启动后为 1 个请求，改稿后两份合同一致。任一不符重开本合同。
