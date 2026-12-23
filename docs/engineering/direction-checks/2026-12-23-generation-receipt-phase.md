# 方向检查 · 生成收据何时停止转动

**这一处的全图在哪**　表外。按 `2254901d3` 核对，Run → `receiptShotNodeIds` 定镜头范围 → 画布节点快照 → `receiptLine` 定整批阶段 → `GenerationReceiptPointers` 展示。T06 也读取 `receiptLine`。

### 0. 一句话根因

创作者据收据决定要不要继续等，聚合层却用结果缺口推断工作还在进行，验收也没要求每次转动都有对应的活跃节点。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 删除节点后仍转动 | 原批次保留分母，缺失项永不计入成功或失败 | 把结果完整性当作执行状态 |
| idle、recoverable 仍转动 | 两者同样造成计数缺口 | 同上 |
| T06 报红 | running 仍对照旧值 sent | 把提交事件当作执行状态 |

### 2. 为什么这一类会一直出现

出价范围回答交出了哪些镜头，节点状态回答此刻哪些还在跑。同样是两镜完成一镜，另一镜可能在排队，也可能已删除。最早在设计聚合规则时就丢掉了这个区别。`GenerationReceiptPointers.test.ts:92–93` 对缺失只核计数，对可恢复只排除成功，两者都允许一直转。⑩ 参数一致、⑪ 能选到、⑫ 点击结果均不直接适用，故障在点击后的被动状态更新，可在无点击时发生。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 排队镜头被删，收据与删除前相同 | 固定首镜 success，次镜从 queued 换成 undefined，比较 phase 和 total |
| 最后一镜停止后仍提示等待 | 固定首镜 error，次镜从 running 换成 idle、recoverable，逐次核 phase 和 failed |

### 4. 靶子独立性检查

T06 与界面共用生产函数，期望值单独手写，作者是否同线未知。协调线提供的 12/13 是测试结果，未证明评测分数回滚。`evals/agent-editing/score.node-test.mjs:133` 让正确的 running 输出也失败。先按节点事实修正预期，保留后面的结果替换和撤销断言。独立用例要求单独 queued 或 running 必转，最后一个活跃项退出必停，始终静止或始终转动都不能通过。

### 5. 这一整块归谁（P0）

这一整块：按原出价范围展示画布当前的整批生成进度。
归谁：src/workbench/ai/pointer/generationReceiptFacts.ts:40 的 receiptLine 负责唯一聚合。
我们哪里绕开了它：src/workbench/ai/pointer/generationReceiptFacts.ts:46 在主人内部绕开节点执行事实，用完成和失败之和推断活跃。

**成熟实现对照**　[TanStack Query](https://github.com/TanStack/query/blob/main/packages/query-core/src/queryObserver.ts) 从 fetchStatus 读 isFetching，[SWR](https://github.com/vercel/swr/blob/main/src/index/use-swr.ts) 在请求开始和结束时设置 isValidating。可直接沿用显式活跃信号的做法。两库只掌握请求生命周期，无法判断原出价镜头与已删除画布节点的关系，保留本地按镜头聚合。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类复发入口 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 缺口规则逐项排除缺失、空闲、可恢复 | 维护排除表 | 新增静止状态 | 再次空等 | 否 |
| 换一种做法 | 每次快照由 receiptLine 先查有无 queued 或 running，有则 generating，无则全成功 generated、全失败 failed、有失败 partial（警告色）、零失败未全成 incomplete（中性计数，不打勾、不转圈、不标警告） | 词表由 4 项增至 5 项 | 新增活跃状态须同步核对 | 漏报新活跃态 | 是 |
| 删掉 | 只从分母删缺失项，老收据重读时按剩余镜头展示，无存储迁移 | 原批次规模丢失 | idle 仍转 | 误报全成 | 否 |

### 7. 用户要权衡的核心

保留原批次和真实计数，汇总行只列已生成和失败的数量，只有画布确实在排队或执行时才提示继续等。

## 特征测试清单（动结构前先锁住）

基线 `src/workbench/ai/pointer/GenerationReceiptPointers.test.ts:70–94` 已锁四态常规组合，未锁上述退出转换。`evals/agent-editing/score.node-test.mjs:127–147` 锁替换与撤销，运行态靶子过期。2026-12-30 复查两处测试，预测活跃漏报与静止误报均为零，任一反例重开并核对画布状态定义。
