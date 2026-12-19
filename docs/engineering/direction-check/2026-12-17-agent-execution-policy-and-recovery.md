# 方向检查：Agent 工具执行策略与崩溃恢复顺序（RW）

**这一处的全图在哪**：表外（路径前缀落入 `docs/engineering/seams.json` 的 `agent-writes-params`，但「工具执行策略与崩溃恢复顺序」交接尚未单列全图；相关交接全图见 `docs/plan/2026-11-16-agent-writes-params-seam.md`）。

### 0. 一句话根因

旧版只以领域写入布尔（`mutates`）映射执行并发与重放资格，且装配/恢复分别自写规则与钩子先后序，导致交互卡（`ask_user`）、权限变更（`nomi_request_tools`）、可提交生成工具与未完重启调用反复暴露策略漏洞。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `41f991431` · 未完调用重启恢复序漏洞 | `replayInterruptedToolCalls` 先执行 `runBeforeToolHook`，后检查 `tool.replay === 'safe'`（`electron/agentLane/laneHostRecovery.mts:219-231` 旧序），使非安全重放调用重进生命周期钩子 | 恢复校验与前置钩子顺序倒置 |
| `8b65c48bf` / `8ed1cb0e3` · 多处装配规则漂移 | `laneTools.mts` 用 `laneToolMutates` 派生并发/重放，`laneCodingTools.mts` 另写 `effect && laneToolMutates`，`laneNativeAssembly.mts` 硬编码 `executionMode: 'parallel'`，`laneToolGroups.mts` 为 `nomi_request_tools` 硬编码 `replay: 'safe'` | 多装配点自写二元并发/重放规则 |
| 交互卡 / 权限 / 命令 / 可提交生成策略漏判 | 仅凭「是否改写项目」判定，把 `ask_user`、`nomi_request_tools`（`changesAccess`）、带 `nextAction` 的可提交生成工具与 `bash`/`powershell` 压扁为普通读或可逆写，且驱动不核验最终工具列表 | 契约缺统一后果上界与入口准入校验 |

### 2. 为什么这一类会一直出现

- **表示层把多维风险压成单布尔**：领域写入布尔（`mutates`）只描述「是否改项目」，不表达交互等待（`nextAction !== 'none'`）、会话权限变更（`changesAccess`）与不可逆/外部命令（`bash`/`powershell`、可提交生成）四类差异。
- **装配与驱动之间没有单一边界**：各工厂各自组装工具字段，`laneHostDrive.mts` 直接把工具交给运行时（`agentOptions` 与 `buildRequestContext`），漏标、未知 `effect` 或降级字段在进驱动前无人拦截。
- **恢复先入预检后判重放**：把「重启取消」完全寄托在进入 `runBeforeToolHook` 后的审批闸分支上，导致非纯读调用仍触发 `prepare` / 生命周期回调，且一旦不进预检就漏写取消记账。
- **三条体验铁律归属**：不直接落在 ⑩/⑪（模型参数面清单与草稿字段一致性）；对应 **⑫ 点了=以为的**（用户关闭/重启会话后，预期未完成或需确认的外部/交互动作不会悄悄重进预检或重放，需以恢复结果与 `LANE_APPROVAL_NOTE_TYPE` 取消记录闭环对齐）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 新增或包装工具时遗漏 `executionPolicy`、将受限工具降级为 `parallel`/`safe` 或保留未知 `effect`，在进驱动前不会失败并会绕过执行/重放约束 | `pnpm run test:agent-runtime`（含 `tests/agent-runtime/lane-tool-contract.test.mts`、`tests/agent-runtime/lane-coding-tools.test.mts`）与 `pnpm run check:model-schema` |
| 崩溃重启后，未配对的 `write_script`、`generate`、`ask_user`、`nomi_request_tools` 仍先进入 `runBeforeToolHook` / `toolLifecycle.prepare`，或只读工具在需确认策略下未按重启取消处理 | `pnpm exec vitest run electron/agentLane/laneHostRecovery.test.ts` 与 `pnpm run test:agent-runtime`（含 `tests/agent-runtime/lane-approval-gate.test.mts`） |
| 多装配点策略定义再次分叉或逃逸出统一边界，概念所有权与复发合同校验会失效 | `pnpm run check:concept-owners` 与 `pnpm run check:root-cause-contracts` |

### 4. 靶子独立性检查

- 门岗脚本（`scripts/check-model-schema.node-test.mjs`、`scripts/check-concept-owners.mjs`、`scripts/check-root-cause-contracts.mjs`）独立于 `electron/agentLane/`；运行时测试（`tests/agent-runtime/` 与 `electron/agentLane/laneHostRecovery.test.ts`）与实现同线，需靠门岗与阳性对照防自证。
- 先例校正：`tests/agent-runtime/lane-approval-gate.test.mts:187-226` 旧注释曾把「`resume()` 对未完调用再问一次 `before_tool`」当作正常前提；若只断言「不弹确认卡」而不断言 `toolLifecycle` 为空，改对恢复顺序时旧断言本身会误导方向，现已同步修正该靶子。

