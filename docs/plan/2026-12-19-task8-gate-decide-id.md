# 任务 8 设计卡：任务中心 `gate.decide` 认 Run 现存待批门（修复带冒号门号被拒）

> 分支：`fix/task8-gate-decide-colon-id`（基于 `origin/main` `b841fe1f2`）
> 档位：**严（四类 · 付费路径）**；根因合同：[`docs/fixes/2026-12-19-gate-decide-colon-id.root-cause.json`](../fixes/2026-12-19-gate-decide-colon-id.root-cause.json)

## 9 格设计卡

- ★0 先查别人（≥3 条出处 · 做法 · 对决定的影响）：
  1. `docs/engineering/concept-owners/production.command-id.json` + `electron/shared/productionRunCommandId.ts:7-10` · 2026-09-29 旧案中渲染层手拼 `detach-canvas:<runId>:<nodeIds>` 被同一条 `/^[A-Za-z0-9._-]{1,160}$/` 正则拒掉，最终把「造号规则」收成唯一模块而非放宽正则 · 本次同样不放宽 `PRODUCTION_RUN_IDENTIFIER_PATTERN`，避免连带 `projectId` / `runId` / `commandId` / `nodeId` / `shotId`。
  2. `electron/capabilityCore/runOwnedGenerationGateAuthority.ts:403-429`（`mainProcessGateApproval`）+ `docs/engineering/concept-owners/spend.approval-decision.json` · 画布点击（`appIntegrationCanvasShot.ts:387`）在主进程里通过 `mainProcessGateApproval` 签发人证收据并写入 `gate.decide`（含 `receiptId`、`authorizationDigest`、`projectRevision`），不重复造第二处收据签发口 · 本次 IPC 批准带 `authorizationDigest` 的付费门时，复用同一 `mainProcessGateApproval` 签发口。
  3. OWASP Insecure Direct Object Reference (IDOR) Prevention Cheat Sheet / Authorize by Lookup Against Server-Side Collection（https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html） · 不只靠客户端字符集校验，而是用服务端（主进程）持有的目标资源集合校验引用存在且属于当前主体与状态 · 本次 `gate.decide` 在 IPC 入口对 `gateId` 只保留非空 + 控制字符 + 512 长度上限，真正身份判据改为查询当前 Run 现存 `status === "waiting"` 的门集合，并按主进程时钟校验未过期。
  - 出口：https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html · 服务端拒绝不存在、非待批或跨归属的对象引用并返回明确错误，允许用户刷新回到最新状态或走幂等重放继续 · 确认并改变了我们 `productionRunIpc.ts` 的校验顺序（幂等重放 → 门存在性 `Invalid gate id` → revision CAS `ProductionRunRevisionConflictError` → 待批态 → 主进程有效期/策略校验 → 收据签发），使并发双击可恢复、伪造/过期门 fail-closed 且零残留收据。

- ★1 用户结果与量具：创作者在任务中心打开一镜，点「核对并确认」→「批准并继续」后，该镜的付费授权门（含带冒号的 `generation-authorization:<runId>:v<n>:...` 及老用户存量待批门）真实落为 `approved`，签发并校验通过主进程人证收据（`gate.receiptId` + `approvals.ndjson`），作业从 `authorization_required` 推进到 `authorized` 并唤醒多镜批次调度器拿到上游 `providerTaskId`；过期门与跨 Run 门一律被拒。量具：`electron/productionRun/productionGateDecideIpc.e2e.test.ts` 与 `electron/productionRun/productionRunIpc.test.ts`（含 `v0.24.1-readonly-open` 真实存量数据回放）。不做什么：不改渲染层 UI（`useProductionStatus.ts` 不动）、不碰 `#2012` 在途 4 文件、不碰 `spendConfirmGrant` / 密钥存储 / 价格估算、不跑付费。老用户升级：存量 `v0.24.1-readonly-open` 等项目中已落盘的带冒号待批门可直接通过 `gate.decide` 审批（未过期时）或按过期拒收（过期时），无需数据迁移。

