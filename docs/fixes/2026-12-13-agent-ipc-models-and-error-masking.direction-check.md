# 方向检查：Agent IPC 载荷边界、失败投影保真与偏好自愈（RW）

**这一处的全图在哪**：表外（横跨渲染层 `src/workbench/ai/v4/` + `src/workbench/ai/resident/`、共享契约 `electron/shared/agentLane/laneDesktopContracts.ts` 与主进程 `electron/agentLane/`）。

### 0. 一句话根因

渲染层持续把本就归属主进程的目录数据与未收敛选区快照重复塞过 256KB IPC 边界，同时把已结构化的失败对象在消费前降维为纯字符串，导致规模稍大或任何命令报错就连锁触发「越界拦截 → 文案洗白为未知生成失败」。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `NF-1213-0001` / `NF-1213-0002`（263KB `availableModels` 溢出） | `useAgentPanelV4Actions.ts` 调 `listAvailableModelsForAgent()` 把 153 个主进程目录模型回传过 `laneDesktopInput.ts:98` 256KB 防线 | 主进程事实被渲染层跨 IPC 回传 |
| 120+ 画布选区 O(N²) 爆炸与超限数组 | `residentContextSnapshot.ts:200` 每条句柄复制全部 `canvasNodeIds` 且未共享 `laneDesktopInput` 上限常数 | 采样侧与校验侧各写一套上限 + 二次方副本 |
| `V4ErrorBar` 洗成「这一轮没跑完：生成失败」+ 缺 `projectId` | `useAgentPanelV4Actions` 降维成纯中文串、`ProjectAgentResidentShell` 未传 `localizedReason`/`identity`/`onFeedback`、`V4TaskCard` 缺结构化错误槽 | 结构化错误在渲染层被压扁成字符串后重猜 |
| 已下架/删除/停用 `assistantModelPref` 竞争与分隔符错位 | `useAgentPanelV4Data.ts:146` 错用 `:` 拼接初始 ID 且并发 `reloadModels` 无单调序号 | 跨事件异步读缺少单一编码与序号收敛 |

### 2. 为什么这一类会一直出现

三处反复修补共同指向同一个结构缺口：**同一事实在跨进程或跨组件交界处没有「唯一主人 + 共享约束」**——模型目录明明住在主进程 `catalogStore` 却由渲染层拉取后再传回主进程；IPC 限额只写在 `laneDesktopInput.ts` 里的魔法数字而渲染层采样完全不认识；`LaneCommandFailure` 带着 `laneCode` 和 `diagnostic` 来到渲染层却被压扁成字符串再喂给按原文正则猜测的 `describeSurfaceFailure`。

#### 三条体验铁律

| 铁律 | 判定 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 适用（模型与选区）：用户接入的 153+ 模型与 300 节点选区在发给 Agent 时与当前目录/选区一致，不因 IPC 溢出丢单 | `electron/agentLane/laneDesktopAvailableModels.test.ts`、`src/workbench/ai/resident/residentContextSnapshot.test.ts` |
| ⑪ 能选到 | 适用：主进程 `readLaneAvailableModels()` 直接从 `catalogStore` 派生并同步供 `list_models` / `draft_shots` / 系统提示使用，消除渲染层二次搬运 | `electron/agentLane/laneDesktopAvailableModels.test.ts` |
| ⑫ 点了=以为的 | 适用：点击发送、重试或反馈时，错误条如实显示 `lane.*` 本地化原因且反馈带入真实 `projectId` | `src/workbench/ai/ProjectAgentResidentShell.errorBar.test.tsx`、`src/workbench/ai/v4/agentPanelV4Blocks.test.ts` |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 再增一家供应商或几十个模型就会撞破任意临时调大的字节上限 | `pnpm exec vitest run electron/agentLane/laneDesktopAvailableModels.test.ts`（212 真可用模型 > 263KB） |
| 用户按 `Cmd+A` 选 120–300 个画布节点或分镜方案数增多时再次触发不透明 `agent_lane_invalid_command` | `pnpm exec vitest run src/workbench/ai/resident/residentContextSnapshot.test.ts electron/agentLane/laneDesktopInput.test.ts` |
| 任何新的 `LaneErrorCode` 或本地化任务卡错误被 `V4ErrorBar` 吞成 `generation.unknown` | `pnpm exec vitest run src/workbench/ai/ProjectAgentResidentShell.errorBar.test.tsx src/workbench/ai/v4/agentPanelV4Blocks.test.ts` |

### 4. 靶子独立性检查

- 复现靶子来自 Cloudflare 真实生产用户反馈 `NF-1213-0001` / `NF-1213-0002` 与只读审计 `#1377`，非实现线自造。
- 无「修对了反而掉分」先例；已有反例（如 `agentPanelV4Blocks.test.ts:257` 未确认账本不直出供应商零扣费文案）完整保留。

