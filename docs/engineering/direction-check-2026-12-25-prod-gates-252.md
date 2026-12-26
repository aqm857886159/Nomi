# 方向检查：制作门禁与状态收敛（#252）

**这一处的全图在哪**：表外（横跨 `electron/shared/productionShotJobs.ts`、`electron/productionRun/` 调度与审片、`src/workbench/adoption/` + `capabilityApplyHandler.ts` 排片写回、`src/workbench/production/productionRunView.ts` 视图投影）。

### 0. 一句话根因

下游消费者各自按局部数组 / 过期快照 / 错位优先级重算「有效任务、审片完备性、提交前轴状态、待取回状态」，没共用唯一的源头判据。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 被拒锚点返工死锁 `pending_anchors` | `anchorCheckpoint.ts` 与 `batchScheduleDerivation.ts` 直接按 `attemptCount` 拼 jobId，忽略被拒 `detached(production_gate_rejected)` 下面已就绪的旧锚点 | 缺少唯一有效作业判据 |
| QA 漏镜仍报「全部过检」/ 事件错配 / 重跑留脏 | `buildQaStageOutcome` 不接收预期 `shotNodeIds`、driver 按数组下标配 `verdicts[i]`、`stageValue` 合并未显式清空旧 `qaReport`/`completedAt`/`qaSummary` | 完备性与身份丢失 |
| 异步排片忽略轴与产物漂移、假报 `ok: true` | `adoptStoryboardBatch` 在 `await` 后重读新轴算键、`toResult` 对非 `applied` 仍返回 `ok: true`、`syncStoryboardAspect` 提前改画幅、`production.arrange` 仅在 `total === 0` 时抛错 | 提交前缺核验 + 假成功 |
| 制作视图被旧 `output_retrieval_failed` 或终态抢占 | `productionRunView` 用 `run.jobs.find` 扫全部历史作业，且把 `unretrieved` 分支放在 `completed`/`cancelled`/审核终态之前 | 视图未按最新尝试与终态优先级派生 |

### 2. 为什么这一类会一直出现

每一处都把「状态读取」写成了局部便利函数：有自己的 `find`、自己的下标配对、自己的 `ok: true` 默认值，上游状态一旦多出一种尝试（返工被拒、重滚、重复审片、异步竞态），各处就会各自得出矛盾结论。

#### 三条体验铁律

- ⑩ 说的=摆的：不适用（不涉及意图抽取到草稿参数映射）。
- ⑪ 能选到：不适用（不涉及模型参数清单枚举）。
- ⑫ 点了=以为的：直接相关——被拒返工不该卡死批次，审片失败/漏镜不该假装过检，排片冲突不该假报成功并改画幅，已完成制作不该再挂「重新取回」。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 新的 QA 重试或乱序回包继续把重试原因贴到错误的镜头事件上 | `electron/productionRun/productionQaVerify.test.ts` |
| 异步读取元数据期间用户改帧率或重出产物，排片会静默覆盖新状态 | `src/workbench/adoption/adoptionBridge.test.ts` |
| 锚点返工被拒后批次永远停在 `pending_anchors` | `electron/productionRun/batchScheduleDerivation.test.ts` |

### 4. 靶子独立性检查

- 四项均用独立纯函数 / 状态机断言钉住「失败 / 冲突 / 漏镜 / 终态」反例，不用 spy 或吞错 mock 绿灯顶替。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：制作流程的作业归属、审片完备性、排片原子提交与任务视图状态派生
归谁：本仓领域唯一主人——`electron/shared/productionShotJobs.ts:85`（作业归属与有效锚点）、`electron/productionRun/productionQaVerdict.ts:186`（QA 三态完备性）、`src/workbench/adoption/adoptStoryboardBatch.ts:118`（批量排片提交前核验）、`src/workbench/production/productionRunView.ts:160`（视图状态投影）
我们哪里绕开了它：`electron/productionRun/anchorCheckpoint.ts:70` 与 `electron/productionRun/batchScheduleDerivation.ts:210` 各自按 `attemptCount` 直拼 jobId；`electron/productionRun/productionRunDriverOps.ts:169` 按下标配事件；`src/workbench/adoption/adoptStoryboardBatch.ts:166` 在 `await` 后才取 `baseRevision`；`src/workbench/production/productionRunView.ts:169` 用 `run.jobs.find` 扫全部历史作业