- ★2 唯一主人与读写边界：`gate.decide` 渲染层入口边界归 `electron/productionRun/productionRunIpc.ts`（`registerProductionRunIpc`、`gateDecisionId`），付费收据签发唯一主人仍是 `electron/capabilityCore/runOwnedGenerationGateAuthority.ts`（`mainProcessGateApproval`），Run 门状态与唤醒唯一写口是 `electron/productionRun/productionRunService.ts`（`command`）；通用标识形状 `isProductionRunIdentifier` 仍归 `electron/shared/productionRunCommandId.ts`。门数（由 `scripts/door-map.mjs` 产出）：`registerProductionRunIpc` 1 扇（`electron/main.ts`），`isProductionRunIdentifier` 1 扇（`electron/productionRun/productionRunIpc.ts`），`mainProcessGateApproval` 原 1 扇（`appIntegrationCanvasShot.ts`）本次新增 IPC 批准入口后共 2 扇（均复用同一主人函数，画布与任务中心为两个真实入口）。到点/过期以后由主进程 `now()` 判定并拒收（不接受渲染层 `issuedAt` 伪造），未批的门保持 `waiting` 归 Run 持有。

- ★3 源头消灭错误路径与决策对比：类根因是「造号（`prepareProductionGenerationAuthorization.ts:217,359` 带冒号）和验号（`productionRunIpc.ts:71` 套用无冒号 `identifier()`）不是同一个主人」。对比三条路：① 沿原方向只把造号冒号换成点 → 救不了老用户项目里已落盘的带冒号待批门，且放任第二个契约分叉；② 放宽 `PRODUCTION_RUN_IDENTIFIER_PATTERN` 收冒号 → 连带放宽 `projectId` / `runId` / `commandId` / `nodeId` / `shotId` 等全部标识入口，扩大攻击面；③ 换做法（本方案，采用）：`gate.decide` 在 IPC 边界与其余标识解耦，仅校验非空 + 无控制字符 + 长度上限，真正身份校验改为查目标 Run 现存 `status === "waiting"` 的门，并对付费授权门经唯一收据主人 `mainProcessGateApproval` 签发收据、在 `productionRunService` 批准后唤醒多镜调度器。

- ★4 状态表：
  - 空（无匹配门 / 伪造门号 / 他 Run 门号）：IPC 抛 `Invalid gate id`，门与账本不变、不签收据。
  - 加载 / 幂等重放（已记录的 `commandId`）：跳过等待门查找，交由 `service.command` / `repository.execute` 幂等回放。
  - 成功（`approved`，带冒号新门或老用户存量待批门，未过期）：门落 `approved`，带可验真 `receiptId`，`approvals.ndjson` 落盘，作业进入 `authorized`，多镜批次调度器被唤醒并提交拿上游任务号。
  - 失败（收据权威缺失或信封不完整）：fail-closed 抛 `HumanApprovalRequiredError` / `Generation authorization gate is incomplete or inconsistent`，门保持 `waiting`。
  - 拒绝（`rejected`）：允许拒绝带冒号等待门，不签收据，按原有 reducer / 钩子推进。
  - 取消中 / 已决议（非 `waiting` 门）：抛 `Invalid gate id`，不得重决。
  - 过期（主进程 `now() >= gate.expiresAt` 或 `envelope.expiresAt`）：即便渲染层回填旧 `issuedAt` 也抛 `Production gate has expired`，门保持 `waiting`、零收据、零出站。
  - 能力不可用（`approvalReceiptAuthority` 未装配）：付费授权门批准 fail-closed 拒收。

- ★5 花钱语义（不碰价格与额度计算）：仅打通任务中心「批准并继续」已有付费门的正规审批链；收据通过唯一主人 `mainProcessGateApproval` 逐字绑定信封内 `immutableProjectUuid`、`projectGeneration`、`projectRevision`、`costScope`、`authorizationDigest` 与 `expiresAt`，不修改 `spendConfirmGrant`、密钥存储或价格估算，也不触碰 `#2012` 在途 4 文件。

- ★6 长跑与可打断：IPC 校验与收据签发为单次同步/原子命令；批准落库前若失败无副作用、无残留收据绑定；批准落库后经 `kickBatchSchedulerForRun` 异步唤醒现有调度器，沿用既有 Run 锁与幂等键，中断重启后仍按持久化 Run 状态恢复。

- ★7 性能预算（不适用新增重路径）：`current.gates.find(...)` 为单 Run 内门数组线性查找（典型长度 1–10，O(gates) 微秒级），无额外磁盘扫描或网络请求；多镜唤醒复用既有异步 `kickBatchSchedulerForRun`。

- ★8 拍板图清单：不适用——本次不改动任何渲染层组件、样式或文案（`src/**` 零改动），仅修复主进程 IPC 边界与批准后唤醒。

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