### 5. 这一整块归谁（P0）

这一整块：桌面 Agent 对话 IPC 上下文构造、可用模型目录解析与面板错误投影边界。
归谁：唯一主进程目录源 `electron/agentLane/laneDesktopAvailableModels.ts:1`（`readLaneAvailableModels`，直读 `electron/catalog/catalogStore.ts:1`）、唯一共享 IPC 限额契约 `electron/shared/agentLane/laneDesktopContracts.ts:1`（`LANE_COMPOSER_CONTEXT_LIMITS`）、唯一命令失败投影 `src/workbench/ai/lane/laneCommandFailure.ts:92`（`projectLaneCommandFailure`）。
我们哪里绕开了它：`src/workbench/ai/v4/useAgentPanelV4Actions.ts:159` 绕开主进程目录把 263KB `availableModels` 经 IPC 回传，并把 `LaneCommandFailure` 压成纯字符串；`src/workbench/ai/resident/residentContextSnapshot.ts:200` 在每条 `canvasNode` 句柄内复制整组 `canvasNodeIds`；`electron/agentLane/laneDesktopInput.ts:20` 硬编码独立限额且抛裸错误。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 调大 `laneDesktopInput.ts:98` 到 1MB、给 `V4ErrorBar` 加中文子串特例 | 短期改行少，但每轮仍写 263KB 进 pi JSONL，模型数或节点数再涨仍爆 | 会：模型或选区翻倍再次超限，新中文错误句继续落 `unknown` | 内存/磁盘与安全面扩大 | 否 |
| 换一种做法 | 删掉渲染层 `availableModels` IPC 路径改为 `readLaneAvailableModels()` 主进程单源；`canvasSelection` 改 O(N) 并与主进程共用 `LANE_COMPOSER_CONTEXT_LIMITS`；`projectLaneCommandFailure` 统一输出结构化 `{ localizedReason, raw, identity }` 接 `V4ErrorBar`；`useAgentPanelV4Data` 统一 `encodeModelIdentity` + 单调序号防乱序 | 需改主进程 lane 端口与渲染层 6 个测试文件，兼容老 JSONL 历史 | 不会：跨 IPC 回传目录和 O(N²) 选区在结构上消失，错误对象不再压扁 | 极低（保留显式 `availableModels` 兼容旧单测） | **推荐** |
| 删掉 | 删掉 `laneDesktopInput.ts:98` 256KB 防线或删掉 `V4ErrorBar` 分类器 | 丢失 IPC DoS 护栏或原始供应商错误分类能力 | 会且引入安全与零扣费文案泄漏回归 | 高 | 否 |

### 7. 用户要权衡的核心

不以放宽安全防线换暂时通行，而是把目录解析、IPC 上限与结构化错误收口回各自唯一主人，零 UI 布局变动下根治多供应商与大选区阻断。

## 特征测试清单（动结构前先锁住）

- `electron/agentLane/laneDesktopAvailableModels.test.ts`（212 真可用模型 >263KB 端到端与老会话升级）
- `electron/agentLane/laneDesktopInput.test.ts`（256 O(N) 句柄与超限 `LaneCommandError` 精确诊断）
- `src/workbench/ai/resident/residentContextSnapshot.test.ts`（300 节点 O(N) 与 256 上限 + 手工引用保活）
- `src/workbench/ai/v4/useAgentPanelV4Actions.test.ts`（零 `listAvailableModelsForAgent` 调用与超限采样收敛）
- `src/workbench/ai/v4/useAgentPanelV4Data.modelHeal.test.tsx`（已下架/删除/停用模型偏好发送前自愈与并发乱序防护）
- `src/workbench/ai/ProjectAgentResidentShell.errorBar.test.tsx` & `src/workbench/ai/v4/agentPanelV4Blocks.test.ts`（`V4ErrorBar` & `V4TaskCard` 保真与 `projectId` 反馈）
- `electron/protocol/localProtocol.test.ts`（200/206 零刷屏、404/416 照常记录、零 `fs.statSync`）
- Wave 2 (`P0-A1..A7`) 增补：`lanePdfCompaction.test.ts`、`laneDriveFailure.test.ts`、`laneStreamFailure.test.ts`、`laneIpc.test.ts`、`laneTools.test.ts`、`laneModelCall.test.ts`、`agentLoopMode.test.ts`、`promptLibraryApi.test.ts`、`shotVerifyJudge.test.ts`、`shotTableVisionLeg.test.ts`（覆盖 PDF 压缩脱敏、串行准入、驱动兜底失败事件、`max_completion_tokens` 保留、全量单发模型偏好自愈、`diagnostic` 保真与 Stop/unmount 释放 `projectAgentAdmissionId`）。
