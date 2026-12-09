# 方向检查：花钱准入、D2 移交与冷启动保存基线竞态（RW）

**这一处的全图在哪**：`agent-writes-params`（`docs/plan/2026-11-16-agent-writes-params-seam.md`）+ `draft-save`（表内未画全图：`electron/projects/`、`electron/workspace/workspaceRepository.ts`）+ `upstream-error-reason`（`docs/plan/2026-11-22-gen-chain-s4.md`）

### 0. 一句话根因

跨进程/跨阶段边界只护住了前半段（工具执行内校验、`withWorkspaceManifestStagedMutation` 写清单、`canvasShotHandover` 语义对比）而未把收尾阶段（`before_tool` 拒绝包络透传、UI 自写戳剥离、`saveWorkspaceProject` 的 sync baseline 原子跟随与 `quitTeardown` 排空）纳入同一个唯一所有权，导致并发或冷重启边界反复冒出状态分裂。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `agent-generation-problem`：Agent `unknown_model` 工具失败在实况 UI 中只显示通用错误，缺具体模型原因 | `laneToolInputBoundary` / `laneHostDrive` 在 `before_tool` 拒绝时丢掉了 `details.failure` 结构化失败包络 | 边界未传递结构化失败契约 |
| `agent-reference-upload-scope`：D2 移交后上传参考图在节点生成时误报 `generation_reference_scope_changed` | `canvasShotHandover` 的 `semanticCanvasNodeSnapshot` 未剥离 Nomi UI 自写运行态戳（`refSnapshot` / `resultStackOpen` / `previewHeight` / 尺寸缓存），且 `beforeSend` 未在发送前校验并统一清零 | 状态快照混入非用户意图 UI 戳 |
| `agent-spend-card`：冷重启后点击「继续创作」偶现 30s 超时并弹出「发现另一台电脑的项目更新」 | `saveWorkspaceProject` 在释放 `withWorkspaceManifestStagedMutation` 锁后才读写 `workspace-sync-baseline.json`，且 `quitTeardown` 未等待在途保存与基线落盘 | 锁外非原子后续与退出缺少 drain |

### 2. 为什么这一类会一直出现

每次只在症状点补一层防御，而没有在「交接闭环」结束点做统一收口：
1. 工具参数/模型校验失败发生在 `before_tool` hook，而非工具函数返回值，宿主转发层只读取了执行期 `result.details.failure`。
2. D2 移交后节点既是用户编辑真源，又承载运行时 UI 折叠态/参考快照戳（`refSnapshot`），快照函数每次新增 UI 戳就漏一项。
3. 清单写入与 `workspace-sync-baseline.json` 更新分属两次独立 I/O，中间穿插了无序并发保存与进程退出。

#### 三条体验铁律

| 铁律 | 类根因落点 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 适用：工具失败原因、D2 移交前后的画布参考语义不得因内部戳漂移而与用户可见状态分叉 | `laneToolInputBoundary.test.ts` + `appIntegrationCanvasShot.test.ts` + `generationReferenceScope.test.ts` |
| ⑪ 能选到 | 适用：`before_tool` 拒绝 `unknown_model` 必须透传可用目录与模型名失败原因；`aspectRatio` 统一走语义字段 | `agent-generation-problem.walk.mjs` + `agent-domain-owners.walk.mjs` |
| ⑫ 点了=以为的 | 适用：冷重启后点击「继续创作」必须打开本机刚保存的项目，而非误报外部冲突弹层 | `workspaceSaveLock.test.ts` + `agent-spend-card.walk.mjs` |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 新增任何 `node.meta.*` UI 运行态戳仍会再次触发 `generation_reference_scope_changed` | `npx vitest run electron/capabilityCore/appIntegrationCanvasShot.test.ts` |
| 若其它入口绕开 `saveWorkspaceProject` 改写 `project.json` 而未走 `quitTeardown` drain，冷重启仍会出现假 `external-change` | `npx vitest run electron/workspace/workspaceSaveLock.test.ts` |

