# 方向检查：制作批次旁账原子提交与发件箱受理恢复

**这一处的全图在哪**：表外（涉及 `productionRunRepository` 批次事务提交、`productionRunSideLedgers` 旁账缓存、`submissionOutbox` 受理恢复）。

### 0. 一句话根因

`executeBatchUnlocked` 在整批命令尚未校验完成、主事件流尚未提交前就把审批/预算旁账直接落盘，且 `submissionOutbox` 在 `persistAcceptance` 成功后的恢复分支未重验 `assertOwned` 与并发已受理态，导致局部失败或锁丢失/并发恢复时产生孤儿账目或过期状态返回。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 批次后继命令失败或 `events.ndjson` 写失败后后续重试报 `Budget authorization exceeded` | `applyUnlocked` 在循环内直接调用 `appendDurableJsonLine(paths.approvals / paths.budgetLedger)` | 非原子旁账早于事件提交写盘 |
| `persistAcceptance` 写入 `durableId` 后 `recordAcceptance` 失败或并发恢复已落 `provider_accepted` | `submissionOutbox` 未校验 `assertOwned`、未幂等接管已受理作业且未重读更新 `run` | 异步派发恢复绕开锁租约与幂等状态收敛 |

### 2. 为什么这一类会一直出现

`executeBatchUnlocked` 把「批内每条命令依次计算新快照」和「整批一次原子持久化」混在一半：事件与命令索引先缓存在数组里等到循环结束才落盘，但审批/预算旁账却留在单条时代的同步直写路径上；同时 `submissionOutbox` 只在 `submit` 入口校验一次锁租约，异步 `dispatch` 返回后的恢复路径未再次核验所有权。

#### 三条体验铁律

- **不适用**：本次修复不新增/修改用户交互词条或参数清单，直接守住主进程批次额度一致性与已受理状态收敛，防止创作者重试时遭遇虚假超额拦截。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任意多命令批次（如 `budget.entry:reserve` + 失败命令）失败后重试必因孤儿预留触发 `Budget authorization exceeded` | `node node_modules/vitest/vitest.mjs run electron/productionRun/productionRunRepository.test.ts` |
| 派发后若锁租约失效或并发恢复已写 `provider_accepted`，`submissionOutbox` 会越权写盘或抛非法状态迁移 | `node node_modules/vitest/vitest.mjs run electron/productionRun/submissionOutbox.test.ts` |

### 4. 靶子独立性检查

- 复现与验证靶子均在动码前先写成红灯故障注入测试（`productionRunRepository.test.ts`、`submissionOutbox.test.ts`），并在不放松任何既有用例或门岗的前提下跑绿。

### 5. 这一整块归谁（P0）

这一整块：ProductionRun 批次命令与旁账的事务性落盘，以及付费提交受理回执的锁保护恢复边界。
归谁：`electron/productionRun/productionRunRepository.ts`（`executeBatchUnlocked`）、`electron/productionRun/productionRunSideLedgers.ts`（`bufferApprovedGateSideLedgers`）、`electron/productionRun/submissionOutbox.ts`（`createSubmissionOutbox`）。
我们哪里绕开了它：原 `electron/productionRun/productionRunRepository.ts` 的 `applyUnlocked` 在循环内直接写 `paths.approvals` / `paths.budgetLedger` 绕开了批次结尾提交点；原 `electron/productionRun/submissionOutbox.ts` 的 `recordAcceptance` 与 `durableId` 恢复分支绕开了 `assertOwned` 核验。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个调用方出错后手动写补偿 `release` 条目 | 无法覆盖进程崩溃/`events.ndjson` 写失败，补偿本身也会留残账 | 会：任一新批命令或磁盘错误仍会漏出孤儿旁账 | 高 | 不推荐 |
| 换一种做法 | 在唯一写入口 `executeBatchUnlocked` + `productionRunSideLedgers` 内内存缓冲旁账，等全批校验且 `events.ndjson` 提交后再刷盘；`submissionOutbox` 在 `recordAcceptance` 与恢复路径统一经 `assertOwned` 重读收敛 | 改动集中在 3 个主进程文件，无外部依赖、无双轨 | 不会：唯一批次写口与唯一提交发件箱从源头消灭未提交旁账与无锁恢复 | 低（40/40 单测与 Chromium 契约通过） | **推荐** |
| 删掉 | 取消 `executeBatch` 批处理或删除 `budget-ledger.ndjson` | 丧失单次落盘性能与可重放审计账本 | 不可接受 | 高 | 不推荐 |

### 7. 用户要权衡的核心

以最小的主进程内部事务边界重构（不改磁盘格式），彻底消除失败批次对后续额度的毒化，并确保提交恢复严格受制于锁租约。

## 特征测试清单（动结构前先锁住）

- `electron/productionRun/productionRunRepository.test.ts`（批次兼容性、重放、审批与账本既有全部用例 + 本次新增第 2 条失败 / `events.ndjson` EIO 零残留用例）
- `electron/productionRun/submissionOutbox.test.ts`（既有收据丢失/并发归并/同步落地失败用例 + 本次新增 `recordAcceptance` 失败重试、并发已受理收敛、锁丢失拒绝恢复用例）