**成熟实现对照（必填）**：L1 借鉴数据库乐观并发控制（OCC，先校验版本号再提交）与幂等事件携带实体 ID（类似 Redux Toolkit entity adapter / XState 状态优先级）；L2 参考 OpenTimelineIO（`editAlgorithm.h`）/ Remotion / DaVinci Resolve 在编辑提交前校验 timeline revision 与 fps，不靠提交后回滚擦屁股；L3 本次无新增 UI 原语。开源参考：https://github.com/statelyai/xstate/blob/main/packages/core/src/stateUtils.ts 。

**自写登记说明（`timeline-edit-operations`）**：本次改动触及 `src/workbench/timeline/composition.ts`（一行 `rank >` → `rank >=`，保证把 `syncStoryboardAspect` 移到排片成功之后不破坏撤销时的同级画幅保持）。`timeline-edit-operations` 状态为 `under-review`（`reviewBy: 2027-01-19`）：现在不能在本 PR 直接替换为 OpenTimelineIO 等外部方案，因为本单是 `#252` 生产门禁与提交前核验的最小修复，无 `node_modules` 环境且替换时间轴编辑内核属于跨模块迁移，需按 `reviewBy` 排期（2027-01-19 前）单独评估接入或收敛；本次只修正 `composition.ts` 既有的 `travel` 优先级一致性，未扩展新编辑操作。

领域约束：分镜镜头、付费返工门禁、锚点检查点与本地时间轴修订语义属 Nomi 独有领域模型，不能直接替换为通用状态机。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个调用点各加 if 特判 | 继续分叉 | 会 | 高 | 否 |
| 换一种做法 | 抽出 `effectiveAnchorJobForContract` 共用判据；QA 事件自带 `shotNodeId` 并补齐漏镜 `unverified` + 清旧字段；排片在 `applyAdoption` 前核验 `revision`/`fps`/节点版本并如实返回 `ok`、成功后才改画幅、`production.arrange` 对任意 `!result.ok` 抛错；视图仅从最新尝试派生 `unretrieved` 并后置于终态 | 小幅收口 4 个共享边界，补齐 7 份回归测试 | 同类在共享边界收口 | 低 | 是 |
| 删掉 | 删除锚点检查点 / QA / 排片核验 | 破坏付费门禁与成片主路径 | 不可行 | 高 | 否 |

### 7. 用户要权衡的核心

宁可诚实报 `unverified` / `stale` / 失败也不假装成功或把创作者卡死在过期状态里；代价是少数原本被吞掉的冲突现在会显式提示重试。

## 特征测试清单

- `electron/productionRun/anchorCheckpoint.test.ts`
- `electron/productionRun/batchScheduleDerivation.test.ts`
- `electron/productionRun/productionQaVerify.test.ts`
- `src/workbench/adoption/adoptionBridge.test.ts`
- `src/workbench/generationCanvas/agent/sendStoryboardToTimeline.test.ts`
- `src/workbench/capability/shotsToTimelineEntrances.test.ts`
- `src/workbench/production/productionRunView.test.ts`

## 2026-12-26 补查 #159 · 提交前删除参考卡

上次核对了有效尝试的身份，验收只查到检查点保持等待、视频没有派发。删除后没有任何任务能让这张卡变成就绪，调度器却只收到了等待状态。重开项目会重复这个判断。直接把所有删除都算成失败还会误伤画布接管和已经付费的任务。

沿用有效作业判据，删掉遇到第一张未就绪卡就返回的路径。检查点一次列出所有提交前被删的参考卡，调度器在可观察任务收尾后写入停因。旧批次重读时走同一路径。不能移除形象确认，也不能根据画布标记重建任务。

2027-01-09 复查以下两组判据，任一不满足就重开。
- 在另一张待定卡之后删除参考卡，仍应识别删除。返工被拒时保留已有的有效结果。见 `electron/productionRun/batchScheduleDerivation.test.ts`。
- 已授权未提交时删除，首次静止和重载后均须停下，供应商提交数为零。提交后删除则继续观察至形象确认，总提交数为一。见 `electron/productionRun/multiShotBatchScheduler.test.ts`。