### 5. 这一整块归谁（P0）

这一整块：Agent 工具执行策略分级（并发、重放资格）、最终工具列表准入核验与崩溃重启恢复顺序。
归谁：逐工具字段 `executionMode`/`replay` 与全局 `toolExecution: 'sequential'`（`electron/agentLane/laneHostDrive.mts:305`）归 `@earendil-works/pi-agent-core`（v1.10.0）；领域后果上界唯一策略主人归 `electron/shared/agentLane/laneToolContract.ts:64`（`laneExecutionPolicy`），最终列表准入校验归 `electron/agentLane/laneTools.mts:270`（`checkedExecutableTools`），崩溃恢复调度归 `electron/agentLane/laneHostRecovery.mts:201`（`replayInterruptedToolCalls`）。
我们哪里绕开了它：此前在 `electron/agentLane/laneTools.mts`（以 `laneToolMutates` 推导出两字段）、`electron/agentLane/laneCodingTools.mts`（各自乘以 `laneToolMutates`）、`electron/agentLane/laneNativeAssembly.mts`（硬编码 `executionMode: 'parallel'`）、`electron/agentLane/laneToolGroups.mts`（为 `nomi_request_tools` 硬编码 `replay: 'safe'`）各自推导；`electron/agentLane/laneHostDrive.mts` 未核验最终工具列表即送入运行时；`electron/agentLane/laneHostRecovery.mts:219-221` 在检查安全纯读之前先行调用 `runBeforeToolHook`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `mutates` / `effect === 'read'` 之上按工具名特判 `ask_user`、`nomi_request_tools`、`bash`，并在审批闸里兜底拦截重启调用 | 局部改动小，但特例散落 5+ 个文件，每加一个工具都要人记得同步多处 | **会**。任意装配点漏写、手改 `replay`/`executionMode` 或恢复先走钩子，同类漏洞仍会重演 | 高（持续叠加特例分支） | 不推荐 |
| 换一种做法 | 在 `electron/shared/agentLane/laneToolContract.ts:47` 用单一四类判别联合 `ExecutionPolicy`（`pure_read` / `reversible_write` / `user_gate` / `paid_or_external`）派生字段，驱动入口 `electron/agentLane/laneHostDrive.mts:121,165` 经 `checkedExecutableTools`（`laneTools.mts:270`）强校验最终列表，恢复 `laneHostRecovery.mts:220-248` 前置检验仅对显式安全纯读进预检、其余走 `cancelRestored` 补取消结果，同时保持全局 `toolExecution: 'sequential'`（`@earendil-works/pi-agent-core@1.10.0`） | 需把全部工具装配与原生定义迁到 `laneExecutionFields`，并补全驱动与恢复单测 | **同一类不再出现**：类型层禁止非纯读标成并行或安全重放，漏标或降级在进驱动前即抛错，非纯读重启物理进不了预检钩子 | 低（类型、入口校验与恢复矩阵三层锁死） | **推荐** |
| 删掉 | 只删掉各装配点零散多套 `executionMode`/`replay` 手写规则与恢复中「未判重放先调 `runBeforeToolHook`」的盲目先检路径；保留单一策略派生、安全纯读重放及非重放调用的重启取消记账与配对结果 | 需将原零散定义同步收口到 `laneExecutionFields`；策略不落盘，无旧会话数据迁移负担 | 若只删散乱规则而不建 `checkedExecutableTools` 与恢复前置检验，新接工具仍可能漏标 | 中（须作为「换一种做法」的清理步骤同步执行） | 仅作清理并入推荐项 |

### 7. 用户要权衡的核心

在保持全局串行调度下，用统一的四类后果上界策略、驱动入口强校验与「仅安全纯读重启重检、其余直接取消记账」替代零散布尔推导与盲目重启预检，彻底消除漏标与误重放风险。

## 特征测试清单（动结构前先锁住）

- `tests/agent-runtime/lane-tool-contract.test.mts`：锁定 `laneExecutionPolicy` 四类边界及 `checkedExecutableTools` 对漏标、未知效果、策略降级与投影漂移的拒收。
- `electron/agentLane/laneHostRecovery.test.ts`：锁定 `replayInterruptedToolCalls` 仅对 `pure_read` 且 `replay: 'safe'` 进入 `runBeforeToolHook`，其余直接 `cancelRestored` 并补结果，以及 `createLaneHostDrive` 对漏标工具的入口拒收，并反向锁定直接模式非恢复轮 `generate` 不强制弹卡且只执行 1 次（`laneHostDrive.mts:218` 的阴性对照）。
- `tests/agent-runtime/lane-approval-gate.test.mts`：锁定崩溃重启不复活确认卡且 `toolLifecycle` 保持零调用、取消记账完整。
- `tests/agent-runtime/lane-coding-tools.test.mts`：锁定 coding/命令工具的 `replay` 与后果边界一致。
- `electron/agentLane/agentSameKernelPokaYoke.test.ts`：锁定 `createLaneTools` 契约装配与 schema 约束采样派生。
