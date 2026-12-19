# PR 快检怎样证明受影响的行为跑到了

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**　表外。见 `docs/engineering/concept-owners/delivery.validation-policy.json`。改动清单经 `classifyValidationPolicy` 分档，快检由 `selectFocusedTargets` 选单测，桌面旅程由路由表和执行器衔接，最后由走查核对界面与本机接收端。基线 `cac103bf4`，`fix-churn` 判定该概念 14 天内第 3 次修复。

### 0. 一句话根因

快检和走查都把「已有一项结果」当成「目标行为已发生」，评审者看不出哪个下游用例漏跑、哪条轨迹根本没有发出。

### 1. 归类表

| 提交或问题 | 直接原因 | 类 |
|---|---|---|
| `e13e611b5` | 单跑通过仍可能在满载分片超时，补测余量 | 执行余量，和本次不同类 |
| `fd4c8cb57` | 文档不在导入图，读文档的测试漏选 | 未覆盖真实消费者 |
| 本次快检及路由 | 同名测试截断依赖查找，遥测和更新提醒也没有对应 PR 走查登记 | 未覆盖真实消费者 |
| Slice 4 | 启动重建覆盖预填卡片，渲染进程上报轨迹遭拒，普通事件却能满足等待条件 | 没有核对目标结果 |

### 2. 为什么会反复出现

最早在选测设计时就把同名和依赖设成互斥。走查又在主进程之外手造结果，升级流程和上报入口变了，夹具仍可绕过它们。⑩、⑪ 不涉及。⑫ 要求创作者关掉对话内容后，基础轨迹仍可达且不含对话，关掉基础数据后两项都关闭。

### 3. 不改结构时的预测

| 预测 | 验法 |
|---|---|
| 只改摘要解析，快检漏掉更新器消费者 | 对 `electron/shared/releaseNotesDigest.ts` 比较选测命令与 Vitest related 实跑清单，检查 `autoUpdater.flow.test.ts` |
| 只改遥测或提醒存储，PR 漏跑两条走查 | 分别输入 `electron/telemetry/telemetryOutbox.ts`、`electron/update/updateReminderStore.ts`，查最终执行清单，再用无关改动作对照 |
| 仅收到普通事件也能过旧轨迹断言 | 在基础数据开启、对话关闭时只留 `/v1/events`，再对照有效脱敏轨迹、夹带对话的轨迹 |

### 4. 靶子独立性检查

本次独立核对。旧单测 `scripts/test-focused.node-test.mjs:61` 要求排除有同名测试的源文件，补齐依赖反会判红。旧走查自造输入并自判通过。先改验收依据，核对下游实际执行、启动生成的双语专节和接收端具体轨迹。未查到因此回滚的记录。

### 5. 这一整块归谁（P0）

这一整块：从 PR 改动到受影响行为的验证。

归谁：`scripts/validation-policy.mjs:265` 统一分档，`scripts/test-focused.mjs:80` 选快检目标，依赖图交 Vitest 4.1.8（`pnpm-lock.yaml:419`）。更新卡由 `electron/update/updateReminderStore.ts:66` 生成，轨迹由 `electron/telemetry/recordLaneTrajectory.ts:10` 产生。

我们哪里绕开了它：`scripts/test-focused.mjs:94` 跳过依赖图。`tests/ux/oloop-slice4-disclosure.walk.mjs:67` 留空 pending，123 行走了 `electron/settings/telemetryIpc.ts:63` 明令拒收的入口，158–164 行允许轨迹集合为空。

### 6. 三条路对比与推荐

| 选项 | 做法 | 代价与复发风险 | 推荐 |
|---|---|---|---|
| 沿原方向修 | 点名更新器测试，手改版本号 | 下个消费者和下次升级仍会漏，空轨迹仍绿 | 否 |
| 换一种做法 | 本次由快检并取直接测试与 Vitest related，按路由表触发两条走查。用当前版本的 pending 触发真实启动，核对主进程产生的目标轨迹 | 相关 PR 增加运行时间，导入图外的桌面行为仍须登记 | 是 |
| 删掉 | 只删同名直跑，依赖图接管 | 无需迁移用户数据，但按文件读取源码的测试可能丢失，无法保住原覆盖 | 否 |

### 7. 用户要权衡的核心

让相关 PR 多跑确实受影响的用例，换取合并前就能发现更新说明缺失或隐私开关失效，无关 PR 不加这两条走查。

## 特征测试清单

复盘前已复现 `scripts/test-focused.node-test.mjs` 锁定的旧选择，摘要仅选同名单测，`related=[]`。调用 `scripts/validation-policy.mjs`，上述两条路径均得到 `journeys=false`。两条走查 `tests/ux/oloop-slice4-disclosure.walk.mjs`、`tests/ux/update-reminder-host.walk.mjs` 此处只核代码，未实跑。2026-12-26 用第 3 节复查，漏跑、无关改动误选或空轨迹通过均重开。