### 4. 靶子独立性检查

- 本次同时核对了旧走查自身对已拍板边界（`SpendAskSplit.board.json`、`UxU1AgentTopbar.board.json`、`AgentPermissionTiers.board.json`、`AutoModel.board.json`）的过期断言，只在对照 `.board.json` 确认已拍板后更新过时探针，不放宽产品契约。
- 冷重启超时问题通过实跑 `agent-spend-card.walk.mjs` 复现并读取 `FAIL.png` 实证定位到 `syncDetailsExternal` 弹层，非盲调超时。

### 5. 这一整块归谁（P0）

这一整块：工具执行边界失败透传、D2 移交前后画布参考语义校验、以及项目清单与同步基线的并发与退出原子落盘
归谁：分别归 `electron/agentLane/laneToolInputBoundary.mts:1`（`before_tool` 拦截边界）、`electron/capabilityCore/canvasTransportProvider.ts:64`（`withCanvasBeforeSend`）与 `electron/capabilityCore/canvasShotHandover.ts:285`（`createCanvasScopeGuard` 语义快照）、以及 `electron/workspace/workspaceRepository.ts:426`（`saveWorkspaceProject` 与 `drainWorkspacePersistenceWrites`）配合 `electron/main.ts:627`（`registerQuitDrain`）
我们哪里绕开了它：`laneHostDrive.mts` 早前未把 `before_tool` 拒绝里的 `details.failure` 转发到实况；`productionGenerationSubmission.ts` 与 `canvasTransportProvider.ts` 之前各自发送而未在 `withCanvasBeforeSend` 内剥离运行时戳；`saveWorkspaceProject` 在 `withWorkspaceManifestStagedMutation` 解锁后才异步更新 `workspace-sync-baseline.json`，且 `electron/main.ts` 退出排空未等待该异步收尾。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `saveWorkspaceProject` 内用每项目串行队列包住清单+基线并在 `quitTeardown` 登记排空；统一 `before_tool` 失败包络透传；在 `withCanvasBeforeSend` 收口参考范围检查与 UI 戳剥离 | 中 | 同步基线与 `before_tool` 闭环已由唯一宿主与退出门保底；唯一余留风险是新增非标准 `node.meta` 字段时需登记到 UI 戳白/黑名单 | 低 | 推荐（本批已实施） |
| 换一种做法 | 把 `workspace-sync-baseline.json` 改造成基于内容结构化的项目事务表，或把节点用户意图文案/参考与运行态戳彻底拆表存储 | 高（需跨仓数据模型与序列化迁移） | 结构上根除 UI 戳污染与双文件竞态 | 中高（涉及存量项目读写边界） | 后续专项演进 |
| 删掉 | 删掉 `beforeSend` 范围校验或删掉 `workspace-sync-baseline` 冲突检查 | 低 | 将直接放行错图提交与真实跨设备覆盖丢失 | 高（资金/数据安全红线） | 不可删 |

### 7. 用户要权衡的核心

在无需大规模重写项目存储格式的前提下，用「每项目串行锁 + 退出排空 + 统一 `beforeSend`/`before_tool` 出口」锁住这三处交接边界的确定性，后续若再新增 `node.meta` 运行态字段应评估将其外置出用户意图快照。

## 特征测试清单（动结构前先锁住）

- `electron/agentLane/laneToolInputBoundary.test.ts`（`before_tool` 拒绝透传 `details.failure`）
- `electron/capabilityCore/appIntegrationCanvasShot.test.ts` & `electron/capabilityCore/generationReferenceScope.test.ts`（D2 移交剥离运行态戳与 `beforeSend` 范围校验）
- `electron/workspace/workspaceSaveLock.test.ts`（并发保存 + `drainWorkspacePersistenceWrites` 退出排空保持 `workspace-sync-baseline.json` 一致）
- `src/workbench/ai/v4/spendCardFailure.test.ts`（`generation_reference_scope_changed` 失败卡映射与双语文案）
