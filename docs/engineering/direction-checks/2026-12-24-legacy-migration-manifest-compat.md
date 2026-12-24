# 方向检查：旧版 5 来源迁移清单升级兼容（`lane-legacy-migration`）

**这一处的全图在哪**：表外（`electron/agentLane/laneLegacyMigration.mts`，自写登记 `lane-legacy-migration`，状态 `to-replace`）

### 0. 一句话根因

迁移清单的完成态与恢复校验把「当前版本代码认识几个来源」当成了「历史已落盘清单必须精确等于的来源列表」，并用 `.strict()` 拒收旧版可选字段（如 `archiveStamp`），导致删掉未发版来源后，所有 `v0.22.0`–`v0.25.1` 已迁移项目在重开时必然触发 `legacy-migration-evidence-mismatch`。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| PR `#2287`（`0f911e6aaa`）/ Mac1 `#8027075116` | `sourcePaths()` 从 5 项收窄为 1 项（`agent-chat-v2`），但 `settledWithoutLock()` 与锁内校验仍按 `length + index` 精确比对 `manifest.sources`，且 `manifestSchema` 用 `.strict()` 拒收 `archiveStamp` 等旧字段 | 已完成事务收据被当前代码来源表反向耦合 |
| 同上（`prepared` / `verified` 恢复） | `loaded = specs.map((spec, index) => manifest.sources[index].hash)` 按数组下标取值，删掉下标 0 的 `pi-snapshot` 后会把 `agent-chat-v2` 的哈希错比成 `null`；`same(manifest.sources, sources)` 同样要求长度相等 | 跨版本清单未按稳定键（`id`）对账 |

### 2. 为什么这一类会一直出现

`lane-legacy-migration` 在最初实现时只面向「来源集合固定为 5 个」的单版本假设，没有把「已提交收据（终态）」「未完成事务对账（按 `id`）」「模式演进（容忍旧字段）」三层职责分开。同时仓库缺少用已发版 `v0.25.1` 真实函数生成的 `prepared` / `verified` / `completed` 三态迁移清单夹具，单测只测当前版本自己写出的 1 来源清单，因此收窄来源时全绿漏检。

#### 三条体验铁律

不适用（底层升级迁移收据兼容，无意图抽取、模型参数清单或 UI 点击目标；破坏后果为打开已迁移项目直接崩溃）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 未来再删或改名任一迁移来源时，所有老版 `completed` 项目再次无法打开 | 用 `tests/fixtures/old-user-data/projects/v0.25.1-legacy-migration/completed` 跑 `lane-legacy-migration.test.mts` |
| 未来给清单增减可选字段（类似 `archiveStamp`）会导致旧清单 Zod 解析直接抛错 | 用带额外顶层 / `sources` 字段的 `v0.25.1` 清单跑 `lane-legacy-migration.test.mts` |
| 按下标读取 `manifest.sources` 会把来源哈希错配给别的来源 | 跑 `real v0.25.1 5-source prepared and verified manifests resume by source id` 用例 |

### 4. 靶子独立性检查

- 旧单测用当前代码的 `migrateLaneLegacy` 当场造夹具再自己读回，无法测出跨版本清单变化。
- 新夹具由 `git archive v0.25.1`（`32c4cd49d3f2f666b9f9bf8e7043d9059eceb560`）的真实 `migrateLaneLegacy` 生成，独立于当前分支实现，覆盖 `prepared` / `verified` / `completed` 三态。
- 负例（换项目 `binding`、篡改归档字节、未知来源 `hash !== null`、重复 `id`、缺失已知来源）全部验证仍拒绝（`legacy-migration-evidence-mismatch`）。

### 5. 这一整块归谁（P0）

这一整块：旧版项目的一次性会话迁移清单解析、终态短路与断点恢复校验（`lane-legacy-migration`）。
归谁：Zod `3.25.76`（`node_modules/zod` 对象模式校验）+ 我们唯一的主人 `electron/agentLane/laneLegacyMigration.mts:18`。
我们哪里绕开了它：原代码在 `electron/agentLane/laneLegacyMigration.mts:18-25` 对 `manifestSchema` 使用 `.strict()` 拒收历史可选字段，并在 `85-86`、`103-104`、`111`、`132` 把来源表当定长位置数组比对，绕开了「终态只认项目身份、演进清单按 `id` 对账」的通用原则。

**成熟实现对照（必填）**：
- **L1（通用 schema 演进标准）**：Zod `.passthrough()` / Protobuf 未知字段保留（https://zod.dev/?id=passthrough），反序列化时容忍未知历史字段而不丢弃、不报错。
- **L2（同类一次性迁移收据）**：Flyway / Prisma Migrate 已应用的 migration record 按名称与版本表记录「已完成即跳过」，不再重算已下线的早期发现规则。
- **L3**：无 UI 原语（纯主进程数据迁移边界）。

保留自写原因：`lane-legacy-migration` 为按项目绑定与原子归档的一次性历史迁移事务（`self-written.json` 已登记为 `to-replace`，后续随旧用户迁移期结束整块退场）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `manifestSchema` 中重新把 `archiveStamp` 等字段写死，或恢复 5 个空占位 `SourcePath` | 仍保留已删历史来源耦合 | 以后再删来源或字段仍会崩 | 高 | 否 |
| 换一种做法 | 终态只校验项目 `binding` 即返回；恢复态按 `id` 对账并跳过 `hash: null` 的未知来源（非空/重复/缺已知仍拒收）；`manifestSchema` 改用 `.passthrough()`；补齐 `v0.25.1` 真实三态夹具 | +18 行，不恢复任何已删代码 | 不会再因来源表收缩或旧可选字段阻断老用户重开 | 低 | **是** |
| 删掉 | 删掉整块 `laneLegacyMigration.mts` | 会丢掉 `v0.20`–`v0.21` `agent-session.json` 仍未迁移用户的历史对话 | 直接破坏老用户数据连续性 | 高 | 否 |

### 7. 用户要权衡的核心

花 18 行让终态清单与当前代码来源表解耦、恢复态按 `id` 对账，既保住零回退升级，又保持 tamper/binding 安全边界收紧（不恢复任何已删来源实现）。

## 特征测试清单（动结构前先锁住）

- `tests/fixtures/old-user-data/projects/v0.25.1-legacy-migration/`（`v0.25.1` `32c4cd49d3` 真实生成的 `prepared` / `verified` / `completed` 三态夹具）
- `tests/agent-runtime/lane-legacy-migration.test.mts`（修复前红灯验证：`completed` 抛 `legacy-migration-evidence-mismatch` / 无锁检查失败、`prepared`/`verified` 抛 `legacy-migration-evidence-mismatch`、额外字段抛 `ZodError: unrecognized_keys`；修复后 66/66 绿灯）
